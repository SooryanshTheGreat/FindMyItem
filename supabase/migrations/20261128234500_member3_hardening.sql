-- ============================================================================
-- Find MY Item - Member 3 Security, Atomicity, Lifecycle & RLS Hardening
-- Migration: 20261128234500_member3_hardening.sql
-- STATUS: UNTESTED AGAINST LIVE POSTGRES (awaiting DATABASE_URL in Phase 2)
--
-- !!! CONTRACT CONFLICT — DO NOT APPLY ON TOP OF supabase/schema.sql !!!
-- This migration was authored against the superseded pre-Sprint-11 schema
-- (items.reporter_id/private_details/date_reported/image_url, claims.status,
-- UPPERCASE enum values, audit_logs.item_id/user_id). supabase/schema.sql is
-- the canonical contract (created_by/hidden_details/date_lost_or_found/
-- photo_url, claims.claim_status, lowercase enums, audit_logs actor_id/action/
-- entity_type/entity_id/details). Applying this file after schema.sql fails on
-- the enum-typed status columns and the renamed columns.
-- See docs/DATABASE_FRONTEND_CONTRACT_AUDIT.md for the full evidence and the
-- remediation plan; Member 1 must approve the reconciled contract first.
-- Idempotent migration: safe to run multiple times.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. SCHEMA HARDENING (items, claims, handovers, audit_logs)
-- ============================================================================

-- 1a. Items: custody tracking, pre_claim_status, and explicit active_claim_id lock
ALTER TABLE public.items
  ADD COLUMN IF NOT EXISTS custodian_id UUID REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS pre_claim_status TEXT,
  ADD COLUMN IF NOT EXISTS active_claim_id UUID;

ALTER TABLE public.items DROP CONSTRAINT IF EXISTS items_status_check;
ALTER TABLE public.items
  ADD CONSTRAINT items_status_check
  CHECK (status IN ('REPORTED', 'IN_STOCK', 'IN_CUSTODY', 'CLAIMED', 'RETURNED', 'TRANSFERRED', 'DISPOSED'));

-- 1b. Claims: status constraint, updated_at, and DB-level active duplicate guard
ALTER TABLE public.claims
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW());

ALTER TABLE public.claims DROP CONSTRAINT IF EXISTS claims_status_check;
ALTER TABLE public.claims
  ADD CONSTRAINT claims_status_check
  CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'COMPLETED', 'ADMIN_REVIEW', 'EXPIRED'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_claims_unique_active_claimant_item
  ON public.claims (claimant_id, item_id)
  WHERE status IN ('PENDING', 'APPROVED', 'ADMIN_REVIEW');

-- FK for items.active_claim_id (created after claims exists)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'items_active_claim_id_fkey'
      AND conrelid = 'public.items'::regclass
  ) THEN
    ALTER TABLE public.items
      ADD CONSTRAINT items_active_claim_id_fkey
      FOREIGN KEY (active_claim_id) REFERENCES public.claims(id) ON DELETE SET NULL;
  END IF;
END $$;

-- 1c. Handovers: hashed OTP, hash_version for pepper rotation, lifecycle status, lockout
ALTER TABLE public.handovers
  ADD COLUMN IF NOT EXISTS handover_code_hash TEXT,
  ADD COLUMN IF NOT EXISTS hash_version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS status TEXT,
  ADD COLUMN IF NOT EXISTS failed_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS locked_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMP WITH TIME ZONE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'handovers'
      AND column_name = 'handover_code'
      AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.handovers ALTER COLUMN handover_code DROP NOT NULL;
  END IF;
END $$;

UPDATE public.handovers
SET status = CASE
  WHEN id_verified = TRUE THEN 'VERIFIED'
  WHEN is_locked = TRUE OR failed_attempts >= 3 THEN 'LOCKED'
  WHEN expires_at IS NOT NULL AND expires_at < NOW() THEN 'EXPIRED'
  ELSE 'ACTIVE'
END
WHERE status IS NULL;

ALTER TABLE public.handovers ALTER COLUMN status SET DEFAULT 'ACTIVE';
ALTER TABLE public.handovers ALTER COLUMN status SET NOT NULL;

ALTER TABLE public.handovers DROP CONSTRAINT IF EXISTS handovers_status_check;
ALTER TABLE public.handovers
  ADD CONSTRAINT handovers_status_check
  CHECK (status IN ('ACTIVE', 'SUPERSEDED', 'VERIFIED', 'LOCKED', 'EXPIRED'));

CREATE UNIQUE INDEX IF NOT EXISTS idx_handovers_one_active_per_claim
  ON public.handovers (claim_id)
  WHERE status = 'ACTIVE';

-- 1d. Audit logs: structured columns, indexes, and ON DELETE RESTRICT FKs
-- NOTE: Because audit_logs is immutable (UPDATE/DELETE blocked by triggers), FKs must use
-- ON DELETE RESTRICT (never ON DELETE SET NULL / CASCADE) so parent rows cannot be hard-deleted;
-- profiles, items, and claims must use soft-delete / archival patterns instead.
ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS action_type TEXT,
  ADD COLUMN IF NOT EXISTS claim_id UUID,
  ADD COLUMN IF NOT EXISTS previous_state JSONB,
  ADD COLUMN IF NOT EXISTS new_state JSONB,
  ADD COLUMN IF NOT EXISTS actor_type TEXT NOT NULL DEFAULT 'USER',
  ADD COLUMN IF NOT EXISTS actor_label TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW());

ALTER TABLE public.audit_logs DROP CONSTRAINT IF EXISTS audit_logs_item_id_fkey;
ALTER TABLE public.audit_logs
  ADD CONSTRAINT audit_logs_item_id_fkey
  FOREIGN KEY (item_id) REFERENCES public.items(id) ON DELETE RESTRICT;

ALTER TABLE public.audit_logs DROP CONSTRAINT IF EXISTS audit_logs_user_id_fkey;
ALTER TABLE public.audit_logs
  ADD CONSTRAINT audit_logs_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;

ALTER TABLE public.audit_logs DROP CONSTRAINT IF EXISTS audit_logs_claim_id_fkey;
ALTER TABLE public.audit_logs
  ADD CONSTRAINT audit_logs_claim_id_fkey
  FOREIGN KEY (claim_id) REFERENCES public.claims(id) ON DELETE RESTRICT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'audit_logs'
      AND column_name = 'action'
  ) THEN
    IF EXISTS (SELECT 1 FROM public.audit_logs WHERE action_type IS NULL) THEN
      UPDATE public.audit_logs
      SET action_type = COALESCE(action_type, action)
      WHERE action_type IS NULL;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'audit_logs'
        AND column_name = 'action'
        AND is_nullable = 'NO'
    ) THEN
      ALTER TABLE public.audit_logs ALTER COLUMN action DROP NOT NULL;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.audit_logs WHERE action_type IS NULL OR created_at IS NULL) THEN
    UPDATE public.audit_logs
    SET action_type = COALESCE(action_type, 'LEGACY_EVENT'),
        created_at = COALESCE(created_at, timestamp, TIMEZONE('utc'::text, NOW()))
    WHERE action_type IS NULL OR created_at IS NULL;
  END IF;
