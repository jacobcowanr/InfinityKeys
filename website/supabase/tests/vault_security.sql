-- Run with psql -v ON_ERROR_STOP=1 in a fresh, disposable PostgreSQL database.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create table auth.users(id uuid primary key, email text, phone text, email_confirmed_at timestamptz);
create table auth.sessions(id uuid primary key, user_id uuid references auth.users);
create table auth.mfa_factors(user_id uuid, factor_type text, status text);
create function auth.jwt() returns jsonb language sql stable as
  $$ select current_setting('request.jwt.claims', true)::jsonb $$;
create function auth.uid() returns uuid language sql stable as
  $$ select (auth.jwt()->>'sub')::uuid $$;
grant usage on schema auth to authenticated;
create table public.vaults(user_id uuid primary key, ciphertext text);
grant all on public.vaults to authenticated, anon;
create policy owner on public.vaults to authenticated using (user_id = auth.uid());
\ir ../migrations/202612020001_vault_security.sql

insert into auth.users values ('00000000-0000-0000-0000-000000000001','test@example.invalid',null,null);
insert into auth.sessions values ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001');
set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","session_id":"00000000-0000-0000-0000-000000000002","email":"test@example.invalid","amr":[{"method":"otp"}]}';
insert into public.vaults values(auth.uid(), 'fixture');
create function pg_temp.expect_state(expected text) returns void language plpgsql as $$
begin
  assert public.vault_access_state() = expected, expected;
  assert (select count(*) from public.vaults) = (case when expected='ready' then 1 else 0 end);
end $$;
set role authenticated;
select pg_temp.expect_state('email');
reset role;
update auth.users set email_confirmed_at=now();
select set_config('request.jwt.claims', (auth.jwt() || '{"amr":[{"method":"password"}]}')::text, false);
set role authenticated;
select pg_temp.expect_state('email');
select set_config('request.jwt.claims', (auth.jwt() || '{"amr":[{"method":"otp"}]}')::text, false);
select pg_temp.expect_state('register');
do $$ begin
  begin
    insert into public.vaults values(auth.uid(),'denied');
    raise exception 'unexpected insert';
  exception when insufficient_privilege then null; end;
  assert not has_table_privilege(current_user, 'public.vault_verified_sessions', 'insert');
end $$;
reset role;
insert into public.vault_passkeys values (auth.uid(),'test@example.invalid','fixture','fixture',0);
set role authenticated;
select pg_temp.expect_state('authenticate');
reset role;
insert into public.vault_verified_sessions values((auth.jwt()->>'session_id')::uuid, auth.uid(),auth.jwt()->>'email');
set role authenticated;
select pg_temp.expect_state('ready');
update public.vaults set ciphertext='changed' where user_id=auth.uid();
reset role;
insert into auth.mfa_factors values(auth.uid(),'totp','verified');
set role authenticated;
select pg_temp.expect_state('totp');
select set_config('request.jwt.claims', (auth.jwt() || '{"aal":"aal2","amr":[{"method":"otp"},{"method":"totp"}]}')::text,false);
select pg_temp.expect_state('ready');
reset role;
delete from auth.sessions;
set role authenticated;
select pg_temp.expect_state('email');
