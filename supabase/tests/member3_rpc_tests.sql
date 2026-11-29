-- ============================================================================
-- Member 3 PostgreSQL RPC, Privilege, & Immutability Verification Suite
-- Run against a throwaway DB where schema.sql + 20261129090000 + 20261129090500
-- have been applied. Everything executes inside a transaction and rolls back.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_member_id    UUID := '10000000-0000-4000-8000-000000000001';
  v_member2_id   UUID := '10000000-0000-4000-8000-000000000002';
  v_custodian_id UUID := '10000000-0000-4000-8000-000000000003';
  v_admin_id     UUID := '10000000-0000-4000-8000-000000000004';
  v_item_id      UUID := '20000000-0000-4000-8000-000000000001';
  v_item2_id     UUID := '20000000-0000-4000-8000-000000000002';
  v_claim_id     UUID := '30000000-0000-4000-8000-000000000001';
  v_claim2_id    UUID := '30000000-0000-4000-8000-000000000002';
  v_claim3_id    UUID := '30000000-0000-4000-8000-000000000003';
  v_hash_good    TEXT := repeat('a', 64);
  v_hash_bad     TEXT := repeat('b', 64);
  v_hash_reissue TEXT := repeat('c', 64);
  v_res          JSONB;
  v_claim_status TEXT;
  v_item_status  TEXT;
  v_active_claim UUID;
  v_blocked      BOOLEAN;
