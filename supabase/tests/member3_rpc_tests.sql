-- ============================================================================
-- Member 3 PostgreSQL RPC, Privilege, & Immutability Verification Suite
-- Run against a throwaway DB where schema.sql + 20261128234500_member3_hardening.sql
-- have been applied. Everything executes inside a transaction and rolls back.
-- Uses ASSERT and explicit outside-block RAISE EXCEPTION (never swallows failures).
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_member_id UUID := '10000000-0000-4000-8000-000000000001';
  v_member2_id UUID := '10000000-0000-4000-8000-000000000002';
  v_custodian_id UUID := '10000000-0000-4000-8000-000000000003';
  v_admin_id UUID := '10000000-0000-4000-8000-000000000004';
  v_item_id UUID := '20000000-0000-4000-8000-000000000001';
  v_item2_id UUID := '20000000-0000-4000-8000-000000000002';
  v_claim_id UUID := '30000000-0000-4000-8000-000000000001';
  v_claim2_id UUID := '30000000-0000-4000-8000-000000000002';
  v_claim3_id UUID := '30000000-0000-4000-8000-000000000003';
  v_hash_good TEXT := repeat('a', 64);
  v_hash_bad TEXT := repeat('b', 64);
  v_hash_reissue TEXT := repeat('c', 64);
  v_res JSONB;
  v_status TEXT;
  v_active_claim UUID;
  v_blocked BOOLEAN;
