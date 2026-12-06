begin;

-- Only the passkey verifier can manage credentials, challenges and session proofs.
create table public.vault_passkeys (
  user_id uuid primary key references auth.users on delete cascade,
  verified_email text not null,
  credential_id text not null unique,
  public_key text not null,
  counter bigint not null check (counter >= 0)
);
create table public.vault_challenges (
  session_id uuid primary key references auth.sessions on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  challenge text not null,
  expires_at timestamptz not null
);
create table public.vault_verified_sessions (
  session_id uuid primary key references auth.sessions on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  email text not null
);
alter table public.vault_passkeys enable row level security;
alter table public.vault_challenges enable row level security;
alter table public.vault_verified_sessions enable row level security;
revoke all on public.vault_passkeys, public.vault_challenges, public.vault_verified_sessions from public, anon, authenticated;
grant select, insert, update, delete on public.vault_passkeys, public.vault_challenges, public.vault_verified_sessions to service_role;

create function public.vault_access_state() returns text
language sql stable security definer set search_path = '' as $$
  select case
    when not exists (
      select 1 from auth.users u join auth.sessions s on s.user_id = u.id
      where u.id = auth.uid() and s.id = (auth.jwt()->>'session_id')::uuid
        and u.email_confirmed_at is not null and u.email = auth.jwt()->>'email'
        and (
          exists (select 1 from public.vault_passkeys k where k.user_id = u.id and k.verified_email = u.email) or
          auth.jwt()->'amr' @> '[{"method":"magiclink"}]' or
          auth.jwt()->'amr' @> '[{"method":"email/signup"}]' or
          (nullif(u.phone,'') is null and auth.jwt()->'amr' @> '[{"method":"otp"}]')
        )
    ) then 'email'
    when not exists (select 1 from public.vault_passkeys where user_id = auth.uid()) then 'register'
    when not exists (select 1 from public.vault_verified_sessions
      where session_id = (auth.jwt()->>'session_id')::uuid and user_id = auth.uid()
        and email = auth.jwt()->>'email') then 'authenticate'
    when exists (select 1 from auth.mfa_factors where user_id = auth.uid()
      and factor_type = 'totp' and status = 'verified')
      and not coalesce(auth.jwt()->>'aal' = 'aal2' and auth.jwt()->'amr' @> '[{"method":"totp"}]', false)
      then 'totp'
    else 'ready' end;
$$;
revoke all on function public.vault_access_state() from public, anon;
grant execute on function public.vault_access_state() to authenticated;

alter table public.vaults enable row level security;
revoke all on public.vaults from public, anon;
revoke truncate, references, trigger on public.vaults from authenticated;
create policy vault_requires_verified_session on public.vaults as restrictive for all to authenticated
  using (user_id = (select auth.uid()) and (select public.vault_access_state()) = 'ready')
  with check (user_id = (select auth.uid()) and (select public.vault_access_state()) = 'ready');
commit;
