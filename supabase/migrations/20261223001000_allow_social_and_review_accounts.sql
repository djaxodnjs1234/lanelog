-- 일반 가입은 카카오와 Google로만 받는다. 심사 계정은 관리자가 발급한다.
create function public.allow_social_and_review_accounts(event jsonb)
returns jsonb
language sql
set search_path = ''
as $$
  select case
    when event #>> '{user,app_metadata,provider}' in ('kakao', 'google')
      or event #> '{user,app_metadata,play_review}' = 'true'::jsonb
    then '{}'::jsonb
    else '{"error":{"http_code":403,"message":"Use Kakao or Google to create a LaneLog account."}}'::jsonb
  end;
$$;

revoke execute on function public.allow_social_and_review_accounts(jsonb)
  from public, anon, authenticated;
grant execute on function public.allow_social_and_review_accounts(jsonb)
  to supabase_auth_admin;
