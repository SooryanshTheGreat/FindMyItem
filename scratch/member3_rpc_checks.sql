-- =============================================================================
-- Member 3 RPC checks — run against a disposable Postgres 16 with:
--   scratch/contract_prelude.sql, supabase/schema.sql,
--   20261129090000_member3_enum_values.sql,
--   20261129090500_member3_canonical_alignment.sql
-- Exits non-zero (ON_ERROR_STOP) on any unexpected error and prints PASS/FAIL.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off

create temp table t3 (n int generated always as identity, name text, ok boolean);
grant all on t3 to authenticated;

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'member@campus.edu'),
  ('22222222-2222-2222-2222-222222222222', 'rival@campus.edu'),
  ('33333333-3333-3333-3333-333333333333', 'custodian@campus.edu'),
  ('44444444-4444-4444-4444-444444444444', 'admin@campus.edu')
on conflict (id) do nothing;

update public.profiles set role = 'custodian' where id = '33333333-3333-3333-3333-333333333333';
update public.profiles set role = 'admin'     where id = '44444444-4444-4444-4444-444444444444';

insert into public.items (id, type, category, title, status, created_by, hidden_details)
values ('a0000000-0000-4000-8000-000000000001', 'found', 'Electronics',
        'Black Sony headphones', 'in_custody',
        '11111111-1111-1111-1111-111111111111',
        '{"serial":"TOP_SECRET_SERIAL"}');

insert into public.claims (id, item_id, claimant_id, claim_status, verification_notes)
values
  ('c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001',
   '11111111-1111-1111-1111-111111111111', 'pending', '{"serial":"TOP_SECRET_SERIAL"}'),
  ('c0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001',
   '22222222-2222-2222-2222-222222222222', 'pending', '{"serial":"guess"}');

-- T1: a plain member cannot approve, even naming themselves as reviewer.
do $$
declare v_done boolean := false;
begin
  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
  set local role authenticated;
  begin
    perform public.approve_claim_atomically(
      'c0000000-0000-4000-8000-000000000001',
      '11111111-1111-1111-1111-111111111111', 'self approve', null, null, 100, true, 1);
    v_done := true;
  exception when others then
    null; -- expected
  end;
  reset role;
  insert into t3 (name, ok) values ('T1 member cannot approve a claim', not v_done);
end $$;

-- T2: custodian approves claim 1 with a first OTP.
-- Clear the simulated JWT from T1: session-level settings survive `reset role`.
select set_config('request.jwt.claim.sub', '', false);
select public.approve_claim_atomically(
  'c0000000-0000-4000-8000-000000000001',
  '33333333-3333-3333-3333-333333333333',
  'Serial matches', 'hash-one', now() + interval '24 hours', 100, true, 1);

insert into t3 (name, ok) values
  ('T2a claim 1 approved', (select claim_status = 'approved' from public.claims where id = 'c0000000-0000-4000-8000-000000000001')),
  ('T2b item marked claimed and linked', (select status = 'claimed' and active_claim_id = 'c0000000-0000-4000-8000-000000000001' and pre_claim_status = 'in_custody' from public.items where id = 'a0000000-0000-4000-8000-000000000001')),
  ('T2c competitor auto-rejected', (select claim_status = 'rejected' from public.claims where id = 'c0000000-0000-4000-8000-000000000002')),
  ('T2d handover code issued', (select count(*) = 1 from public.handovers where claim_id = 'c0000000-0000-4000-8000-000000000001' and handover_status = 'pending'));

-- T3: no second approval for the same item.
do $$
declare v_done boolean := false;
begin
  begin
    perform public.approve_claim_atomically(
      'c0000000-0000-4000-8000-000000000002',
      '33333333-3333-3333-3333-333333333333', 'second', null, null, 100, false, 1);
    v_done := true;
  exception when others then null;
  end;
  insert into t3 (name, ok) values ('T3 duplicate approval fails safely', not v_done);
end $$;

-- T4: the database itself blocks a duplicate active claim by the same claimant.
do $$
declare v_blocked boolean := false;
begin
  begin
    insert into public.claims (item_id, claimant_id, claim_status, verification_notes)
    values ('a0000000-0000-4000-8000-000000000001',
            '22222222-2222-2222-2222-222222222222', 'pending', 'again');
  exception when unique_violation then v_blocked := true;
  end;
  insert into t3 (name, ok) values ('T4 duplicate active claim blocked by index', v_blocked);
end $$;

-- T5: wrong OTP counts attempts; third failure locks and escalates to admin_review.
select public.verify_handover_otp_atomically(
  'c0000000-0000-4000-8000-000000000001',
  '33333333-3333-3333-3333-333333333333', 'wrong-1', true, 'first try');
