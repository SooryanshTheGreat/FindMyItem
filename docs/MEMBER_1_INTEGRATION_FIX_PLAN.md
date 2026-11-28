# FindMyItem — Member 1 Integration Fix Plan

> **Scope:** Comprehensive plan to resolve database-application contract mismatches identified in the Final Integration Review.
> **Status:** Static planning document. **No files modified.**

---

## 1. Executive Summary

The database contract (`supabase/schema.sql`) and the application service layer (`src/services/`) have diverged significantly. The application code currently targets a legacy schema that lacks column protections, uses incorrect naming conventions, and violates the new hardened security model (audit logging, role-based access, and cryptographic handover verification). This plan outlines the necessary service-layer refactoring to align the application with the hardened database contract.

---

## 2. Mismatch Inventory

| Area | Current Application Code | Required Database Contract |
|---|---|---|
| **Items** | `reporter_id` | `created_by` |
| **Items** | `status: 'REPORTED'` (uppercase) | `status: 'reported'` (lowercase enum) |
| **Items** | `private_details` | `hidden_details` |
| **Claims** | `status: 'PENDING'` (uppercase) | `claim_status: 'pending'` (lowercase enum) |
| **Claims** | `admin_remarks` | `verification_notes` |
| **Handovers** | `handover_code` (plaintext) | `handover_code_hash` (SHA-256) |
| **Handovers** | `id_verified` (nonexistent) | `handover_status` (enum) |
| **Audit Logs** | Direct `INSERT` (broken) | `record_audit()` RPC (staff-only) |
| **Audit Logs** | `'status_change'`, `'claim_updated'` | `'item_status_changed'`, `'claim_decided'` |
| **General** | `timestamp` (nonexistent) | `created_at` / `updated_at` |
| **Joins** | `profiles!reporter_id` | `profiles!created_by` |

---

## 3. Service Correction Matrix

| Service method | Current implementation | Required contract | Proposed correction |
|---|---|---|---|
| `itemService.create` | `reporter_id`, `'REPORTED'` | `created_by`, `'reported'` | Update fields; use `reporter_id` as `created_by`. |
| `itemService.updateStatus` | `status`, direct INSERT | `status`, `record_audit()` | RPC call; map status to lowercase. |
| `claimService.submitClaim` | `status`, direct INSERT | `claim_status`, `record_audit()` | RPC call; map status to lowercase. |
| `handoverService.generateCode` | `handover_code` | `handover_code_hash` | **Design change:** generate hash before insert. |
| `handoverService.verifyCode` | `handover_code` (select) | `verify_handover_code()` RPC | Replace with RPC call; no plaintext select. |
| `auditService.getLogs` | order by `timestamp` | order by `created_at` | Update sorting field. |

---

## 4. Audit Authorization Design

The contradiction between the staff-only `record_audit()` guard and member-initiated `claim_submitted` event must be resolved:

- **Proposed Solution:**
  1. **Member-initiated audit:** Create a new trusted function `public.record_member_audit(p_action, p_entity_id)` for events like `claim_submitted`.
  2. **Staff-initiated audit:** Keep `record_audit()` for custodial/administrative events.
  3. **Allowlist Update:** Add `('claim_submitted', 'claim')` to a new `member_audit_event_types` table (or merge into `audit_event_types` with a `is_staff_only` flag).
- **Security Design:** Ordinary members must **never** be able to record arbitrary audit events. Only specific, allowlisted events (like `claim_submitted`) should be permitted via member-callable functions.

---

## 5. Handover Security Design

- **Generation:** Generate 6-digit code locally; store `encode(sha256(convert_to(code, 'UTF8')), 'hex')` in `handovers.handover_code_hash`.
- **Verification:** Use `supabase.rpc('verify_handover_code', { item_id, code })`.
- **Constraint:** Never query the `handovers` table directly for code verification.

---

## 6. Implementation Plan & Order

1. **Schema/Seed:** Update `supabase/seed.sql` action strings to match the allowlist. (No schema changes needed).
2. **Backend Helpers:** Add `public.record_member_audit()` if needed for member-initiated claims.
3. **Service Layer Refactoring:**
   - Update `itemService.jsx` to use correct column names and enum values.
   - Replace all `audit_logs` INSERTs with RPC calls.
   - Refactor `handoverService` to use hashing and RPC verification.
4. **Testing:**
   - Unit test service methods against the database contract.
   - Run T1–T12 live tests (from deployment checklist) to verify privilege enforcement.

---

## 7. Classification of Findings

| Finding | Classification |
|---|---|
| Column mismatches (`reporter_id`, `status`, etc.) | **Confirmed issue** |
| Enum casing mismatch | **Confirmed issue** |
| Audit logging broken (direct insert) | **Confirmed issue** |
| `claim_submitted` member-audit design | **Requires team decision** |
| Handover code hashing integration | **Proposed fix** |
| Admin DELETE via API vs. Backend | **Requires team decision** |
| Live privilege verification | **Requires live Supabase testing** |

---

## 8. Team Coordination Requirements

- **Member 2:** Must align item-creation and status-update workflows with the new column names (`created_by`, `claim_status`) and the RPC-based audit model.
- **Member 3:** Must adopt the `record_audit()` RPC for all administrative activities and stop direct table access for audit logs.
