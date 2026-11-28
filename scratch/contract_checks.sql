-- Contract probes against the canonical supabase/schema.sql.
\echo '=== 1. items columns present in canonical schema ==='
select column_name
from information_schema.columns
where table_schema = 'public'
  and table_name = 'items'
  and column_name in (
    'created_by', 'hidden_details', 'photo_url', 'date_lost_or_found',
    'reporter_id', 'private_details', 'image_url', 'date_reported'
  )
order by column_name;

\echo '=== 2. seed two members (profiles auto-created by trigger) ==='
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@campus.edu'),
  ('22222222-2222-2222-2222-222222222222', 'b@campus.edu')
on conflict (id) do nothing;

select id, email, role from public.profiles order by email;

\echo '=== 3. canonical insert (lowercase enum + created_by) ==='
do $$
begin
  begin
    insert into public.items (type, category, title, created_by)
    values ('lost', 'Electronics', 'Canonical probe item A',
            '11111111-1111-1111-1111-111111111111');
    raise notice 'PROBE canonical insert: OK';
  exception when others then
    raise notice 'PROBE canonical insert: FAILED -> %', sqlerrm;
  end;
end
$$;

\echo '=== 4. Member 2 itemService insert shape (uppercase enum + reporter_id) ==='
do $$
begin
  begin
    insert into public.items (type, category, title, reporter_id)
    values ('LOST', 'Electronics', 'Member 2 probe item',
            '11111111-1111-1111-1111-111111111111');
    raise notice 'PROBE member2 insert: OK (unexpected)';
  exception when others then
    raise notice 'PROBE member2 insert: FAILED -> %', sqlerrm;
  end;
end
$$;

\echo '=== 5. Member 2 itemService select columns ==='
do $$
begin
  begin
    execute 'select reporter_id, date_reported, image_url, private_details from public.items limit 1';
    raise notice 'PROBE member2 select: OK (unexpected)';
  exception when others then
    raise notice 'PROBE member2 select: FAILED -> %', sqlerrm;
  end;
end
$$;

\echo '=== 6. claims.status (Member 3 / legacy) vs claims.claim_status (canonical) ==='
do $$
begin
  begin
    execute 'select status from public.claims limit 1';
    raise notice 'PROBE claims.status: OK (legacy shape)';
  exception when others then
    raise notice 'PROBE claims.status: FAILED -> %', sqlerrm;
  end;
  begin
    execute 'select claim_status from public.claims limit 1';
    raise notice 'PROBE claims.claim_status: OK (canonical shape)';
  exception when others then
    raise notice 'PROBE claims.claim_status: FAILED -> %', sqlerrm;
  end;
end
$$;

\echo '=== 7. Member 3 RPC names exist? ==='
select p.proname
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'approve_claim_atomically', 'verify_handover_otp_atomically',
    'resolve_admin_review_claim', 'update_inventory_status_atomically',
    'expire_stale_handovers',
    'update_claim_status', 'mark_handover_verified', 'create_handover',
    'verify_handover_code'
  )
order by p.proname;

\echo '=== 8. browse visibility for member A (RLS) ==='
insert into public.items (type, category, title, created_by) values
  ('found', 'Bags', 'Member B found item',
   '22222222-2222-2222-2222-222222222222')
on conflict do nothing;

set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
select 'base table items' as source, count(*) from public.items
union all
select 'items_public_view', count(*) from public.items_public_view;
reset role;
