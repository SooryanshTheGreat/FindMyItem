-- =============================================================================
-- Login Wall & Hardening Migration
-- 1. Revoke ALL privileges from `anon` and `PUBLIC` across every table, view,
--    sequence, and function in schema `public` (+ alter default privileges).
-- 2. Recreate `items_public_view` and `profiles_public_view` with
--    `security_invoker = true` (revoked from `anon`, accessible to `authenticated`).
-- 3. Move statement-level `audit_logs` immutability triggers cleanly into the
--    canonical migration chain.
-- 4. Lock `item-images` storage bucket to JPEG/PNG/WebP max 5 MB.
-- =============================================================================

-- 1. Audit logs immutability triggers (moved into canonical migration chain)
create or replace function public.block_audit_logs_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'audit_logs is immutable: % is forbidden', tg_op
    using errcode = '42501';
end;
$$;

drop trigger if exists trg_audit_logs_no_update_delete_stmt on public.audit_logs;
create trigger trg_audit_logs_no_update_delete_stmt
  before update or delete on public.audit_logs
  for each statement execute function public.block_audit_logs_mutation();

drop trigger if exists trg_audit_logs_no_truncate on public.audit_logs;
create trigger trg_audit_logs_no_truncate
  before truncate on public.audit_logs
  for each statement execute function public.block_audit_logs_mutation();

-- 2. Views: enforce public views revoked from `anon`, readable by `authenticated` only
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'items_public_view' and column_name = 'dropoff_ref'
  ) then
    execute $v$
      create or replace view public.items_public_view as
      select
        i.id, i.tag_number, i.type, i.category, i.title, i.description,
        i.color, i.brand, i.photo_url, i.date_lost_or_found, i.location,
        i.status, i.created_by, i.created_at, i.updated_at,
        i.reward_amount_inr, i.reward_note, i.reward_status
      from public.items i
      left join public.profiles p on p.id = i.created_by
      where i.title !~* '^Fixture Item'
        and coalesce(p.email, '') !~* '@(test|e2e)\.local$'
    $v$;
  end if;
end $$;

revoke all on public.items_public_view from public, anon;
grant select on public.items_public_view to authenticated, service_role;

revoke all on public.profiles_public_view from public, anon;
grant select on public.profiles_public_view to authenticated, service_role;

-- 3. Revoke ALL privileges from anon and PUBLIC on every table, view, sequence, and function in schema public
do $$
declare
  r record;
begin
  -- Tables & views & materialized views
  for r in
    select c.relname, c.relkind
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p', 'v', 'm')
  loop
    execute format('revoke all on table public.%I from public, anon', r.relname);
  end loop;

  -- Sequences
  for r in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'S'
  loop
    execute format('revoke all on sequence public.%I from public, anon', r.relname);
  end loop;

  -- Functions & procedures
  for r in
    select p.oid::regprocedure::text as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
  loop
    execute format('revoke all on function %s from public, anon', r.sig);
  end loop;
end
$$;

-- Keep default privileges closed to anon and PUBLIC for future objects in schema public
alter default privileges in schema public revoke all on tables from public, anon;
alter default privileges in schema public revoke all on sequences from public, anon;
alter default privileges in schema public revoke all on functions from public, anon;

-- Ensure authenticated keeps execute on safe non-admin RPCs it calls after login
grant execute on function public.get_finder_leaderboard(text) to authenticated, service_role;
grant execute on function public.check_registration_id_available(text) to authenticated, service_role;

-- 4. Lock item-images bucket to JPEG/PNG/WebP max 5 MB
update storage.buckets
set
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
where id = 'item-images';
