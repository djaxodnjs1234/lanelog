-- 레인로그: 사용자별 기록 저장소
--
-- 표 하나에 기록 하나 = 한 줄로 저장한다. 앱(web/cloud.js)이 빈 값·기본값을 뺀 압축 JSON을 보낸다.
--   key  's:<기록 id>'   연습 기록 (data가 null이면 삭제된 기록)
--        'r:<YYYY-MM-DD>' 주간 복기 (그 주 월요일)
--        'settings'       설정
--        'consent'        약관 동의 내역
-- 동기화는 server_at(서버에 저장된 시각) 이후에 바뀐 줄만 주고받는다.

create table public.entries (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null,
  data text,
  updated_at bigint not null,
  server_at timestamptz not null default clock_timestamp(),
  primary key (user_id, key),
  constraint entries_key_format check (key ~ '^(s:[A-Za-z0-9_-]{1,100}|r:[0-9]{4}-[0-9]{2}-[0-9]{2}|settings|consent)$'),
  constraint entries_data_size check (data is null or octet_length(data) <= 65536),
  constraint entries_updated_at_range check (updated_at > 0 and updated_at < 4102444800000)
);

comment on table public.entries is '레인로그 기록. 한 줄 = 기록 하나(압축 JSON). 본인 줄만 읽고 쓸 수 있다.';
comment on column public.entries.data is '압축한 JSON 문자열. null이면 삭제 표시';
comment on column public.entries.updated_at is '기기에서 마지막으로 고친 시각(ms). 병합 기준';
comment on column public.entries.server_at is '서버에 저장된 시각. 바뀐 줄만 받기 위한 기준';

-- 행 수준 보안: 로그인한 본인의 줄만 읽고 쓴다. 지우기는 탈퇴 함수로만 한다.
alter table public.entries enable row level security;

create policy entries_select_own on public.entries
  for select to authenticated using ((select auth.uid()) = user_id);
create policy entries_insert_own on public.entries
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy entries_update_own on public.entries
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on table public.entries from anon, authenticated;
grant select, insert, update on table public.entries to authenticated;

-- 저장 규칙
-- 1) 더 오래된 수정은 무시한다 (오래 꺼져 있던 기기가 최신 기록을 덮어쓰지 않도록). 같은 시각이면 삭제가 이긴다.
-- 2) 내용이 같으면 다시 쓰지 않는다 (다른 기기가 쓸데없이 다시 받지 않도록).
-- 3) 한 사람당 2만 줄까지 (실수나 악용으로 데이터베이스가 가득 차지 않도록).
create function public.entries_guard() returns trigger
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
  elsif not exists (select 1 from public.entries e where e.user_id = new.user_id and e.key = new.key)
        and (select count(*) from public.entries e where e.user_id = new.user_id) >= 20000 then
    raise exception 'entries: too many rows';
  end if;
  new.server_at := clock_timestamp();
  return new;
end;
$$;

create trigger entries_guard
  before insert or update on public.entries
  for each row execute function public.entries_guard();

-- 회원 탈퇴: 로그인한 본인의 계정과 모든 기록을 지운다.
create function public.delete_my_account() returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not signed in';
  end if;
  delete from public.entries where user_id = uid;
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
revoke all on function public.entries_guard() from public, anon, authenticated;
