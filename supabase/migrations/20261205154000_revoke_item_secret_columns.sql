-- =============================================================================
-- Revoke column SELECT on sensitive item columns (`hidden_details`,
-- `private_details`, `original_photo_path`) from `authenticated` and `anon`.
-- `service_role` keeps full access for server-side matching, verification,
-- and reporter/staff private-details lookup via `/api/items/:id/private-details`.
-- =============================================================================

do $$
declare
  r record;
begin
  -- Revoke table-level SELECT and ALL from anon/PUBLIC, then replace table-level
  -- SELECT for authenticated with explicit column-level SELECT excluding secrets.
  revoke all on table public.items from public, anon;
  revoke select on table public.items from authenticated;

  for r in
    select column_name
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'items'
      and column_name not in ('hidden_details', 'private_details', 'original_photo_path')
    order by ordinal_position
  loop
    execute format('grant select (%I) on table public.items to authenticated', r.column_name);
  end loop;

  grant insert, update on table public.items to authenticated;
  grant all on table public.items to service_role;
end
$$;
