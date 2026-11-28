# FindMyItem — Member 1 Final Integration Review

> **Scope:** Independent static review of database schema, seed data, application services, and deployment checklist.
> **Files inspected:** `supabase/schema.sql`, `supabase/seed.sql`, `src/services/itemService.jsx`, `src/services/authService.js`, `src/contexts/AuthContext.jsx`, `src/hooks/usePermissions.js`, `docs/MEMBER_1_DEPLOYMENT_CHECKLIST.md`
> **Constraints:** No files modified. No live database accessed. All findings based on static analysis.

---

## Executive Summary

The database schema (`schema.sql`) and deployment checklist are well-hardened with proper RLS, least-privilege grants, and audit integrity controls. However, the **application service layer** (`itemService.jsx`) has **critical column mismatches** with the database schema that will cause **all item, claim, and handover operations to fail** at runtime. Additionally, the application uses **direct INSERT** for audit logs with **nonexistent columns** and **non-allowlisted action strings**, which will fail under the new audit security model.

---

## Findings by Area

### 1. RLS Helper Permissions (is_admin() / is_staff())

**Finding:** **CONFIRMED SAFE**

All RLS policies that use `is_admin()` or `is_staff()` are gated to the `authenticated` role, which has explicit `EXECUTE` grants on both functions.

**Policies using `is_staff()`:**
- `profiles_select_staff` (line 544)
- `items_select_staff` (line 554)
- `items_update_staff` (line 560)
- `matches_update_staff` (line 570)
- `claims_select_own_or_staff` (line 576)
- `claims_update_staff` (line 580)
- `handovers_select_staff` (line 584)
- `handovers_insert_staff` (line 586)
- `handovers_update_staff` (line 588)

**Policies using `is_admin()`:**
- `items_delete_admin` (line 562)
- `matches_delete_admin` (line 572)
- `audit_select_admin` (line 592)

**Functions using these helpers:**
- `set_user_role()` calls `is_admin()` (line 350)
- `verify_handover_code()` calls `is_staff()` (line 374)
- `record_audit()` calls `is_staff()` (line 417)

**No anon-accessible policies** depend on these functions. The grants are sufficient.

---

### 2. Audit Authorization (record_audit() staff-only guard)

**Finding:** **CONFIRMED ISSUE — Design contradiction**

The `record_audit()` function is **staff-only** (requires `is_staff()` to return true), meaning only custodian/admin roles can call it. However, the allowlisted event `claim_submitted` is supposed to be logged when an **ordinary member** submits a claim.

**The contradiction:**
- Line 201 (schema.sql): `('claim_submitted', 'claim', 'member submitted a claim')` — describes a member action
- Line 417 (schema.sql): `if not public.is_staff() then raise exception 'record_audit() is restricted to staff'`

**Result:** An ordinary authenticated member **cannot** log their own claim submission via `record_audit()`, but the application code (see §3) tries to do it via direct INSERT (which is now forbidden).

**Resolution options:**
1. **Remove `claim_submitted` from the allowlist** if only staff should log claims
2. **Allow non-staff users to call `record_audit()` for specific events** (requires complex authorization logic)
3. **Create a separate trusted function** `record_claim_submitted()` that only members can call
4. **Accept that member-initiated audit events are not logged** and document this limitation

---

### 3. Application Audit Calls (itemService.jsx)

**Finding:** **CONFIRMED ISSUE — All audit calls broken**

The application has **four direct INSERT** calls into `audit_logs`, all using **nonexistent columns** and **non-allowlisted action strings**. None of these will work.

**Broken calls:**

| Location | Method | Columns Used | Correct Columns | Action String | Allowlisted? |
|---|---|---|---|---|---|
| Line 77-82 | `updateStatus()` | `item_id, new_status, remarks` | `entity_id, details (JSON), actor_id` | `'status_change'` | ❌ Should be `'item_status_changed'` |
| Line 117-122 | `submitClaim()` | `item_id, user_id, remarks` | `entity_id, actor_id, details (JSON)` | `'claim_submitted'` | ✅ Yes |
| Line 154-161 | `updateClaimStatus()` | `item_id, user_id, previous_status, new_status, remarks` | `entity_id, actor_id, details (JSON)` | `'claim_updated'` | ❌ Should be `'claim_decided'` |
| Line 221-226 | `markIdVerified()` | `item_id, new_status, remarks` | `entity_id, details (JSON), actor_id` | `'handover_completed'` | ❌ Should be `'handover_verified'` |

**All four calls will fail because:**
1. **Columns don't exist** on `audit_logs` (PostgREST validates column names first)
2. **INSERT privilege revoked** from `authenticated` (RLS check after column validation)
3. **Action strings not in allowlist** (for 3 of 4 calls)