END $$;

ALTER TABLE public.audit_logs ALTER COLUMN action_type SET NOT NULL;
ALTER TABLE public.audit_logs ALTER COLUMN created_at SET NOT NULL;

ALTER TABLE public.audit_logs DROP CONSTRAINT IF EXISTS audit_logs_actor_type_check;
ALTER TABLE public.audit_logs
  ADD CONSTRAINT audit_logs_actor_type_check
  CHECK (actor_type IN ('USER', 'SYSTEM'));

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at_desc ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_item_id ON public.audit_logs (item_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id ON public.audit_logs (user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_claim_id ON public.audit_logs (claim_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_type ON public.audit_logs (action_type);

-- ============================================================================
-- 2. AUDIT LOG IMMUTABILITY TRIGGERS (STATEMENT + ROW) & PRIVILEGES
-- Statement-level triggers ensure UPDATE/DELETE/TRUNCATE fail even on empty tables.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.prevent_audit_logs_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: % operations are strictly prohibited.', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_no_update_delete ON public.audit_logs;
DROP TRIGGER IF EXISTS trg_audit_logs_no_update_delete_stmt ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_no_update_delete_stmt
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.prevent_audit_logs_mutation();

DROP TRIGGER IF EXISTS trg_audit_logs_no_truncate ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_no_truncate
  BEFORE TRUNCATE ON public.audit_logs
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.prevent_audit_logs_mutation();

REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.audit_logs FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 3. INTERNAL HELPER: CONSTANT-TIME HASH COMPARISON
-- ============================================================================

CREATE OR REPLACE FUNCTION public.constant_time_hash_equals(a TEXT, b TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_bytes_a BYTEA;
  v_bytes_b BYTEA;
  v_len_a INT;
  v_len_b INT;
  v_max_len INT;
  v_diff INT;
  v_i INT;
  v_byte_a INT;
  v_byte_b INT;
BEGIN
  IF a IS NULL OR b IS NULL THEN
    RETURN FALSE;
  END IF;

  v_bytes_a := convert_to(a, 'UTF8');
  v_bytes_b := convert_to(b, 'UTF8');
  v_len_a := octet_length(v_bytes_a);
  v_len_b := octet_length(v_bytes_b);
  v_max_len := GREATEST(v_len_a, v_len_b);
  v_diff := v_len_a # v_len_b;

  FOR v_i IN 0..(v_max_len - 1) LOOP
    v_byte_a := CASE WHEN v_i < v_len_a THEN get_byte(v_bytes_a, v_i) ELSE 0 END;
    v_byte_b := CASE WHEN v_i < v_len_b THEN get_byte(v_bytes_b, v_i) ELSE 0 END;
    v_diff := v_diff | (v_byte_a # v_byte_b);
  END LOOP;

  RETURN v_diff = 0;
END;
$$;

REVOKE ALL ON FUNCTION public.constant_time_hash_equals(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.constant_time_hash_equals(TEXT, TEXT) TO service_role;

-- ============================================================================
-- 4. ATOMIC RPC: approve_claim_atomically
-- IMPORTANT: Node backend MUST authenticate the caller before passing p_reviewer_id.
-- ============================================================================

DROP FUNCTION IF EXISTS public.approve_claim_atomically(UUID, UUID, TEXT, TEXT, TIMESTAMP WITH TIME ZONE, NUMERIC, BOOLEAN);

CREATE OR REPLACE FUNCTION public.approve_claim_atomically(
  p_claim_id UUID,
  p_reviewer_id UUID,
  p_admin_remarks TEXT DEFAULT '',
  p_handover_code_hash TEXT DEFAULT NULL,
  p_expires_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
  p_answer_match_score NUMERIC DEFAULT NULL,
  p_reject_competing BOOLEAN DEFAULT TRUE,
  p_hash_version INTEGER DEFAULT 1
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reviewer_role TEXT;
  v_claim public.claims%ROWTYPE;
  v_item public.items%ROWTYPE;
  v_competing RECORD;
  v_updated_claim public.claims%ROWTYPE;
  v_updated_item public.items%ROWTYPE;
  v_handover public.handovers%ROWTYPE;
  v_pre_claim_status TEXT;
BEGIN
  SELECT role INTO v_reviewer_role
  FROM public.profiles
  WHERE id = p_reviewer_id;

  IF v_reviewer_role IS NULL OR v_reviewer_role NOT IN ('ADMIN', 'CUSTODIAN') THEN
    RAISE EXCEPTION 'Unauthorized: reviewer % must hold ADMIN or CUSTODIAN role.', p_reviewer_id;
  END IF;

  SELECT * INTO v_claim
  FROM public.claims
  WHERE id = p_claim_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Claim % not found.', p_claim_id;
  END IF;

  IF v_claim.status NOT IN ('PENDING', 'ADMIN_REVIEW') THEN
    RAISE EXCEPTION 'Claim % cannot be approved from status %.', p_claim_id, v_claim.status;
  END IF;

  IF v_claim.status = 'ADMIN_REVIEW' AND v_reviewer_role <> 'ADMIN' THEN
    RAISE EXCEPTION 'Only an ADMIN can approve a claim in ADMIN_REVIEW status.';
  END IF;

  SELECT * INTO v_item
  FROM public.items
  WHERE id = v_claim.item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item % not found.', v_claim.item_id;
  END IF;

  IF v_item.status IN ('TRANSFERRED', 'DISPOSED', 'RETURNED') THEN
    RAISE EXCEPTION 'Item % cannot be claimed from terminal status %.', v_item.id, v_item.status;
  END IF;

  -- Verify CLAIMED ownership strictly via items.active_claim_id (never inferred from status alone)
  IF v_item.status = 'CLAIMED' THEN
    IF v_item.active_claim_id IS DISTINCT FROM p_claim_id OR v_claim.status <> 'ADMIN_REVIEW' THEN
      RAISE EXCEPTION 'Item % is already claimed by another active claim (%).', v_item.id, v_item.active_claim_id;
    END IF;
  END IF;

  v_pre_claim_status := CASE
    WHEN v_item.status <> 'CLAIMED' THEN v_item.status
    ELSE COALESCE(NULLIF(v_item.pre_claim_status, ''), 'IN_STOCK')
  END;

  UPDATE public.claims
  SET status = 'APPROVED',
      admin_remarks = COALESCE(NULLIF(BTRIM(p_admin_remarks), ''), admin_remarks),
      updated_at = TIMEZONE('utc'::text, NOW())
  WHERE id = p_claim_id
  RETURNING * INTO v_updated_claim;

  UPDATE public.items
  SET status = 'CLAIMED',
      pre_claim_status = v_pre_claim_status,
      active_claim_id = p_claim_id
  WHERE id = v_item.id
  RETURNING * INTO v_updated_item;

  IF p_reject_competing THEN
    FOR v_competing IN
      SELECT id, status
      FROM public.claims
      WHERE item_id = v_item.id
        AND status IN ('PENDING', 'ADMIN_REVIEW')
        AND id <> p_claim_id
      FOR UPDATE
    LOOP
      UPDATE public.claims
      SET status = 'REJECTED',
          admin_remarks = 'Another claim was approved for this item.',
          updated_at = TIMEZONE('utc'::text, NOW())
      WHERE id = v_competing.id;

      INSERT INTO public.audit_logs (action_type, user_id, item_id, claim_id, previous_state, new_state)
      VALUES (
        'CLAIM_REJECTED',
        p_reviewer_id,
        v_item.id,
        v_competing.id,
        jsonb_build_object('status', v_competing.status),
        jsonb_build_object(
          'status', 'REJECTED',
          'admin_remarks', 'Another claim was approved for this item.',
          'superseded_by_claim_id', p_claim_id
        )
      );
    END LOOP;
  END IF;

  UPDATE public.handovers
  SET status = 'SUPERSEDED'
  WHERE claim_id = p_claim_id
    AND status = 'ACTIVE';

  IF p_handover_code_hash IS NOT NULL THEN
    INSERT INTO public.handovers (
      item_id,
      claim_id,
      custodian_id,
      recipient_id,
      handover_code,
      handover_code_hash,
      hash_version,
      status,
      id_verified,
      failed_attempts,
      is_locked,
      expires_at
    )
    VALUES (
      v_item.id,
      p_claim_id,
      p_reviewer_id,
      v_claim.claimant_id,
      NULL,
      p_handover_code_hash,
      COALESCE(p_hash_version, 1),
      'ACTIVE',
      FALSE,
      0,
      FALSE,
      COALESCE(p_expires_at, NOW() + INTERVAL '48 hours')
    )
    RETURNING * INTO v_handover;

    INSERT INTO public.audit_logs (action_type, user_id, item_id, claim_id, previous_state, new_state)
    VALUES (
      'OTP_GENERATED',
      p_reviewer_id,
      v_item.id,
      p_claim_id,
      NULL,
      jsonb_build_object(
        'handover_id', v_handover.id,
        'recipient_id', v_claim.claimant_id,
        'hash_version', v_handover.hash_version,
        'expires_at', v_handover.expires_at
      )
    );
  END IF;

  INSERT INTO public.audit_logs (action_type, user_id, item_id, claim_id, previous_state, new_state)
  VALUES (
    'CLAIM_APPROVED',
    p_reviewer_id,
    v_item.id,
    p_claim_id,
    jsonb_build_object('claim_status', v_claim.status, 'item_status', v_item.status),
    jsonb_build_object(
      'claim_status', 'APPROVED',
      'item_status', 'CLAIMED',
      'active_claim_id', p_claim_id,
      'admin_remarks', COALESCE(NULLIF(BTRIM(p_admin_remarks), ''), v_claim.admin_remarks),
      'answer_match_score', p_answer_match_score
    )
  );

  RETURN jsonb_build_object(
    'claim', to_jsonb(v_updated_claim),
    'item', to_jsonb(v_updated_item),
    'handover', CASE WHEN v_handover.id IS NOT NULL THEN to_jsonb(v_handover) ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_claim_atomically(UUID, UUID, TEXT, TEXT, TIMESTAMP WITH TIME ZONE, NUMERIC, BOOLEAN, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_claim_atomically(UUID, UUID, TEXT, TEXT, TIMESTAMP WITH TIME ZONE, NUMERIC, BOOLEAN, INTEGER) TO service_role;

-- ============================================================================
-- 5. ATOMIC RPC: resolve_admin_review_claim (ADMIN only)
-- IMPORTANT: Node backend MUST authenticate the caller before passing p_admin_id.
-- ============================================================================

DROP FUNCTION IF EXISTS public.resolve_admin_review_claim(UUID, UUID, TEXT, TEXT, TEXT, TIMESTAMP WITH TIME ZONE);

CREATE OR REPLACE FUNCTION public.resolve_admin_review_claim(
  p_claim_id UUID,
  p_admin_id UUID,
  p_action TEXT,
  p_remarks TEXT DEFAULT '',
  p_handover_code_hash TEXT DEFAULT NULL,
  p_expires_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
  p_hash_version INTEGER DEFAULT 1
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_admin_role TEXT;
  v_claim public.claims%ROWTYPE;
  v_item public.items%ROWTYPE;
  v_updated_claim public.claims%ROWTYPE;
  v_updated_item public.items%ROWTYPE;
  v_handover public.handovers%ROWTYPE;
  v_release_status TEXT;
BEGIN
  SELECT role INTO v_admin_role
  FROM public.profiles
  WHERE id = p_admin_id;

  IF v_admin_role IS NULL OR v_admin_role <> 'ADMIN' THEN
    RAISE EXCEPTION 'Unauthorized: only ADMIN may resolve ADMIN_REVIEW claims.';
  END IF;

  IF p_action NOT IN ('REISSUE_OTP', 'REJECT_AND_RELEASE') THEN
    RAISE EXCEPTION 'Invalid action %: expected REISSUE_OTP or REJECT_AND_RELEASE.', p_action;
  END IF;

  SELECT * INTO v_claim
  FROM public.claims
  WHERE id = p_claim_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Claim % not found.', p_claim_id;
  END IF;

  IF v_claim.status <> 'ADMIN_REVIEW' THEN
    RAISE EXCEPTION 'Claim % is not in ADMIN_REVIEW status (current: %).', p_claim_id, v_claim.status;
  END IF;

  SELECT * INTO v_item
  FROM public.items
  WHERE id = v_claim.item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item % not found.', v_claim.item_id;
  END IF;

  IF p_action = 'REISSUE_OTP' THEN
    IF p_handover_code_hash IS NULL OR BTRIM(p_handover_code_hash) = '' THEN
      RAISE EXCEPTION 'p_handover_code_hash is required for REISSUE_OTP.';
    END IF;

    IF v_item.status IN ('TRANSFERRED', 'DISPOSED', 'RETURNED') THEN
      RAISE EXCEPTION 'Item % is in terminal status % and cannot reissue OTP.', v_item.id, v_item.status;
    END IF;

    IF v_item.status = 'CLAIMED' AND v_item.active_claim_id IS DISTINCT FROM p_claim_id THEN
      RAISE EXCEPTION 'Item % is currently claimed by another claim (%).', v_item.id, v_item.active_claim_id;
    END IF;

    UPDATE public.handovers
    SET status = 'SUPERSEDED'
    WHERE claim_id = p_claim_id
      AND status = 'ACTIVE';

    UPDATE public.claims
    SET status = 'APPROVED',
        admin_remarks = COALESCE(NULLIF(BTRIM(p_remarks), ''), 'Admin cleared ADMIN_REVIEW and reissued handover OTP.'),
        updated_at = TIMEZONE('utc'::text, NOW())
    WHERE id = p_claim_id
    RETURNING * INTO v_updated_claim;

    UPDATE public.items
    SET status = 'CLAIMED',
        pre_claim_status = CASE
          WHEN status <> 'CLAIMED' THEN status
          ELSE COALESCE(NULLIF(pre_claim_status, ''), 'IN_STOCK')
        END,
        active_claim_id = p_claim_id
    WHERE id = v_item.id
    RETURNING * INTO v_updated_item;

    INSERT INTO public.handovers (
      item_id,
      claim_id,
      custodian_id,
      recipient_id,
      handover_code,
      handover_code_hash,
      hash_version,
      status,
      id_verified,
      failed_attempts,
      is_locked,
      expires_at
    )
    VALUES (
      v_item.id,
      p_claim_id,
      p_admin_id,
      v_claim.claimant_id,
      NULL,
      p_handover_code_hash,
      COALESCE(p_hash_version, 1),
      'ACTIVE',
      FALSE,
      0,
      FALSE,
      COALESCE(p_expires_at, NOW() + INTERVAL '48 hours')
    )
    RETURNING * INTO v_handover;

    INSERT INTO public.audit_logs (action_type, user_id, item_id, claim_id, previous_state, new_state)
    VALUES
      (
        'CLAIM_APPROVED',
        p_admin_id,
        v_item.id,
        p_claim_id,
        jsonb_build_object('claim_status', v_claim.status, 'item_status', v_item.status),
        jsonb_build_object(
          'claim_status', 'APPROVED',
          'item_status', 'CLAIMED',
          'active_claim_id', p_claim_id,
          'resolution_action', 'REISSUE_OTP',
          'admin_remarks', v_updated_claim.admin_remarks
        )
      ),
      (
        'OTP_GENERATED',
        p_admin_id,
        v_item.id,
        p_claim_id,
        NULL,
        jsonb_build_object(
          'handover_id', v_handover.id,
          'recipient_id', v_claim.claimant_id,
          'hash_version', v_handover.hash_version,
          'expires_at', v_handover.expires_at,
          'reissued', TRUE
        )
      );

    RETURN jsonb_build_object(
      'action', 'REISSUE_OTP',
      'claim', to_jsonb(v_updated_claim),
      'item', to_jsonb(v_updated_item),
      'handover', to_jsonb(v_handover)
    );
  END IF;

  -- REJECT_AND_RELEASE
  IF BTRIM(COALESCE(p_remarks, '')) = '' THEN
    RAISE EXCEPTION 'p_remarks is required for REJECT_AND_RELEASE.';
  END IF;

  UPDATE public.handovers
  SET status = 'SUPERSEDED'
  WHERE claim_id = p_claim_id
    AND status = 'ACTIVE';

  UPDATE public.claims
  SET status = 'REJECTED',
      admin_remarks = BTRIM(p_remarks),
      updated_at = TIMEZONE('utc'::text, NOW())
  WHERE id = p_claim_id
  RETURNING * INTO v_updated_claim;

  -- Restore pre_claim_status ONLY if item is still CLAIMED by this exact claim
  IF v_item.status = 'CLAIMED' AND v_item.active_claim_id = p_claim_id THEN
    v_release_status := COALESCE(NULLIF(v_item.pre_claim_status, ''), 'IN_STOCK');
    IF v_release_status IN ('CLAIMED', 'RETURNED', 'DISPOSED', 'TRANSFERRED') THEN
      v_release_status := 'IN_STOCK';
    END IF;

    UPDATE public.items
    SET status = v_release_status,
        active_claim_id = NULL,
        pre_claim_status = NULL
    WHERE id = v_item.id
    RETURNING * INTO v_updated_item;

    INSERT INTO public.audit_logs (action_type, user_id, item_id, claim_id, previous_state, new_state)
    VALUES (
      'INVENTORY_STATUS_UPDATED',
      p_admin_id,
      v_item.id,
      p_claim_id,
      jsonb_build_object('status', v_item.status, 'active_claim_id', v_item.active_claim_id),
      jsonb_build_object('status', v_release_status, 'active_claim_id', NULL, 'reason', 'Released from ADMIN_REVIEW claim rejection')
    );
  ELSE
    v_updated_item := v_item;
  END IF;

  INSERT INTO public.audit_logs (action_type, user_id, item_id, claim_id, previous_state, new_state)
  VALUES (
    'CLAIM_REJECTED',
    p_admin_id,
    v_item.id,
    p_claim_id,
    jsonb_build_object('claim_status', v_claim.status),
    jsonb_build_object(
      'claim_status', 'REJECTED',
      'resolution_action', 'REJECT_AND_RELEASE',
      'admin_remarks', v_updated_claim.admin_remarks
    )
  );

  RETURN jsonb_build_object(
    'action', 'REJECT_AND_RELEASE',
    'claim', to_jsonb(v_updated_claim),
    'item', to_jsonb(v_updated_item)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_admin_review_claim(UUID, UUID, TEXT, TEXT, TEXT, TIMESTAMP WITH TIME ZONE, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_admin_review_claim(UUID, UUID, TEXT, TEXT, TEXT, TIMESTAMP WITH TIME ZONE, INTEGER) TO service_role;

-- ============================================================================
-- 6. ATOMIC RPC: issue_handover_otp_atomically
-- IMPORTANT: Node backend MUST authenticate the caller before passing p_generated_by.
-- ============================================================================

DROP FUNCTION IF EXISTS public.issue_handover_otp_atomically(UUID, UUID, TEXT, TIMESTAMP WITH TIME ZONE);

CREATE OR REPLACE FUNCTION public.issue_handover_otp_atomically(
  p_claim_id UUID,
  p_generated_by UUID,
  p_handover_code_hash TEXT,
  p_expires_at TIMESTAMP WITH TIME ZONE,
  p_hash_version INTEGER DEFAULT 1
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_role TEXT;
  v_claim public.claims%ROWTYPE;
  v_handover public.handovers%ROWTYPE;
BEGIN
  IF p_handover_code_hash IS NULL OR BTRIM(p_handover_code_hash) = '' THEN
    RAISE EXCEPTION 'p_handover_code_hash is required.';
  END IF;

  IF p_generated_by IS NOT NULL THEN
    SELECT role INTO v_actor_role FROM public.profiles WHERE id = p_generated_by;
    IF v_actor_role IS NULL OR v_actor_role NOT IN ('ADMIN', 'CUSTODIAN') THEN
      RAISE EXCEPTION 'Unauthorized: only ADMIN or CUSTODIAN can generate handover OTPs.';
    END IF;
  END IF;

  SELECT * INTO v_claim
  FROM public.claims
  WHERE id = p_claim_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Claim % not found.', p_claim_id;
  END IF;

  IF v_claim.status <> 'APPROVED' THEN
    RAISE EXCEPTION 'Handover OTP can only be issued for APPROVED claims (current: %).', v_claim.status;
  END IF;

  UPDATE public.handovers
  SET status = 'SUPERSEDED'
  WHERE claim_id = p_claim_id
    AND status = 'ACTIVE';

  INSERT INTO public.handovers (
    item_id,
    claim_id,
    custodian_id,
    recipient_id,
    handover_code,
    handover_code_hash,
    hash_version,
    status,
    id_verified,
    failed_attempts,
    is_locked,
    expires_at
  )
  VALUES (
    v_claim.item_id,
    p_claim_id,
    p_generated_by,
    v_claim.claimant_id,
    NULL,
    p_handover_code_hash,
    COALESCE(p_hash_version, 1),
    'ACTIVE',
    FALSE,
    0,
    FALSE,
    COALESCE(p_expires_at, NOW() + INTERVAL '48 hours')
  )
  RETURNING * INTO v_handover;

  INSERT INTO public.audit_logs (action_type, user_id, item_id, claim_id, previous_state, new_state)
  VALUES (
    'OTP_GENERATED',
    COALESCE(p_generated_by, v_claim.claimant_id),
    v_claim.item_id,
    p_claim_id,
    NULL,
    jsonb_build_object(
      'handover_id', v_handover.id,
      'recipient_id', v_claim.claimant_id,
      'hash_version', v_handover.hash_version,
      'expires_at', v_handover.expires_at
    )
  );

  RETURN jsonb_build_object('handover', to_jsonb(v_handover));
END;
$$;

REVOKE ALL ON FUNCTION public.issue_handover_otp_atomically(UUID, UUID, TEXT, TIMESTAMP WITH TIME ZONE, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_handover_otp_atomically(UUID, UUID, TEXT, TIMESTAMP WITH TIME ZONE, INTEGER) TO service_role;

-- ============================================================================
-- 7. ATOMIC RPC: verify_handover_otp_atomically
-- Enforces p_custodian_id is item's assigned custodian (if set) or an ADMIN.
-- Prioritizes ACTIVE handover over older LOCKED rows.
-- IMPORTANT: Node backend MUST authenticate the caller before passing p_custodian_id.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.verify_handover_otp_atomically(
  p_claim_id UUID,
  p_custodian_id UUID,
  p_otp_hash TEXT,
  p_id_verified BOOLEAN DEFAULT TRUE,
  p_remarks TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_custodian_role TEXT;
  v_claim public.claims%ROWTYPE;
  v_item public.items%ROWTYPE;
  v_handover public.handovers%ROWTYPE;
  v_updated_handover public.handovers%ROWTYPE;
  v_updated_claim public.claims%ROWTYPE;
  v_updated_item public.items%ROWTYPE;
  v_next_attempts INT;
  v_max_attempts CONSTANT INT := 3;
BEGIN
  SELECT role INTO v_custodian_role
  FROM public.profiles
  WHERE id = p_custodian_id;

  IF v_custodian_role IS NULL OR v_custodian_role NOT IN ('CUSTODIAN', 'ADMIN') THEN
    RAISE EXCEPTION 'Unauthorized: custodian % must hold CUSTODIAN or ADMIN role.', p_custodian_id;
  END IF;

  -- Lock order: claims -> items -> handovers
  SELECT * INTO v_claim
  FROM public.claims
  WHERE id = p_claim_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'NOT_FOUND', 'attempts_remaining', 0, 'reason', 'Claim not found.');
  END IF;

  SELECT * INTO v_item
  FROM public.items
  WHERE id = v_claim.item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'NOT_FOUND', 'attempts_remaining', 0, 'reason', 'Item not found.');
  END IF;

  -- Verify p_custodian_id is either ADMIN or the item's custodian (when assigned)
  IF v_custodian_role <> 'ADMIN' AND v_item.custodian_id IS NOT NULL AND v_item.custodian_id <> p_custodian_id THEN
    RAISE EXCEPTION 'Unauthorized: custodian % is not assigned to item %.', p_custodian_id, v_item.id;
  END IF;

  IF v_claim.status = 'ADMIN_REVIEW' THEN
    RETURN jsonb_build_object('status', 'LOCKED', 'attempts_remaining', 0, 'claim_status', v_claim.status);
  END IF;

  IF v_claim.status <> 'APPROVED' THEN
    RETURN jsonb_build_object(
      'status', 'INVALID',
      'attempts_remaining', 0,
      'reason', format('Claim is in %s status, expected APPROVED.', v_claim.status)
    );
  END IF;

  -- Always select ACTIVE handover before older LOCKED rows (fixes same-millisecond reissues)
  SELECT * INTO v_handover
  FROM public.handovers
  WHERE claim_id = p_claim_id
    AND status IN ('ACTIVE', 'LOCKED')
  ORDER BY (status = 'ACTIVE') DESC, timestamp DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'INVALID', 'attempts_remaining', 0, 'reason', 'No active handover OTP found.');
  END IF;

  IF v_handover.status = 'LOCKED' OR v_handover.is_locked = TRUE OR v_handover.failed_attempts >= v_max_attempts THEN
    RETURN jsonb_build_object(
      'status', 'LOCKED',
      'attempts_remaining', 0,
      'failed_attempts', v_handover.failed_attempts,
      'handover_id', v_handover.id,
      'claim_status', v_claim.status
    );
  END IF;

  IF v_handover.expires_at IS NOT NULL AND v_handover.expires_at < NOW() THEN
    UPDATE public.handovers
    SET status = 'EXPIRED'
    WHERE id = v_handover.id;

    INSERT INTO public.audit_logs (action_type, user_id, item_id, claim_id, previous_state, new_state)
    VALUES (
      'OTP_VERIFICATION_FAILED',
      p_custodian_id,
      v_claim.item_id,
      p_claim_id,
      jsonb_build_object('handover_status', v_handover.status, 'failed_attempts', v_handover.failed_attempts),
      jsonb_build_object('handover_status', 'EXPIRED', 'reason', 'OTP expired', 'handover_id', v_handover.id)
    );

    RETURN jsonb_build_object(
      'status', 'EXPIRED',
      'attempts_remaining', GREATEST(0, v_max_attempts - v_handover.failed_attempts),
      'handover_id', v_handover.id
    );
  END IF;

  IF NOT public.constant_time_hash_equals(v_handover.handover_code_hash, p_otp_hash) THEN
    v_next_attempts := v_handover.failed_attempts + 1;

    IF v_next_attempts >= v_max_attempts THEN
      UPDATE public.handovers
      SET failed_attempts = v_next_attempts,
          is_locked = TRUE,
          status = 'LOCKED',
          locked_at = TIMEZONE('utc'::text, NOW())
      WHERE id = v_handover.id;

      UPDATE public.claims
      SET status = 'ADMIN_REVIEW',
          admin_remarks = 'Security Alert: Handover OTP locked after 3 failed verification attempts. Escalated to ADMIN_REVIEW.',
          updated_at = TIMEZONE('utc'::text, NOW())
      WHERE id = p_claim_id;

      INSERT INTO public.audit_logs (action_type, user_id, item_id, claim_id, previous_state, new_state)
      VALUES (
        'OTP_LOCKED_ADMIN_REVIEW',
        p_custodian_id,
        v_claim.item_id,
        p_claim_id,
        jsonb_build_object(
          'claim_status', v_claim.status,
          'failed_attempts', v_handover.failed_attempts,
          'is_locked', FALSE
        ),
        jsonb_build_object(
          'claim_status', 'ADMIN_REVIEW',
          'handover_id', v_handover.id,
          'failed_attempts', v_next_attempts,
          'is_locked', TRUE,
          'reason', 'Max OTP attempts (3) exceeded'
        )
      );

      RETURN jsonb_build_object(
        'status', 'LOCKED',
        'attempts_remaining', 0,
        'failed_attempts', v_next_attempts,
        'claim_status', 'ADMIN_REVIEW',
        'handover_id', v_handover.id
      );
    END IF;

    UPDATE public.handovers
    SET failed_attempts = v_next_attempts
    WHERE id = v_handover.id;

    INSERT INTO public.audit_logs (action_type, user_id, item_id, claim_id, previous_state, new_state)
    VALUES (
      'OTP_VERIFICATION_FAILED',
      p_custodian_id,
      v_claim.item_id,
      p_claim_id,
      jsonb_build_object('failed_attempts', v_handover.failed_attempts),
      jsonb_build_object(
        'reason', 'OTP mismatch',
        'handover_id', v_handover.id,
        'failed_attempts', v_next_attempts,
        'attempts_remaining', v_max_attempts - v_next_attempts
      )
    );

    RETURN jsonb_build_object(
      'status', 'INVALID',
      'attempts_remaining', v_max_attempts - v_next_attempts,
      'failed_attempts', v_next_attempts,
      'handover_id', v_handover.id
    );
  END IF;

  IF NOT COALESCE(p_id_verified, FALSE) THEN
    RETURN jsonb_build_object(
      'status', 'ID_VERIFICATION_REQUIRED',
      'attempts_remaining', v_max_attempts - v_handover.failed_attempts,
      'handover_id', v_handover.id
    );
  END IF;

  UPDATE public.handovers
  SET status = 'VERIFIED',
      id_verified = TRUE,
      custodian_id = p_custodian_id,
      verified_at = TIMEZONE('utc'::text, NOW()),
      timestamp = TIMEZONE('utc'::text, NOW())
  WHERE id = v_handover.id
  RETURNING * INTO v_updated_handover;

  UPDATE public.claims
  SET status = 'COMPLETED',
      updated_at = TIMEZONE('utc'::text, NOW())
  WHERE id = p_claim_id
  RETURNING * INTO v_updated_claim;

  UPDATE public.items
  SET status = 'RETURNED',
      active_claim_id = NULL,
      pre_claim_status = NULL
  WHERE id = v_claim.item_id
  RETURNING * INTO v_updated_item;

  INSERT INTO public.audit_logs (action_type, user_id, item_id, claim_id, previous_state, new_state)
  VALUES
    (
      'OTP_VERIFIED',
      p_custodian_id,
      v_claim.item_id,
      p_claim_id,
      jsonb_build_object('id_verified', FALSE, 'failed_attempts', v_handover.failed_attempts),
      jsonb_build_object('handover_id', v_handover.id, 'otp_verified', TRUE)
    ),
    (
      'ITEM_HANDED_OVER',
      p_custodian_id,
      v_claim.item_id,
      p_claim_id,
      jsonb_build_object('claim_status', v_claim.status, 'item_status', v_item.status, 'id_verified', FALSE),
      jsonb_build_object(
        'claim_status', 'COMPLETED',
        'item_status', 'RETURNED',
        'handover_id', v_updated_handover.id,
        'recipient_id', v_claim.claimant_id,
        'id_verified', TRUE,
        'handed_over_at', v_updated_handover.verified_at,
        'remarks', p_remarks
      )
    );

  RETURN jsonb_build_object(
    'status', 'VERIFIED',
    'attempts_remaining', v_max_attempts - v_handover.failed_attempts,
    'handover', to_jsonb(v_updated_handover),
    'claim', to_jsonb(v_updated_claim),
    'item', to_jsonb(v_updated_item)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.verify_handover_otp_atomically(UUID, UUID, TEXT, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_handover_otp_atomically(UUID, UUID, TEXT, BOOLEAN, TEXT) TO service_role;

-- ============================================================================
-- 8. ATOMIC RPC: update_inventory_status_atomically
-- IMPORTANT: Node backend MUST authenticate the caller before passing p_actor_id.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.update_inventory_status_atomically(
  p_item_id UUID,
  p_new_status TEXT,
  p_actor_id UUID,
  p_remarks TEXT DEFAULT '',
  p_transfer_destination TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_role TEXT;
  v_item public.items%ROWTYPE;
  v_updated_item public.items%ROWTYPE;
  v_allowed BOOLEAN := FALSE;
  v_claim RECORD;
  v_rejected_ids UUID[] := ARRAY[]::UUID[];
  v_system_note TEXT;
BEGIN
  SELECT role INTO v_actor_role FROM public.profiles WHERE id = p_actor_id;
  IF v_actor_role IS NULL OR v_actor_role NOT IN ('CUSTODIAN', 'ADMIN') THEN
    RAISE EXCEPTION 'Unauthorized: actor % must hold CUSTODIAN or ADMIN role.', p_actor_id;
  END IF;

  IF p_new_status NOT IN ('REPORTED', 'IN_STOCK', 'IN_CUSTODY', 'CLAIMED', 'RETURNED', 'TRANSFERRED', 'DISPOSED') THEN
    RAISE EXCEPTION 'Invalid inventory status %.', p_new_status;
  END IF;

  SELECT * INTO v_item
  FROM public.items
  WHERE id = p_item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item % not found.', p_item_id;
  END IF;

  IF v_item.status = p_new_status THEN
    RAISE EXCEPTION 'Item % is already in % status.', p_item_id, p_new_status;
  END IF;

  v_allowed := CASE v_item.status
    WHEN 'REPORTED' THEN p_new_status IN ('IN_STOCK', 'IN_CUSTODY', 'TRANSFERRED', 'DISPOSED')
    WHEN 'IN_STOCK' THEN p_new_status IN ('CLAIMED', 'RETURNED', 'TRANSFERRED', 'DISPOSED')
    WHEN 'IN_CUSTODY' THEN p_new_status IN ('IN_STOCK', 'CLAIMED', 'RETURNED', 'TRANSFERRED', 'DISPOSED')
    WHEN 'CLAIMED' THEN p_new_status IN ('IN_STOCK', 'RETURNED', 'TRANSFERRED', 'DISPOSED')
    ELSE FALSE
  END;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Invalid status transition from % to %.', v_item.status, p_new_status;
  END IF;

  IF p_new_status = 'TRANSFERRED'
     AND BTRIM(COALESCE(p_transfer_destination, '')) = ''
     AND BTRIM(COALESCE(p_remarks, '')) = '' THEN
    RAISE EXCEPTION 'transferDestination or remarks are required when transferring an item.';
  END IF;

  UPDATE public.items
  SET status = p_new_status,
      active_claim_id = CASE
        WHEN p_new_status IN ('IN_STOCK', 'RETURNED', 'TRANSFERRED', 'DISPOSED') THEN NULL
        ELSE active_claim_id
      END,
      pre_claim_status = CASE
        WHEN p_new_status IN ('IN_STOCK', 'RETURNED', 'TRANSFERRED', 'DISPOSED') THEN NULL
        ELSE pre_claim_status
      END
  WHERE id = p_item_id
  RETURNING * INTO v_updated_item;

  IF p_new_status IN ('DISPOSED', 'TRANSFERRED') THEN
    v_system_note := format(
      'System: Claim automatically rejected because item was marked %s.%s',
      p_new_status,
      CASE
        WHEN BTRIM(COALESCE(p_transfer_destination, '')) <> '' OR BTRIM(COALESCE(p_remarks, '')) <> ''
          THEN format(' Note: %s', CONCAT_WS(' - ', NULLIF(BTRIM(p_transfer_destination), ''), NULLIF(BTRIM(p_remarks), '')))
        ELSE ''
      END
    );

    FOR v_claim IN
      SELECT id, status, admin_remarks
      FROM public.claims
      WHERE item_id = p_item_id
        AND status IN ('PENDING', 'ADMIN_REVIEW')
      FOR UPDATE
    LOOP
      UPDATE public.claims
      SET status = 'REJECTED',
          admin_remarks = v_system_note,
          updated_at = TIMEZONE('utc'::text, NOW())
      WHERE id = v_claim.id;

      UPDATE public.handovers
      SET status = 'SUPERSEDED'
      WHERE claim_id = v_claim.id
        AND status = 'ACTIVE';

      v_rejected_ids := array_append(v_rejected_ids, v_claim.id);

      INSERT INTO public.audit_logs (action_type, user_id, item_id, claim_id, previous_state, new_state)
      VALUES (
        'CLAIM_REJECTED',
        p_actor_id,
        p_item_id,
        v_claim.id,
        jsonb_build_object('status', v_claim.status, 'admin_remarks', v_claim.admin_remarks),
        jsonb_build_object(
          'status', 'REJECTED',
          'admin_remarks', v_system_note,
          'triggered_by_item_status', p_new_status
        )
      );
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (action_type, user_id, item_id, previous_state, new_state)
  VALUES (
    'INVENTORY_STATUS_UPDATED',
    p_actor_id,
    p_item_id,
    jsonb_build_object('status', v_item.status, 'active_claim_id', v_item.active_claim_id),
    jsonb_build_object(
      'status', v_updated_item.status,
      'active_claim_id', v_updated_item.active_claim_id,
      'transfer_destination', p_transfer_destination,
      'auto_rejected_claim_ids', to_jsonb(v_rejected_ids),
      'remarks', p_remarks
    )
  );

  RETURN jsonb_build_object(
    'item', to_jsonb(v_updated_item),
    'auto_rejected_claims_count', COALESCE(array_length(v_rejected_ids, 1), 0),
    'auto_rejected_claim_ids', to_jsonb(v_rejected_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_inventory_status_atomically(UUID, TEXT, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_inventory_status_atomically(UUID, TEXT, UUID, TEXT, TEXT) TO service_role;

-- ============================================================================
-- 9. HANDOVER EXPIRY FUNCTION & OPTIONAL pg_cron SCHEDULE
-- Guards pre_claim_status restore with: v_item.status = 'CLAIMED' AND v_item.active_claim_id = v_claim.id
-- ============================================================================

CREATE OR REPLACE FUNCTION public.expire_stale_handovers(p_system_actor_id UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_handover RECORD;
  v_claim public.claims%ROWTYPE;
  v_item public.items%ROWTYPE;
  v_restore_status TEXT;
  v_expired_handover_ids UUID[] := ARRAY[]::UUID[];
  v_reverted_claim_ids UUID[] := ARRAY[]::UUID[];
  v_restored_item_ids UUID[] := ARRAY[]::UUID[];
BEGIN
  FOR v_handover IN
    SELECT *
    FROM public.handovers
    WHERE status = 'ACTIVE'
      AND id_verified = FALSE
      AND expires_at IS NOT NULL
      AND expires_at < NOW()
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.handovers
    SET status = 'EXPIRED'
    WHERE id = v_handover.id;

    v_expired_handover_ids := array_append(v_expired_handover_ids, v_handover.id);

    SELECT * INTO v_claim
    FROM public.claims
    WHERE id = v_handover.claim_id
    FOR UPDATE;

    IF FOUND AND v_claim.status = 'APPROVED' THEN
      UPDATE public.claims
      SET status = 'PENDING',
          admin_remarks = 'System: Handover OTP expired before collection; claim returned to PENDING.',
          updated_at = TIMEZONE('utc'::text, NOW())
      WHERE id = v_claim.id;

      v_reverted_claim_ids := array_append(v_reverted_claim_ids, v_claim.id);

      SELECT * INTO v_item
      FROM public.items
      WHERE id = v_claim.item_id
      FOR UPDATE;

      -- Guard: NEVER overwrite items moved to DISPOSED/TRANSFERRED/RETURNED or held by another claim
      IF FOUND AND v_item.status = 'CLAIMED' AND v_item.active_claim_id = v_claim.id THEN
        v_restore_status := COALESCE(NULLIF(v_item.pre_claim_status, ''), 'IN_STOCK');
        IF v_restore_status IN ('CLAIMED', 'RETURNED', 'DISPOSED', 'TRANSFERRED') THEN
          v_restore_status := 'IN_STOCK';
        END IF;

        UPDATE public.items
        SET status = v_restore_status,
            active_claim_id = NULL,
            pre_claim_status = NULL
        WHERE id = v_item.id;

        v_restored_item_ids := array_append(v_restored_item_ids, v_item.id);

        INSERT INTO public.audit_logs (
          action_type, user_id, item_id, claim_id, previous_state, new_state, actor_type, actor_label
        )
        VALUES (
          'INVENTORY_STATUS_UPDATED',
          p_system_actor_id,
          v_item.id,
          v_claim.id,
          jsonb_build_object('status', v_item.status, 'active_claim_id', v_item.active_claim_id),
          jsonb_build_object('status', v_restore_status, 'active_claim_id', NULL, 'reason', 'Handover OTP expired'),
          'SYSTEM',
          'SYSTEM_EXPIRY_JOB'
        );
      END IF;

      INSERT INTO public.audit_logs (
        action_type, user_id, item_id, claim_id, previous_state, new_state, actor_type, actor_label
      )
      VALUES (
        'CLAIM_STATUS_UPDATED',
        p_system_actor_id,
        v_handover.item_id,
        v_claim.id,
        jsonb_build_object('claim_status', v_claim.status, 'handover_status', 'ACTIVE'),
        jsonb_build_object(
          'claim_status', 'PENDING',
          'handover_status', 'EXPIRED',
          'handover_id', v_handover.id,
          'reason', 'Handover OTP expired'
        ),
        'SYSTEM',
        'SYSTEM_EXPIRY_JOB'
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'expired_count', COALESCE(array_length(v_expired_handover_ids, 1), 0),
    'handover_ids', to_jsonb(v_expired_handover_ids),
    'claim_ids', to_jsonb(v_reverted_claim_ids),
    'item_ids', to_jsonb(v_restored_item_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.expire_stale_handovers(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_stale_handovers(UUID) TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('expire-stale-handovers-job')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'expire-stale-handovers-job');

    PERFORM cron.schedule(
      'expire-stale-handovers-job',
      '*/15 * * * *',
      'SELECT public.expire_stale_handovers(NULL);'
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron unavailable or lacks permission; use src/jobs/expireHandovers.js instead.';
END $$;

-- ============================================================================
-- 10. ROW LEVEL SECURITY (RLS) & COLUMN PRIVILEGE HARDENING
-- Explicit schema/table/column GRANTs ensure tables created as `postgres`
-- remain accessible to `service_role` and RLS-scoped `authenticated`/`anon`.
-- ============================================================================

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.profiles, public.items, public.claims, public.handovers, public.audit_logs TO service_role;

-- PROFILES: Prevent role self-escalation via column-level UPDATE grant + WITH CHECK
REVOKE ALL ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.profiles TO anon, authenticated;
GRANT UPDATE (full_name, email) ON TABLE public.profiles TO authenticated;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (
    auth.uid() = id
    AND role = (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid())
  );

-- 10a. ITEMS: Explicit column-level GRANT after REVOKE ALL prevents private_details/active_claim_id leakage
ALTER TABLE public.items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Items are viewable by everyone" ON public.items;
DROP POLICY IF EXISTS "Users can insert items" ON public.items;
DROP POLICY IF EXISTS "Admins and Custodians can update items" ON public.items;

CREATE POLICY "Items are viewable by everyone"
  ON public.items FOR SELECT
  USING (true);

CREATE POLICY "Users can insert items"
  ON public.items FOR INSERT
  WITH CHECK (
    auth.uid() = reporter_id
    AND status = 'REPORTED'
    AND active_claim_id IS NULL
  );

CREATE POLICY "Admins and Custodians can update items"
  ON public.items FOR UPDATE
  USING (
    EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('ADMIN', 'CUSTODIAN'))
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('ADMIN', 'CUSTODIAN'))
  );

REVOKE ALL ON TABLE public.items FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, type, category, title, description, color, brand, date_reported,
  location, image_url, reporter_id, status, tag_number, shelf_location,
  custodian_id, created_at
) ON TABLE public.items TO anon, authenticated;
GRANT INSERT (
  type, category, title, description, color, brand, date_reported,
  location, image_url, reporter_id, status, private_details
) ON TABLE public.items TO authenticated;
GRANT UPDATE (
  type, category, title, description, color, brand, date_reported,
  location, image_url, status, private_details, tag_number, shelf_location, custodian_id
) ON TABLE public.items TO authenticated;

-- 10b. CLAIMS: Claimants can only insert PENDING claims without admin_remarks; staff update only
ALTER TABLE public.claims ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Claimants can view own claims" ON public.claims;
DROP POLICY IF EXISTS "Admins can view all claims" ON public.claims;
DROP POLICY IF EXISTS "Staff can view all claims" ON public.claims;
DROP POLICY IF EXISTS "Users can insert claims" ON public.claims;
DROP POLICY IF EXISTS "Staff can update claims" ON public.claims;

CREATE POLICY "Claimants can view own claims"
  ON public.claims FOR SELECT
  USING (auth.uid() = claimant_id);

CREATE POLICY "Staff can view all claims"
  ON public.claims FOR SELECT
  USING (
    EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('ADMIN', 'CUSTODIAN'))
  );

CREATE POLICY "Users can insert claims"
  ON public.claims FOR INSERT
  WITH CHECK (
    auth.uid() = claimant_id
    AND status = 'PENDING'
    AND admin_remarks IS NULL
  );

CREATE POLICY "Staff can update claims"
  ON public.claims FOR UPDATE
  USING (
    EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('ADMIN', 'CUSTODIAN'))
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('ADMIN', 'CUSTODIAN'))
  );

REVOKE ALL ON TABLE public.claims FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.claims TO authenticated;
GRANT INSERT (item_id, claimant_id, answers) ON TABLE public.claims TO authenticated;
GRANT UPDATE (status, admin_remarks, updated_at) ON TABLE public.claims TO authenticated;

-- 10c. HANDOVERS: Claimants see only own non-secret columns; never hash, hash_version, or attempt counters
ALTER TABLE public.handovers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Recipients can view own handovers" ON public.handovers;
DROP POLICY IF EXISTS "Staff can view handovers" ON public.handovers;

CREATE POLICY "Recipients can view own handovers"
  ON public.handovers FOR SELECT
  USING (auth.uid() = recipient_id);

CREATE POLICY "Staff can view handovers"
  ON public.handovers FOR SELECT
  USING (
    EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('ADMIN', 'CUSTODIAN'))
  );

REVOKE ALL ON TABLE public.handovers FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, item_id, claim_id, custodian_id, recipient_id, status, id_verified, expires_at, verified_at, timestamp
) ON TABLE public.handovers TO authenticated;

-- 10d. AUDIT LOGS: Readable by ADMIN only
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view audit logs" ON public.audit_logs;

CREATE POLICY "Admins can view audit logs"
  ON public.audit_logs FOR SELECT
  USING (
    EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'ADMIN')
  );

REVOKE ALL ON TABLE public.audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.audit_logs TO authenticated;