BEGIN
  -- 0. Audit immutability: authenticated & service_role cannot DELETE/UPDATE audit_logs
  v_blocked := FALSE;
  SET LOCAL ROLE authenticated;
  BEGIN
    DELETE FROM public.audit_logs;
  EXCEPTION WHEN SQLSTATE '42501' THEN
    v_blocked := TRUE;
  END;
  RESET ROLE;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'Expected DELETE on audit_logs as authenticated to fail with 42501';
  END IF;

  v_blocked := FALSE;
  SET LOCAL ROLE service_role;
  BEGIN
    DELETE FROM public.audit_logs;
  EXCEPTION WHEN SQLSTATE '42501' THEN
    v_blocked := TRUE;
  END;
  RESET ROLE;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'Expected DELETE on audit_logs as service_role to fail with 42501';
  END IF;

  -- 0b. Function EXECUTE REVOKE/GRANT checks
  IF has_function_privilege(
       'anon',
       'public.approve_claim_atomically(uuid,uuid,text,text,timestamptz,int,boolean,int)'::regprocedure,
       'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'Expected anon EXECUTE privilege on approve_claim_atomically to be FALSE';
  END IF;

  IF has_function_privilege(
       'authenticated',
       'public.expire_stale_handovers(uuid)'::regprocedure,
       'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'Expected authenticated EXECUTE privilege on expire_stale_handovers to be FALSE';
  END IF;

  IF NOT has_function_privilege(
       'service_role',
       'public.approve_claim_atomically(uuid,uuid,text,text,timestamptz,int,boolean,int)'::regprocedure,
       'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'Expected service_role EXECUTE privilege on approve_claim_atomically to be TRUE';
  END IF;

  -- Seed fixture users/profiles/items/claims
  INSERT INTO auth.users (id, email)
  VALUES
    (v_member_id,    'test_m1@campus.edu'),
    (v_member2_id,   'test_m2@campus.edu'),
    (v_custodian_id, 'test_cust@campus.edu'),
    (v_admin_id,     'test_admin@campus.edu')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profiles (id, full_name, email, role)
  VALUES
    (v_member_id,    'Member One', 'test_m1@campus.edu',    'member'),
    (v_member2_id,   'Member Two', 'test_m2@campus.edu',    'member'),
    (v_custodian_id, 'Custodian',  'test_cust@campus.edu',  'custodian'),
    (v_admin_id,     'Admin',      'test_admin@campus.edu', 'admin')
  ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;

  INSERT INTO public.items (id, type, category, title, status, created_by, custodian_id, hidden_details)
  VALUES
    (v_item_id,  'found', 'Electronics', 'SQL Test Wallet', 'in_stock', v_custodian_id, v_custodian_id, 'blue card'),
    (v_item2_id, 'found', 'Keys',        'SQL Test Keys',   'in_stock', v_custodian_id, v_custodian_id, 'brass tag');

  INSERT INTO public.claims (id, item_id, claimant_id, claim_status, verification_notes)
  VALUES
    (v_claim_id,  v_item_id,  v_member_id,  'pending', 'blue card'),
    (v_claim2_id, v_item_id,  v_member2_id, 'pending', 'red card'),
    (v_claim3_id, v_item2_id, v_member_id,  'pending', 'brass tag');

  -- 1. approve_claim_atomically sets active_claim_id, pre_claim_status, rejects competing, issues pending handover
  v_res := public.approve_claim_atomically(
    v_claim_id, v_admin_id, 'ok', v_hash_good, NOW() + INTERVAL '24 hours', 95, TRUE, 1
  );
  ASSERT (v_res->'claim'->>'claim_status') = 'approved', 'Claim should be approved';
  ASSERT (v_res->'item'->>'status') = 'claimed', 'Item should be claimed';
  ASSERT (v_res->'handover'->>'handover_status') = 'pending', 'Handover should be pending';
  ASSERT (v_res->>'rejected_competing')::int = 1, 'Competing claim should be rejected';

  -- 2. 3 wrong OTPs lock handover & escalate claim to admin_review
  v_res := public.verify_handover_otp_atomically(v_claim_id, v_custodian_id, v_hash_bad, TRUE, 'try 1');
  ASSERT (v_res->>'status') = 'INVALID';
  v_res := public.verify_handover_otp_atomically(v_claim_id, v_custodian_id, v_hash_bad, TRUE, 'try 2');
  ASSERT (v_res->>'status') = 'INVALID';
  v_res := public.verify_handover_otp_atomically(v_claim_id, v_custodian_id, v_hash_bad, TRUE, 'try 3');
  ASSERT (v_res->>'status') = 'LOCKED';

  SELECT claim_status::text INTO v_claim_status FROM public.claims WHERE id = v_claim_id;
  ASSERT v_claim_status = 'admin_review', 'Claim should be admin_review after 3 wrong OTPs';

  -- 3. resolve_admin_review_claim REISSUE_OTP + valid handover completes item -> returned
  v_res := public.resolve_admin_review_claim(
    v_claim_id, v_admin_id, 'REISSUE_OTP', 'reissued', v_hash_reissue, NOW() + INTERVAL '24 hours', 1
  );
  ASSERT (v_res->'claim'->>'claim_status') = 'approved';

  v_res := public.verify_handover_otp_atomically(v_claim_id, v_custodian_id, v_hash_reissue, TRUE, 'verified');
  ASSERT (v_res->>'status') = 'VERIFIED';
  SELECT claim_status::text INTO v_claim_status FROM public.claims WHERE id = v_claim_id;
  SELECT status::text INTO v_item_status FROM public.items WHERE id = v_item_id;
  ASSERT v_claim_status = 'completed' AND v_item_status = 'returned';

  -- 4. resolve_admin_review_claim REJECT_AND_RELEASE restores item2 to in_stock
  UPDATE public.claims SET claim_status = 'admin_review' WHERE id = v_claim3_id;
  UPDATE public.items SET status = 'claimed', pre_claim_status = 'in_stock', active_claim_id = v_claim3_id WHERE id = v_item2_id;
  v_res := public.resolve_admin_review_claim(
    v_claim3_id, v_admin_id, 'REJECT_AND_RELEASE', 'fraud', NULL, NULL, 1
  );
  SELECT status::text, active_claim_id INTO v_item_status, v_active_claim FROM public.items WHERE id = v_item2_id;
  ASSERT v_item_status = 'in_stock' AND v_active_claim IS NULL;

  -- 5. update_inventory_status_atomically rejects invalid transition (returned -> in_stock)
  v_blocked := FALSE;
  BEGIN
    PERFORM public.update_inventory_status_atomically(v_item_id, 'in_stock'::public.item_status, v_admin_id, 'invalid', NULL);
  EXCEPTION WHEN OTHERS THEN
    v_blocked := TRUE;
  END;
  ASSERT v_blocked, 'returned -> in_stock must be rejected';

  -- 6. expire_stale_handovers closes expired handover/claim and restores item to in_stock
  UPDATE public.claims SET claim_status = 'pending' WHERE id = v_claim3_id;
  v_res := public.approve_claim_atomically(
    v_claim3_id, v_admin_id, 'for expiry', v_hash_good, NOW() - INTERVAL '1 hour', 90, FALSE, 1
  );
  v_res := public.expire_stale_handovers(NULL);
  ASSERT (v_res->>'expired_count')::int >= 1;
  SELECT claim_status::text INTO v_claim_status FROM public.claims WHERE id = v_claim3_id;
  SELECT status::text INTO v_item_status FROM public.items WHERE id = v_item2_id;
  ASSERT v_claim_status = 'expired' AND v_item_status = 'in_stock';

  RAISE NOTICE 'ALL MEMBER 3 SQL RPC TESTS PASSED';
END $$;

RESET ROLE;
ROLLBACK;