**No RPC calls:** The application does **not** call `record_audit()` anywhere. All audit logging is broken.

**Required fix:** Replace all four direct INSERTs with `supabase.rpc('record_audit', {...})` calls using the correct schema:
```javascript
await supabase.rpc('record_audit', {
  p_action: 'item_status_changed',
  p_entity_type: 'item',
  p_entity_id: id,
  p_details: JSON.stringify({ new_status: newStatus, remarks })
})
```

---

### 4. Role Changes (set_user_role())

**Finding:** **CONFIRMED SAFE**

The `set_user_role()` function correctly requires **admin** privileges (not just staff):
```sql
if not public.is_admin() then
  raise exception 'Only administrators may change user roles';
end if;
```

The audit insertion works because:
1. Function is `SECURITY DEFINER` owned by `postgres`
2. It inserts directly into `audit_logs` as the function owner
3. Uses the correct columns (`actor_id`, `entity_type`, `entity_id`, `details`)
4. Uses an allowlisted action (`'role_changed'`, `'profile'`)

✅ Correct implementation.

---

### 5. Item and Claim Workflows (Critical Column Mismatches)

**Finding:** **CONFIRMED ISSUE — Schema/application divergence**

The application service layer and database schema have **diverged**, with three major column mismatches:

#### 5.1 Items Table: `created_by` vs `reporter_id`

**Database schema (line 110):**
```sql
created_by uuid not null references public.profiles (id)
```

**Application code:**
- Line 11: `profiles!reporter_id (full_name)` — join on nonexistent column
- Line 39: `profiles!reporter_id (full_name)` — same
- Line 55: `reporter_id: reporterId` — insert with nonexistent column

**Impact:** All item queries (`getAll`, `getById`, `create`) will fail with "column reporter_id does not exist".

#### 5.2 Claims Table: `claim_status` vs `status`

**Database schema (line 141):**
```sql
claim_status public.claim_status not null default 'pending'
```

**Application code:**
- Line 40: `claims (status, claimant_id)` — select nonexistent column
- Line 109: `status: 'PENDING'` — insert with nonexistent column
- Line 146: `.update({ status: newStatus, admin_remarks: adminRemarks })` — update with nonexistent columns

**Impact:** All claim queries (`getClaims`, `submitClaim`, `updateClaimStatus`) will fail.

#### 5.3 Handovers Table: `handover_code_hash` vs `handover_code`

**Database schema (line 156):**
```sql
handover_code_hash text not null
```

**Application code:**
- Line 181: `handover_code: code` — insert with nonexistent column
- Line 199: `.eq('handover_code', code)` — query with nonexistent column

**Impact:** All handover operations (`generateCode`, `verifyCode`) will fail.

**Additional handover issue:** The `verifyCode()` method does a plaintext comparison (`.eq('handover_code', code)`), but the schema stores a **SHA-256 hash**. The application should call `verify_handover_code()` RPC instead:
```javascript
const { data: isValid } = await supabase.rpc('verify_handover_code', {
  item_id: itemId,
  code: code
})
```

#### 5.4 More column mismatches found in `itemService.jsx`

| App column (line) | DB column | Note |
|---|---|---|
| `private_details` (91) | `items.hidden_details` | `updatePrivateDetails()` writes a nonexistent column |
| `admin_remarks` (146) | `claims.verification_notes` | `updateClaimStatus()` writes a nonexistent column |
| `id_verified` (210) | *(no such column)* | `handovers` has no `id_verified`; closest is `handover_status` |
| `recipient_id` (238) | *(no such column)* | `profiles!recipient_id` join hint in `getHistory()` |
| `timestamp` (241, 261, 275) | `created_at` | `getHistory()` / audit `getLogs()` order by nonexistent `timestamp` |
| `profiles!reporter_id`, `profiles!user_id` (11, 39, 258, 273) | `created_by`, `actor_id` | FK join hints reference nonexistent columns |

#### 5.5 Enum value case mismatch

The schema enums are **lowercase** (`'reported' | 'in_custody' | 'claimed' | 'returned' | 'disposed'`, `'pending' | 'approved' | 'rejected'`). `itemService.jsx` uses **uppercase** literals, which Postgres enum validation rejects (`invalid input value for enum`):

| Location | App value | Required value |
|---|---|---|
| line 56 (`create`) | `'REPORTED'` | `'reported'` |
| line 109 (`submitClaim`) | `'PENDING'` | `'pending'` (and on column `claim_status`, not `status`) |
| line 218 / 224 (`markIdVerified`) | `'RETURNED'` | `'returned'` |

