# Handoff Guide for Member 2 (Items & Matching Integration)

## 1. Migration & Schema Run Order
Apply SQL files in this exact order on your Supabase project:
1. `supabase/schema.sql` (base tables & initial RLS)
2. `supabase/migrations/20261128234500_member3_hardening.sql` (idempotent; safe to re-run)

## 2. Schema Changes Added by Member 3 Migration
- **`items`**: Added `custodian_id UUID`, `pre_claim_status TEXT`, `active_claim_id UUID`; expanded `status` check to `('REPORTED', 'IN_STOCK', 'IN_CUSTODY', 'CLAIMED', 'RETURNED', 'TRANSFERRED', 'DISPOSED')`.
- **`claims`**: Added `updated_at`; expanded `status` check to `('PENDING', 'APPROVED', 'REJECTED', 'COMPLETED', 'ADMIN_REVIEW', 'EXPIRED')`; added partial unique index `idx_claims_unique_active_claimant_item` on `(claimant_id, item_id)` for `status IN ('PENDING', 'APPROVED', 'ADMIN_REVIEW')`.
- **`handovers`**: Added `handover_code_hash TEXT`, `hash_version INTEGER`, `status` (`ACTIVE`, `SUPERSEDED`, `VERIFIED`, `LOCKED`, `EXPIRED`), `failed_attempts`, `is_locked`, `locked_at`, `expires_at`, `verified_at`; made legacy `handover_code` nullable; added partial unique index `idx_handovers_one_active_per_claim`.
- **`audit_logs`**: Added `action_type`, `claim_id`, `previous_state JSONB`, `new_state JSONB`, `actor_type` (`USER` | `SYSTEM`), `actor_label`, `created_at`; changed FKs to `ON DELETE RESTRICT` (soft-delete required); added statement-level immutability triggers blocking `UPDATE`, `DELETE`, `TRUNCATE`.
- **Atomic RPCs (`service_role` only)**: `approve_claim_atomically`, `resolve_admin_review_claim`, `issue_handover_otp_atomically`, `verify_handover_otp_atomically`, `update_inventory_status_atomically`, `expire_stale_handovers`.

## 3. Critical Security Hole Fixed from `supabase/schema.sql`
- **`profiles.role` self-escalation**: `supabase/schema.sql` had `"Users can update own profile" ON profiles FOR UPDATE USING (auth.uid() = id)` with no column restriction or `WITH CHECK`, which allowed any signed-in `MEMBER` to run `UPDATE profiles SET role = 'ADMIN' WHERE id = auth.uid()`. The hardening migration fixes this by granting `UPDATE (full_name, email)` only and enforcing `role` immutability in `WITH CHECK`.

## 4. Required Changes in Member 1/2 Files
- **`src/services/itemService.jsx`**:
  - Replace `.select('*')` in `itemService.getAll` and `itemService.getById` with explicit non-sensitive columns (`id, type, category, title, description, color, brand, date_reported, location, image_url, reporter_id, status, tag_number, shelf_location, custodian_id, created_at`), because `SELECT` on `items.private_details` and `items.active_claim_id` is revoked from `anon` and `authenticated`.
  - In `itemService.create`, replace `.select().single()` with explicit safe columns in `.select('id, type, ...')` (`status: 'REPORTED'` is allowed by the migration's `GRANT INSERT` + `WITH CHECK`).
  - Route `updateStatus`, `claimService`, `handoverService`, and `auditService` calls through Member 3's Express API (`/api/...`) instead of direct client writes to `audit_logs` or `handovers` (blocked by RLS/grants).
- **`src/contexts/AuthContext.jsx`**: `role: getRole()` calls an `async` function without `await`, leaving `role` as a `Promise` instead of a string. Resolve it into React state inside `useEffect`.
- **UI component imports (`src/components/common/*.jsx`)**:
  - `Button.jsx`, `Card.jsx`, `Input.jsx`, `Modal.jsx`, and `StatusBadge.jsx` import `../utils` instead of `../../utils`.
  - `Notification.jsx` imports `@sonner/react` instead of `sonner`.
  - `NavBar.jsx` and `Sidebar.jsx` have unused vars (`X`, `cn`, `location`, `React`) flagged by `npm run lint:strict`.

## 5. Audit Action Strings Used (`AUDIT_ACTIONS`)
- `CLAIM_SUBMITTED`
- `CLAIM_APPROVED`
- `CLAIM_REJECTED`
- `CLAIM_COMPLETED`
- `CLAIM_FLAGGED_ADMIN_REVIEW`
- `CLAIM_STATUS_UPDATED`
- `OTP_GENERATED`
- `OTP_VERIFIED`
- `OTP_VERIFICATION_FAILED`
- `OTP_LOCKED_ADMIN_REVIEW`
- `OTP_EXPIRED`
- `ITEM_HANDED_OVER`
- `INVENTORY_CUSTODY_UPDATED`
- `INVENTORY_STATUS_UPDATED`
- `INVENTORY_AUDITED`
