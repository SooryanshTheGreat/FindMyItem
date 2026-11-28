-- Canonical schema security assertions. Prints PASS/FAIL per check.
\pset pager off
with checks(label, ok) as (
  values
    ('items_public_view hides hidden_details',
      not exists (select 1 from information_schema.columns
                  where table_schema='public' and table_name='items_public_view'
                    and column_name='hidden_details')),
    ('items_public_view hides shelf_location',
      not exists (select 1 from information_schema.columns
                  where table_schema='public' and table_name='items_public_view'
                    and column_name='shelf_location')),
    ('anon has no EXECUTE on update_claim_status',
      not has_function_privilege('anon',
        'public.update_claim_status(uuid, public.claim_status, jsonb)', 'EXECUTE')),
    ('authenticated has EXECUTE on update_claim_status',
      has_function_privilege('authenticated',
        'public.update_claim_status(uuid, public.claim_status, jsonb)', 'EXECUTE')),
    ('service_role has NO EXECUTE on staff RPCs',
      not has_function_privilege('service_role',
        'public.mark_handover_verified(uuid, text, jsonb)', 'EXECUTE')),
    ('authenticated cannot INSERT audit_logs',
      not has_table_privilege('authenticated', 'public.audit_logs', 'INSERT')),
    ('one approved claim per item index exists',
      exists (select 1 from pg_indexes
              where schemaname='public' and indexname='claims_one_approved_per_item')),
    ('claim audit trigger exists',
      exists (select 1 from pg_trigger
              where tgname='claims_audit_submitted' and not tgisinternal)),
    ('audit trigger fn is SECURITY DEFINER',
      (select p.prosecdef from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='public' and p.proname='audit_claim_submitted')),
    ('audit trigger fn pins search_path',
      (select array_to_string(p.proconfig, ',') like '%search_path%'
       from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='public' and p.proname='audit_claim_submitted')),
    ('item_status has no uppercase labels',
      not exists (select 1 from pg_enum e join pg_type t on t.oid=e.enumtypid
                  where t.typname='item_status' and e.enumlabel <> lower(e.enumlabel))),
    ('claim_status has no uppercase labels',
      not exists (select 1 from pg_enum e join pg_type t on t.oid=e.enumtypid
                  where t.typname='claim_status' and e.enumlabel <> lower(e.enumlabel))),
    ('items_select_own policy exists',
      exists (select 1 from pg_policies
              where schemaname='public' and tablename='items'
                and policyname='items_select_self')),
    ('profiles role/email lock trigger exists',
      exists (select 1 from pg_trigger
              where tgname='profiles_protect_fields' and not tgisinternal)),
    ('role management RPC is not executable by anon',
      not has_function_privilege('anon',
        'public.set_user_role(uuid, public.user_role)', 'EXECUTE'))
)
select label, case when ok then 'PASS' else 'FAIL' end as result from checks order by label;
