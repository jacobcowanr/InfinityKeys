-- The waitlist table was created in the dashboard and never had a migration
-- file; anon could SELECT it (HTTP 200, empty rows today). Lock it to
-- INSERT-only, matching the product_feedback grant shape, so email rows are
-- never readable from the public API. Idempotent: safe to re-run.
begin;

alter table public.waitlist enable row level security;

revoke all on public.waitlist from public, anon, authenticated;
grant insert on public.waitlist to anon, authenticated;
grant select on public.waitlist to service_role;

drop policy if exists waitlist_insert on public.waitlist;
create policy waitlist_insert
  on public.waitlist
  for insert
  to anon, authenticated
  with check (
    char_length(email) between 3 and 254
    and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  );

commit;