BEGIN
  -- 0. Statement-level audit immutability MUST block UPDATE/DELETE even on empty table
  v_blocked := FALSE;
  BEGIN
    DELETE FROM public.audit_logs;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    v_blocked := TRUE;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'Expected DELETE on audit_logs (empty table) to fail with trigger exception P0001';
  END IF;

  -- 0b. Function EXECUTE REVOKE check (fails loudly if anon/authenticated granted EXECUTE)
  IF has_function_privilege(
       'anon',
       'public.approve_claim_atomically(uuid,uuid,text,text,timestamptz,numeric,boolean,integer)'::regprocedure,
       'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'Expected anon EXECUTE privilege on approve_claim_atomically to be FALSE';
  END IF;

  IF has_function_privilege(
       'authenticated',
       'public.approve_claim_atomically(uuid,uuid,text,text,timestamptz,numeric,boolean,integer)'::regprocedure,
       'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'Expected authenticated EXECUTE privilege on approve_claim_atomically to be FALSE';
  END IF;

  INSERT INTO auth.users (id, email)
  VALUES
    (v_member_id, 'test_m1@campus.edu'),
    (v_member2_id, 'test_m2@campus.edu'),
    (v_custodian_id, 'test_cust@campus.edu'),
    (v_admin_id, 'test_admin@campus.edu')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profiles (id, full_name, email, role)
  VALUES
    (v_member_id, 'Member One', 'test_m1@campus.edu', 'MEMBER'),
    (v_member2_id, 'Member Two', 'test_m2@campus.edu', 'MEMBER'),
    (v_custodian_id, 'Custodian', 'test_cust@campus.edu', 'CUSTODIAN'),
    (v_admin_id, 'Admin', 'test_admin@campus.edu', 'ADMIN')
  ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;

  INSERT INTO public.items (id, type, category, title, status, reporter_id, custodian_id, private_details)
  VALUES
    (v_item_id, 'FOUND', 'Phone', 'Test Phone', 'IN_STOCK', v_custodian_id, v_custodian_id, 'cat wallpaper'),
    (v_item2_id, 'FOUND', 'Wallet', 'Test Wallet', 'IN_STOCK', v_custodian_id, v_custodian_id, 'library card');

  INSERT INTO public.claims (id, item_id, claimant_id, status, answers)
  VALUES
    (v_claim_id, v_item_id, v_member_id, 'PENDING', 'cat wallpaper'),
    (v_claim2_id, v_item_id, v_member2_id, 'PENDING', 'dog wallpaper');

  -- 1. Partial unique index prevents duplicate active claim
  v_blocked := FALSE;
  BEGIN
    INSERT INTO public.claims (item_id, claimant_id, status, answers)
    VALUES (v_item_id, v_member_id, 'PENDING', 'duplicate');
  EXCEPTION WHEN unique_violation THEN
    v_blocked := TRUE;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'Expected duplicate active claim insert to fail with unique_violation';
  END IF;

  -- 2. approve_claim_atomically sets active_claim_id, pre_claim_status, rejects competing, issues ACTIVE handover
  v_res := public.approve_claim_atomically(
    v_claim_id, v_custodian_id, 'Looks good', v_hash_good, NOW() + INTERVAL '24 hours', 95, TRUE, 1
  );
  ASSERT (v_res->'claim'->>'status') = 'APPROVED', 'Claim should be APPROVED';
  ASSERT (v_res->'item'->>'status') = 'CLAIMED', 'Item should be CLAIMED';
  SELECT active_claim_id INTO v_active_claim FROM public.items WHERE id = v_item_id;
  ASSERT v_active_claim = v_claim_id, 'items.active_claim_id should equal winning claim';
  SELECT status INTO v_status FROM public.claims WHERE id = v_claim2_id;
  ASSERT v_status = 'REJECTED', 'Competing claim should be REJECTED';

  -- 3. verify_handover_otp_atomically: 3 failures lock OTP and escalate to ADMIN_REVIEW
  v_res := public.verify_handover_otp_atomically(v_claim_id, v_custodian_id, v_hash_bad, TRUE, '');
  ASSERT (v_res->>'status') = 'INVALID' AND (v_res->>'attempts_remaining')::INT = 2;

  v_res := public.verify_handover_otp_atomically(v_claim_id, v_custodian_id, v_hash_bad, TRUE, '');
  ASSERT (v_res->>'status') = 'INVALID' AND (v_res->>'attempts_remaining')::INT = 1;

  v_res := public.verify_handover_otp_atomically(v_claim_id, v_custodian_id, v_hash_bad, TRUE, '');
  ASSERT (v_res->>'status') = 'LOCKED' AND (v_res->>'claim_status') = 'ADMIN_REVIEW';

  -- 4. resolve_admin_review_claim REISSUE_OTP + verify success clears active_claim_id
  v_res := public.resolve_admin_review_claim(
    v_claim_id, v_admin_id, 'REISSUE_OTP', 'Admin cleared', v_hash_reissue, NOW() + INTERVAL '24 hours', 1
  );
  ASSERT (v_res->'claim'->>'status') = 'APPROVED';

  v_res := public.issue_handover_otp_atomically(v_claim_id, v_custodian_id, v_hash_good, NOW() + INTERVAL '24 hours', 1);
  ASSERT (SELECT COUNT(*) FROM public.handovers WHERE claim_id = v_claim_id AND status = 'SUPERSEDED') >= 1;

  v_res := public.verify_handover_otp_atomically(v_claim_id, v_custodian_id, v_hash_good, TRUE, 'Handed over');
  ASSERT (v_res->>'status') = 'VERIFIED';
  ASSERT (v_res->'claim'->>'status') = 'COMPLETED';
  ASSERT (v_res->'item'->>'status') = 'RETURNED';
  SELECT active_claim_id INTO v_active_claim FROM public.items WHERE id = v_item_id;
  ASSERT v_active_claim IS NULL, 'items.active_claim_id should clear on completion';

  -- 5. update_inventory_status_atomically rejects invalid transitions and auto-rejects PENDING claims on DISPOSED
  INSERT INTO public.claims (id, item_id, claimant_id, status, answers)
  VALUES (v_claim3_id, v_item2_id, v_member_id, 'PENDING', 'library card');

  v_res := public.update_inventory_status_atomically(v_item2_id, 'DISPOSED', v_admin_id, 'Damaged', NULL);
  ASSERT (v_res->>'auto_rejected_claims_count')::INT = 1;

  v_blocked := FALSE;
  BEGIN
    PERFORM public.update_inventory_status_atomically(v_item2_id, 'IN_STOCK', v_admin_id, 'Invalid', NULL);
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    v_blocked := TRUE;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'Expected DISPOSED -> IN_STOCK transition to fail';
  END IF;

  -- 6. Audit immutability & ON DELETE RESTRICT profile deletion test (soft-delete required)
  v_blocked := FALSE;
  BEGIN
    DELETE FROM public.profiles WHERE id = v_custodian_id;
  EXCEPTION WHEN foreign_key_violation THEN
    v_blocked := TRUE;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'Expected hard delete of audited profile to fail with ON DELETE RESTRICT';
  END IF;

  v_blocked := FALSE;
  BEGIN
    UPDATE public.audit_logs SET action_type = 'TAMPERED' WHERE item_id = v_item_id;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    v_blocked := TRUE;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'Expected UPDATE on audit_logs to fail';
  END IF;

  v_blocked := FALSE;
  BEGIN
    DELETE FROM public.audit_logs WHERE item_id = v_item_id;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    v_blocked := TRUE;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'Expected DELETE on audit_logs to fail';
  END IF;

  -- 7. expire_stale_handovers marks expired ACTIVE handovers EXPIRED and reverts claim/item
  UPDATE public.items SET status = 'CLAIMED', pre_claim_status = 'IN_STOCK', active_claim_id = v_claim_id WHERE id = v_item_id;
  UPDATE public.claims SET status = 'APPROVED' WHERE id = v_claim_id;
  INSERT INTO public.handovers (item_id, claim_id, custodian_id, recipient_id, handover_code_hash, status, id_verified, expires_at)
  VALUES (v_item_id, v_claim_id, v_custodian_id, v_member_id, v_hash_good, 'ACTIVE', FALSE, NOW() - INTERVAL '1 hour');

  v_res := public.expire_stale_handovers(NULL);
  ASSERT (v_res->>'expired_count')::INT >= 1;
  SELECT status INTO v_status FROM public.claims WHERE id = v_claim_id;
  ASSERT v_status = 'PENDING', 'Expired handover should revert claim to PENDING';
  SELECT status, active_claim_id INTO v_status, v_active_claim FROM public.items WHERE id = v_item_id;
  ASSERT v_status = 'IN_STOCK' AND v_active_claim IS NULL, 'Expired handover should restore item to IN_STOCK and clear active_claim_id';

  RAISE NOTICE 'ALL MEMBER 3 SQL RPC TESTS PASSED';
END $$;

ROLLBACK;
