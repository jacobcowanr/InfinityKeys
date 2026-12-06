begin;

create table if not exists public.product_feedback (
  id uuid primary key default gen_random_uuid(),
  rating smallint not null check (rating between 1 and 5),
  primary_use text not null check (char_length(primary_use) between 1 and 80),
  platform text check (platform is null or char_length(platform) <= 40),
  would_recommend text not null check (would_recommend in ('Yes', 'Maybe', 'Not yet')),
  comment text check (comment is null or char_length(comment) <= 2000),
  created_at timestamptz not null default now()
);

alter table public.product_feedback enable row level security;

revoke all on public.product_feedback from public, anon, authenticated;
grant insert on public.product_feedback to anon, authenticated;
grant select on public.product_feedback to service_role;

create policy product_feedback_insert
  on public.product_feedback
  for insert
  to anon, authenticated
  with check (
    rating between 1 and 5
    and char_length(primary_use) between 1 and 80
    and (platform is null or char_length(platform) <= 40)
    and would_recommend in ('Yes', 'Maybe', 'Not yet')
    and (comment is null or char_length(comment) <= 2000)
  );

commit;
