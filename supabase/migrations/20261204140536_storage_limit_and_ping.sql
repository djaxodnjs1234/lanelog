-- 레인로그: 1인당 저장 한도(5MB)와 서버 깨우기용 함수
--
-- 1) 1인당 약 5MB까지만 저장한다. 한 사람이 무료 데이터베이스(500MB)를 혼자 채우지 못하게 하려는 것이다.
--    줄 하나의 크기는 내용(data)과 키에 200바이트를 더해 어림한다. 200바이트는 줄 머리, 사용자 id, 시각, 색인 몫이다.
--    평범한 연습 기록 한 줄은 약 280바이트이므로 5MB면 기록 약 1만 9천 개다. 매일 수영해도 50년 넘게 쓸 수 있다.
--    이 한도가 줄 수도 함께 막으므로(줄마다 최소 200바이트) 예전의 '1인당 2만 줄' 규칙은 없앤다.
--    한도를 넘으면 그 요청 전체를 되돌린다. 삭제처럼 크기가 줄어드는 변경은 언제나 받아 준다.
-- 2) 무료 플랜은 일주일 동안 데이터베이스 요청이 적으면 일시정지된다.
--    GitHub Actions(.github/workflows/keepalive.yml)가 하루 두 번 ping()을 부른다.

-- 사용자별 저장량. entries 트리거만 고친다. 앱(anon, authenticated)에서는 읽을 수도 쓸 수도 없다.
create table public.entry_usage (
  user_id uuid primary key references auth.users (id) on delete cascade,
  bytes bigint not null default 0
);

comment on table public.entry_usage is '사용자별 저장량(바이트, 어림값). entries 트리거가 관리한다.';

alter table public.entry_usage enable row level security;
revoke all on table public.entry_usage from anon, authenticated;

-- 지금 있는 기록의 저장량 채우기 (줄 크기 공식은 아래 entries_usage와 같다)
insert into public.entry_usage (user_id, bytes)
select user_id, sum(200 + octet_length(key) + coalesce(octet_length(data), 0))
from public.entries
group by user_id;

-- 저장 규칙에서 '2만 줄' 검사를 뺀다 (줄마다 전체 줄 수를 세던 비용도 사라진다)
create or replace function public.entries_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id or new.key is distinct from old.key then
      raise exception 'entries: user_id and key cannot change';
    end if;
    if new.updated_at < old.updated_at
       or (new.updated_at = old.updated_at and (old.data is null or new.data is not distinct from old.data)) then
      return null;
    end if;
  end if;
  new.server_at := clock_timestamp();
  return new;
end;
$$;

-- 실제로 저장된 줄만 센다 (AFTER 트리거라 무시된 수정·충돌 뒤 수정으로 바뀐 삽입은 두 번 세지 않는다).
-- 같은 사용자의 저장량 줄을 잠그므로, 기기 두 대가 동시에 올려도 한도를 함께 넘지 못한다.
create function public.entries_usage() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  delta bigint := 0;
  total bigint;
begin
  if tg_op <> 'DELETE' then
    delta := 200 + octet_length(new.key) + coalesce(octet_length(new.data), 0);
  end if;
  if tg_op <> 'INSERT' then
    delta := delta - (200 + octet_length(old.key) + coalesce(octet_length(old.data), 0));
  end if;
  if delta = 0 then
    return null;
  end if;
  if tg_op = 'DELETE' then
    -- 계정을 지울 때는 저장량 줄도 함께 지워지므로, 남아 있을 때만 줄인다
    update public.entry_usage set bytes = bytes + delta where user_id = old.user_id;
    return null;
  end if;
  insert into public.entry_usage as u (user_id, bytes) values (new.user_id, delta)
  on conflict (user_id) do update set bytes = u.bytes + excluded.bytes
  returning u.bytes into total;
  if delta > 0 and total > 5242880 then
    raise exception 'entries: storage limit'
      using detail = format('%s of 5242880 bytes', total);
  end if;
  return null;
end;
$$;

create trigger entries_usage
  after insert or update or delete on public.entries
  for each row execute function public.entries_usage();

revoke all on function public.entries_usage() from public, anon, authenticated;

-- 서버 깨우기: 아무 기록도 읽지 않고 'ok'만 돌려준다. 로그인하지 않은 요청(anon)도 부를 수 있다.
create function public.ping() returns text
language sql
stable
set search_path = ''
as $$ select 'ok'::text $$;

revoke all on function public.ping() from public;
grant execute on function public.ping() to anon, authenticated;
