# FindMyItem — Member 1 Phase 2 Sprint 08 Audit

> **Status:** **NOT APPROVED FOR CONTROLLED LIVE TESTING**
>
> **Scope:** Review-only audit of the current implementation in `supabase/schema.sql`, `supabase/seed.sql`, and `src/services/itemService.jsx`.
> **Constraints:** No files modified. No SQL executed against Supabase. All findings based on static inspection.

---

## Executive Summary

The current implementation contains **critical security gaps** that prevent approval for live testing:

1. **No rate limiting** — The `handover_verification_attempts` table does not exist in `schema.sql`. No brute-force protection is implemented.
2. **Missing atomic staff operations** — Functions `update_item_status`, `update_claim_status`, and `mark_handover_verified` do not exist as SQL functions. Staff operations perform direct table updates followed by separate audit RPC calls, breaking atomicity.
3. **Handover verification SQL bug** — `verify_handover_code()` uses `where h.item_id = item_id` which compares the parameter to itself, not the column.
4. **Direct audit inserts remain** — `markIdVerified()` still calls `supabase.from('audit_logs').insert()` directly.
5. **Plaintext code exposure** — `generateCode()` returns `{ code, hash }` exposing plaintext codes to frontend consumers.
6. **Missing EXECUTE grants** — `update_item_status`, `update_claim_status`, `mark_handover_verified` are not SQL functions and cannot be granted permissions.
7. **Invalid column references** — `profiles!recipient_id`, `timestamp` ordering, `id_verified` column do not exist in the schema.

---

## Task 1 — Rate-limiting correctness

### Finding: `handover_verification_attempts` table does not exist

**Classification:** CONFIRMED ISSUE

**Evidence:**
- `supabase/schema.sql` contains no `create table public.handover_verification_attempts` statement.
- No rate-limiting logic exists in `verify_handover_code()`.
- The function at lines 368–383 simply checks `is_staff()` and compares hashes without any attempt counting.

**Impact:**
- Six-digit handover codes can be brute-forced through unlimited RPC requests.
- No lockout mechanism exists for repeated failed attempts.
- Concurrent requests can all succeed simultaneously.

**Required fix:** Implement `handover_verification_attempts` table with RLS, indexes, and rate-limiting logic inside `verify_handover_code()`.

---

## Task 2 — Complete function privilege audit

### RPC functions called from frontend

| Function signature | SECURITY | PUBLIC EXECUTE | anon EXECUTE | authenticated EXECUTE | service_role EXECUTE | Internal authorization | Intended callers |
|---|---|---|---|---|---|---|---|
| `verify_handover_code(uuid, text)` | DEFINER | ❌ Revoked | ❌ Revoked | ✅ Granted | ❌ Revoked | `is_staff()` check | Staff RPC |
| `record_audit(text, text, uuid, jsonb)` | DEFINER | ❌ Revoked | ❌ Revoked | ✅ Granted | ❌ Revoked | `is_staff()` check | Staff RPC |
| `set_user_role(uuid, public.user_role)` | DEFINER | ❌ Revoked | ❌ Revoked | ✅ Granted | ❌ Revoked | `is_admin()` check | Admin RPC |
| `is_admin()` | DEFINER | ❌ Revoked | ❌ Revoked | ✅ Granted | ✅ Revoked | None (helper) | RLS policies |
| `is_staff()` | DEFINER | ❌ Revoked | ❌ Revoked | ✅ Granted | ✅ Revoked | None (helper) | RLS policies |
| `encode_sha256(text)` | — | — | — | — | — | — | Hashing helper |
| `handle_new_user()` | DEFINER | ❌ Revoked | ❌ Revoked | ❌ Revoked | ❌ Revoked | Trigger only | Auth trigger |
| `set_updated_at()` | INVOKER | ❌ Revoked | ❌ Revoked | ❌ Revoked | ❌ Revoked | Trigger only | Update triggers |
| `protect_profile_fields()` | INVOKER | ❌ Revoked | ❌ Revoked | ❌ Revoked | ❌ Revoked | Trigger only | Profile trigger |

### Missing functions

The following functions are **called from frontend** but **do not exist as SQL functions**:

| Function called in frontend | Exists in schema.sql | Classification |
|---|---|---|
| `update_item_status(uuid, item_status, jsonb)` | ❌ No | CONFIRMED ISSUE |
| `update_claim_status(uuid, claim_status, jsonb)` | ❌ No | CONFIRMED ISSUE |
| `mark_handover_verified(uuid, boolean)` | ❌ No | CONFIRMED ISSUE |

**Frontend code (itemService.jsx lines 66–85, 151–170, 210–229):**
- Performs direct `supabase.from('items').update()` + separate `supabase.rpc('record_audit')` calls.
- Performs direct `supabase.from('claims').update()` + separate `supabase.rpc('record_audit')` calls.
- Performs direct `supabase.from('handovers').update()` + direct `supabase.from('audit_logs').insert()` calls.

**Classification:** CONFIRMED ISSUE — No atomic staff operations exist.

---

## Task 3 — State transition and workflow integrity

### Finding: No state transition validation

**Classification:** CONFIRMED ISSUE

**Evidence:**
- `updateStatus()` (itemService.jsx line 66): Directly updates `items.status` with no validation of allowed transitions.
- `updateClaimStatus()` (itemService.jsx line 151): Directly updates `claims.claim_status` with no validation.
- `markIdVerified()` (itemService.jsx line 210): Directly updates `handovers.id_verified` (column does not exist in schema).