select public.verify_handover_otp_atomically(
  'c0000000-0000-4000-8000-000000000001',
  '33333333-3333-3333-3333-333333333333', 'wrong-2', true, 'second try');
select public.verify_handover_otp_atomically(
  'c0000000-0000-4000-8000-000000000001',
  '33333333-3333-3333-3333-333333333333', 'wrong-3', true, 'third try');

insert into t3 (name, ok) values
  ('T5a attempts counted', (select failed_attempts = 3 from public.handovers where claim_id = 'c0000000-0000-4000-8000-000000000001')),
  ('T5b OTP locked', (select is_locked and locked_at is not null from public.handovers where claim_id = 'c0000000-0000-4000-8000-000000000001')),
  ('T5c claim escalated to admin_review', (select claim_status = 'admin_review' from public.claims where id = 'c0000000-0000-4000-8000-000000000001'));

-- T6: locked OTP cannot be reused even with the right hash.
select public.verify_handover_otp_atomically(
  'c0000000-0000-4000-8000-000000000001',
  '33333333-3333-3333-3333-333333333333', 'hash-one', true, 'right code but locked');

insert into t3 (name, ok) values
  ('T6 locked OTP rejects the correct code', (select claim_status = 'admin_review' and used = false from public.handovers h join public.claims c on c.id = h.claim_id where c.id = 'c0000000-0000-4000-8000-000000000001'));

-- T7: admin reissues; only the ADMIN role may resolve.
do $$
declare v_done boolean := false;
begin
  begin
    perform public.resolve_admin_review_claim(
      'c0000000-0000-4000-8000-000000000001',
      '33333333-3333-3333-3333-333333333333',
      'REISSUE_OTP', 'try again', 'hash-two', now() + interval '24 hours', 1);
    v_done := true;
  exception when others then null;
  end;
  insert into t3 (name, ok) values ('T7a custodian cannot resolve admin_review', not v_done);
end $$;

select set_config('request.jwt.claim.sub', '', false);
select public.resolve_admin_review_claim(
  'c0000000-0000-4000-8000-000000000001',
  '44444444-4444-4444-4444-444444444444',
  'REISSUE_OTP', 'reissued after lockout', 'hash-two', now() + interval '24 hours', 1);

insert into t3 (name, ok) values
  ('T7b admin reissue restores approved', (select claim_status = 'approved' from public.claims where id = 'c0000000-0000-4000-8000-000000000001')),
  ('T7c exactly one live handover after reissue', (select count(*) = 1 from public.handovers where claim_id = 'c0000000-0000-4000-8000-000000000001' and handover_status = 'pending'));

-- T8: expired OTP fails.
update public.handovers set expires_at = now() - interval '1 minute'
 where claim_id = 'c0000000-0000-4000-8000-000000000001' and handover_status = 'pending';

select public.verify_handover_otp_atomically(
  'c0000000-0000-4000-8000-000000000001',
  '33333333-3333-3333-3333-333333333333', 'hash-two', true, 'expired');

insert into t3 (name, ok) values
  ('T8a expired OTP never completes the handover', (select bool_and(used = false) from public.handovers where claim_id = 'c0000000-0000-4000-8000-000000000001' and handover_status = 'void')),
  ('T8b expired OTP moves claim to admin_review', (select claim_status = 'admin_review' from public.claims where id = 'c0000000-0000-4000-8000-000000000001')),
  ('T8c item not returned on failure', (select status = 'claimed' from public.items where id = 'a0000000-0000-4000-8000-000000000001'));

-- T9: successful verification completes exactly one handover.
select set_config('request.jwt.claim.sub', '', false);
select public.resolve_admin_review_claim(
  'c0000000-0000-4000-8000-000000000001',
  '44444444-4444-4444-4444-444444444444',
  'REISSUE_OTP', 'final code', 'hash-three', now() + interval '24 hours', 1);

select public.verify_handover_otp_atomically(
  'c0000000-0000-4000-8000-000000000001',
  '33333333-3333-3333-3333-333333333333', 'hash-three', true, 'handed to owner');

insert into t3 (name, ok) values
  ('T9a claim completed', (select claim_status = 'completed' from public.claims where id = 'c0000000-0000-4000-8000-000000000001')),
  ('T9b item returned and unlinked', (select status = 'returned' and active_claim_id is null from public.items where id = 'a0000000-0000-4000-8000-000000000001')),
  ('T9c exactly one completed handover', (select count(*) = 1 from public.handovers where claim_id = 'c0000000-0000-4000-8000-000000000001' and handover_status = 'completed' and used));

