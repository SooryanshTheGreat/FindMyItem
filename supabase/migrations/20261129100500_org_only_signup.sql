-- Verified, organisation-only signup enforcement (idempotent migration)
-- Do not modify existing migrations or profiles grants.

create table if not exists public.allowed_email_domains (
  domain text primary key,
  org_name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.allowed_emails (
  email text primary key,
  note text,
  created_at timestamptz not null default now()
);

insert into public.allowed_email_domains (domain, org_name)
values
  ('lpu.in', 'Lovely Professional University'),
  ('demo.local', 'Demo Campus')
on conflict (domain) do update
set org_name = excluded.org_name;

alter table public.allowed_email_domains enable row level security;
alter table public.allowed_emails enable row level security;

revoke all on table public.allowed_email_domains from public, anon, authenticated;
revoke all on table public.allowed_emails from public, anon, authenticated;

grant select on table public.allowed_email_domains to anon, authenticated;
grant all on table public.allowed_email_domains, public.allowed_emails to service_role;

drop policy if exists "allowed_email_domains_select_all" on public.allowed_email_domains;
create policy "allowed_email_domains_select_all"
  on public.allowed_email_domains for select to anon, authenticated
  using (true);

drop policy if exists "allowed_email_domains_admin_all" on public.allowed_email_domains;
create policy "allowed_email_domains_admin_all"
  on public.allowed_email_domains for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "allowed_emails_admin_all" on public.allowed_emails;
create policy "allowed_emails_admin_all"
  on public.allowed_emails for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create or replace function public.enforce_allowed_signup_domain()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
  v_domain text;
begin
  v_email := lower(trim(coalesce(new.email, '')));
  v_domain := lower(split_part(v_email, '@', 2));

  if v_email = '' or v_domain = '' then
    raise exception 'A valid organisation email address is required to sign up.';
  end if;

  if exists (select 1 from public.allowed_email_domains where domain = v_domain) then
    return new;
  end if;

  if exists (select 1 from public.allowed_emails where lower(email) = v_email) then
    return new;
  end if;

  raise exception 'Signups are restricted to verified LPU (@lpu.in) email addresses.';
end;
$$;

drop trigger if exists trg_enforce_allowed_signup_domain on auth.users;
create trigger trg_enforce_allowed_signup_domain
  before insert on auth.users
  for each row
  execute function public.enforce_allowed_signup_domain();