**Invalid column references in itemService.jsx:**
- Line 213: `id_verified` — does not exist in `public.handovers`.
- Line 221: `status: 'RETURNED'` — uppercase enum value, schema uses lowercase `'returned'`.
- Line 224: `audit_logs.insert()` uses columns `item_id`, `new_status`, `remarks` — none exist in `audit_logs` table.
- Line 238: `profiles!recipient_id` — column does not exist.
- Line 241: `order('timestamp')` — column does not exist; should be `created_at`.

**Transition table (actual vs. required):**

| Operation | Current behavior | Required behavior | Status |
|---|---|---|---|
| Item status update | Direct update, no validation | Validate `reported`→`in_custody`→`claimed`→`returned`→`disposed` | CONFIRMED ISSUE |
| Claim status update | Direct update, no validation | Validate `pending`→`approved`/`rejected` | CONFIRMED ISSUE |
| Handover completion | Direct update, no validation | Validate handover exists, not expired, not used | CONFIRMED ISSUE |

**Classification:** CONFIRMED ISSUE — No state transition validation exists.

---

## Task 4 — Migration and cleanup

### Finding: `handover_verification_attempts` table does not exist

**Classification:** CONFIRMED ISSUE

**Evidence:**
- No `create table public.handover_verification_attempts` statement in `schema.sql`.
- No RLS policies on such a table.
- No indexes on such a table.
- No cleanup/retention mechanism exists.
- No scheduled cleanup job exists.

**Impact:**
- Rate limiting cannot function without the table.
- Migration cannot be applied because the table is missing.

**Classification:** CONFIRMED ISSUE — Table missing entirely.

---

## Task 5 — Final deliverable

### Complete findings summary

| # | Finding | Location | Classification |
|---|---|---|---|
| 1 | `handover_verification_attempts` table missing | schema.sql | CONFIRMED ISSUE |
| 2 | No rate limiting in `verify_handover_code()` | schema.sql lines 368–383 | CONFIRMED ISSUE |
| 3 | `verify_handover_code()` uses `item_id = item_id` | schema.sql line 379 | POTENTIAL VULNERABILITY |
| 4 | `update_item_status` SQL function missing | schema.sql | CONFIRMED ISSUE |
| 5 | `update_claim_status` SQL function missing | schema.sql | CONFIRMED ISSUE |
| 6 | `mark_handover_verified` SQL function missing | schema.sql | CONFIRMED ISSUE |
| 7 | Direct `audit_logs.insert()` in `markIdVerified()` | itemService.jsx line 224 | CONFIRMED ISSUE |
| 8 | Plaintext code returned by `generateCode()` | itemService.jsx line 195 | POTENTIAL VULNERABILITY |
| 9 | Invalid column `id_verified` | itemService.jsx line 213 | CONFIRMED ISSUE |
| 10 | Invalid column `recipient_id` | itemService.jsx line 241 | CONFIRMED ISSUE |
| 11 | Invalid column `timestamp` ordering | itemService.jsx lines 241, 264 | CONFIRMED ISSUE |
| 12 | Uppercase enum `'RETURNED'` | itemService.jsx line 221 | CONFIRMED ISSUE |
| 13 | No state transition validation | itemService.jsx lines 66, 151 | CONFIRMED ISSUE |
| 14 | No atomic staff operations | itemService.jsx | CONFIRMED ISSUE |
| 15 | `claim_submitted` audit fails for members | itemService.jsx line 122 | DESIGN DECISION |

### Frontend RPC call audit

| Frontend call | SQL function exists | EXECUTE grant | Internal authorization |
|---|---|---|---|
| `rpc('record_audit', ...)` | ✅ Yes | ✅ authenticated | `is_staff()` |
| `rpc('verify_handover_code', ...)` | ✅ Yes | ✅ authenticated | `is_staff()` |
| `rpc('encode_sha256', ...)` | Unknown | Unknown | None |

### Live testing requirements

The following tests **must** pass against a live Supabase database before approval:

1. **Rate limiting:** 6th failed handover verification attempt is blocked within 15 minutes.
2. **State transitions:** Invalid item status transitions are rejected.
3. **Atomicity:** Audit failure rolls back staff update.
4. **Staff authorization:** Non-staff users cannot invoke staff-only RPCs.
5. **Handover verification:** Correct hash comparison with primary key lookup.
6. **No plaintext exposure:** Handover codes are not returned to frontend after generation.

---

## Final Decision

**NOT APPROVED FOR CONTROLLED LIVE TESTING**

### Required corrections before live testing:

1. **Create `handover_verification_attempts` table** with RLS, indexes, and cleanup mechanism.
2. **Implement rate limiting** inside `verify_handover_code()`.
3. **Fix `verify_handover_code()`** to use `handover_id` parameter and correct column comparison.
4. **Create atomic SQL functions:** `update_item_status()`, `update_claim_status()`, `mark_handover_verified()`.
5. **Grant EXECUTE** to `authenticated` for new functions.
6. **Fix `itemService.jsx`:** Remove direct audit inserts, use new RPC functions, fix column names, fix enum casing.
7. **Implement state transition validation** in SQL functions.
8. **Remove plaintext code exposure** from `generateCode()` return value.

All corrections must be implemented and statically validated before live database testing can be approved.