-- T10: replay of the used code cannot complete again.
select public.verify_handover_otp_atomically(
  'c0000000-0000-4000-8000-000000000001',
  '33333333-3333-3333-3333-333333333333', 'hash-three', true, 'replay');

insert into t3 (name, ok) values
  ('T10 replay does not create a second handover', (select count(*) = 1 from public.handovers where claim_id = 'c0000000-0000-4000-8000-000000000001' and handover_status = 'completed'));

-- T11: inventory transitions.
insert into public.items (id, type, category, title, status, created_by)
values ('a0000000-0000-4000-8000-000000000002', 'found', 'Bags', 'Blue backpack', 'reported',
        '11111111-1111-1111-1111-111111111111');

do $$
declare v_done boolean := false;
begin
  begin
    perform public.update_inventory_status_atomically(
      'a0000000-0000-4000-8000-000000000002', 'returned',
      '33333333-3333-3333-3333-333333333333', 'bad transition', null);
    v_done := true;
  exception when others then null;
  end;
  insert into t3 (name, ok) values ('T11a direct return rejected', not v_done);
end $$;

select public.update_inventory_status_atomically(
  'a0000000-0000-4000-8000-000000000002', 'in_stock',
  '33333333-3333-3333-3333-333333333333', 'shelved', null);

insert into t3 (name, ok) values
  ('T11b reported -> in_stock allowed', (select status = 'in_stock' from public.items where id = 'a0000000-0000-4000-8000-000000000002'));

-- T12: member cannot perform staff inventory transition.
do $$
declare v_done boolean := false;
begin
  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
  set local role authenticated;
  begin
    perform public.update_inventory_status_atomically(
      'a0000000-0000-4000-8000-000000000002', 'in_custody',
      '11111111-1111-1111-1111-111111111111', 'self', null);
    v_done := true;
  exception when others then null;
  end;
  reset role;
  insert into t3 (name, ok) values ('T12 member cannot run staff inventory transition', not v_done);
end $$;

-- T13: stale handover expiry.
insert into public.items (id, type, category, title, status, created_by)
values ('a0000000-0000-4000-8000-000000000003', 'found', 'Keys', 'Dorm keys', 'claimed',
        '11111111-1111-1111-1111-111111111111');
update public.items set pre_claim_status = 'in_stock', active_claim_id = 'c0000000-0000-4000-8000-000000000003'
 where id = 'a0000000-0000-4000-8000-000000000003';
insert into public.claims (id, item_id, claimant_id, claim_status, verification_notes)
values ('c0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000003',
        '11111111-1111-1111-1111-111111111111', 'approved', 'keys');
insert into public.handovers (item_id, claim_id, custodian_id, handover_code_hash, handover_status, expires_at)
values ('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000003',
        '33333333-3333-3333-3333-333333333333', 'stale-hash', 'pending', now() - interval '2 hours');

select public.expire_stale_handovers(null);

insert into t3 (name, ok) values
  ('T13a stale handover voided', (select handover_status = 'void' from public.handovers where claim_id = 'c0000000-0000-4000-8000-000000000003')),
  ('T13b claim expired', (select claim_status = 'expired' from public.claims where id = 'c0000000-0000-4000-8000-000000000003')),
  ('T13c item released to shelf', (select status = 'in_stock' from public.items where id = 'a0000000-0000-4000-8000-000000000003'));

-- T14: audit integrity.
insert into t3 (name, ok) values
  ('T14a every staff RPC wrote audit rows', (select count(*) >= 8 from public.audit_logs)),
  ('T14b no audit row invents a foreign actor', (select count(*) = 0 from public.audit_logs a where a.actor_id is not null and not exists (select 1 from public.profiles p where p.id = a.actor_id))),
  ('T14c handover failure audited', (select count(*) >= 3 from public.audit_logs where action = 'handover_failed')),
  ('T14d claim decision audited', (select count(*) >= 1 from public.audit_logs where action = 'claim_decided')),
  ('T14e no member-written audit rows', (select count(*) = 0 from public.audit_logs where action = 'item_status_changed' and actor_id = '11111111-1111-1111-1111-111111111111'));

\echo '=== Member 3 RPC check results ==='
select n, name, case when ok then 'PASS' else 'FAIL' end as result from t3 order by n;

do $$
declare v_failed int;
begin
  select count(*) into v_failed from t3 where not ok;
  if v_failed > 0 then
    raise exception '% Member 3 check(s) FAILED', v_failed;
  end if;
  raise notice 'ALL MEMBER 3 CHECKS PASSED (% assertions)', (select count(*) from t3);
end $$;