---

### 6. Function and Table Privileges

**Finding:** **CONFIRMED SAFE (schema) / REQUIRES LIVE TESTING (effective privileges)**

The schema correctly implements the intended privilege matrix:

**Function matrix (from schema.sql §7):**

| Function | PUBLIC | anon | authenticated | service_role |
|---|---|---|---|---|
| `handle_new_user()` | revoked | no | no | no |
| `set_updated_at()` | revoked | no | no | no |
| `protect_profile_fields()` | revoked | no | no | no |
| `is_admin()` | revoked | no | **granted** | no |
| `is_staff()` | revoked | no | **granted** | no |
| `set_user_role(uuid, public.user_role)` | revoked | no | **granted** | no |
| `verify_handover_code(uuid, text)` | revoked | no | **granted** | no |
| `record_audit(text, text, uuid, jsonb)` | revoked | no | **granted** | no |

**Table matrix:**

| Table | anon | authenticated | service_role |
|---|---|---|---|
| `audit_logs` | SELECT (0 rows) | SELECT (admin-only) | SELECT+INSERT |
| `audit_event_types` | ALL revoked | ALL revoked | ALL revoked |
| `items` | default grants | default grants | default grants |
| `claims` | default grants | default grants | default grants |
| `handovers` | default grants | default grants | default grants |
| `profiles` | default grants | default grants | default grants |

**Note:** The schema revokes `DELETE` on `items`, `matches`, `claims`, and `handovers` from `anon` and `authenticated`. This means the `items_delete_admin` and `matches_delete_admin` RLS policies **cannot authorize admin deletes via the API** (permission check runs before RLS). Admin deletion is a trusted backend operation only. This is consistent with the current application (no `.delete()` calls in `src/`).

---

## Summary Classification Table

| # | Finding | Area | Classification |
|---|---|---|---|
| 1 | RLS helpers (`is_admin`/`is_staff`) have correct grants and are only used in `authenticated`-gated policies | RLS permissions | **CONFIRMED SAFE** |
| 2 | `record_audit()` is staff-only, but `claim_submitted` is a member action | Audit authorization | **CONFIRMED ISSUE** (design contradiction) |
| 3 | All 4 audit INSERTs use nonexistent columns and will fail | Application audit calls | **CONFIRMED ISSUE** (broken code) |
| 4 | `set_user_role()` correctly requires admin, audit write works | Role changes | **CONFIRMED SAFE** |
| 5.1 | `items.reporter_id` (app) vs `items.created_by` (DB) | Item workflow | **CONFIRMED ISSUE** (column mismatch) |
| 5.2 | `claims.status` (app) vs `claims.claim_status` (DB) | Claim workflow | **CONFIRMED ISSUE** (column mismatch) |
| 5.3 | `handovers.handover_code` (app) vs `handovers.handover_code_hash` (DB) | Handover workflow | **CONFIRMED ISSUE** (column + security mismatch) |
| 6 | Function/table privilege matrix matches deployment checklist | Privileges | **CONFIRMED SAFE** (schema) / **REQUIRES LIVE TESTING** |
| 7 | Admin DELETE on `items`/`matches` requires backend, not API | Delete operations | **REQUIRES COORDINATION** (document limitation or restore grant) |

---

## Required Actions

### Immediate (Blockers for deployment)

1. **Fix `itemService.jsx` column mismatches:**
   - Replace `reporter_id` with `created_by` (items)
   - Replace `status` with `claim_status` (claims)
   - Replace `handover_code` with `handover_code_hash` (handovers) — **but** switch `verifyCode()` to call `verify_handover_code()` RPC

2. **Replace all 4 audit INSERTs with `record_audit()` RPC calls** using the correct schema:
   ```javascript
   await supabase.rpc('record_audit', {
     p_action: '<allowlisted_action>',
     p_entity_type: '<entity_type>',
     p_entity_id: <uuid>,
     p_details: <jsonb_object>
   })
   ```

3. **Resolve `claim_submitted` design contradiction:**
   - Either remove it from the allowlist (staff-only audit), or create a separate trusted function for member-initiated events

### Follow-up (Documentation / coordination)

4. **Document admin DELETE limitation** (or restore `grant delete on public.items, public.matches to authenticated` if in-app admin delete is required)

5. **Live-test the privilege matrix** against a deployed Supabase project (run queries from deployment checklist §5)

---

## No Changes Made

Per instructions, **no files were modified** during this review. The findings above are for the development team to address before deployment.

**Static analysis complete.** Live Supabase testing is required to verify effective privileges and end-to-end workflow behaviour.
