# Partial Integration — Feature Matrix

Classifications (exactly as defined by the mission):

- **A — COMPLETED:** implementation exists and is sufficiently implemented to integrate.
- **B — PARTIALLY COMPLETED:** some implementation exists, important functionality or dependencies missing.
- **C — NOT STARTED:** no meaningful implementation.
- **D — BLOCKED:** implementation exists but cannot work because of a dependency, database contract, configuration or other unresolved issue.
- **E — INTEGRATED:** previously completed feature now connected with the rest of the application and passed its available tests.

Every row below was classified by reading the cited source, not from sprint
reports.

## 1. Member 1 — database, auth, roles, security

| ID | Feature | Implementation | Class | Evidence / note |
|---|---|---|---|---|
| M1-1 | Canonical schema (enums, tables, indexes, views) | `supabase/schema.sql` | A | Applies cleanly to PostgreSQL 16 with a Supabase auth shim (`SCHEMA_EXIT=0`). |
| M1-2 | Browser Supabase client (single instance) | `src/lib/supabase.js` | E | Imported by every client service; duplicate `supabase.jsx` gone; build + lint pass. |
| M1-3 | Auth service (sign-up, sign-in, sign-out, session, reset, profile) | `src/services/authService.js` | E | Wired through `AuthContext`; `signUp` now reachable from the UI. |
| M1-4 | Auth context, fail-closed | `src/contexts/AuthContext.jsx` | E | Dual API preserved; profile/role null on any failure. |
| M1-5 | Registration workflow | `LoginPage` sign-up mode + `/register` route | E | Added during integration (was a placeholder). Not exercised against live Supabase. |
| M1-6 | Role handling | `normalizeRole()` in `src/utils/dbContract.js`; `App.jsx` guards; `server/index.js` authenticate | E | **Fixed:** DB stores lowercase roles; guards compared uppercase, so every guarded route/API returned 403. Now normalized at both boundaries. |
| M1-7 | Permission hooks | `src/hooks/usePermissions.js`, `useAuth.js` | E | Lowercase rank ladder matches DB values; fail-closed. |
| M1-8 | Profile auto-creation + role/email lock triggers | `handle_new_user`, `protect_profile_fields` | A | Present and correctly SECURITY INVOKER for `current_user` trust check. |
| M1-9 | RLS policies (tables) | `schema.sql` §6 | A | Defined; not runtime-validated against live Supabase in this pass. |
| M1-10 | Public views (`items_public_view`, `profiles_public_view`, `handovers_mine`) | `schema.sql` §5 | A | Granted to anon/authenticated; verify: member sees 1 base-table row but 2 view rows. |
| M1-11 | Trusted RPCs | `update_item_status`, `update_claim_status`, `mark_handover_verified`, `create_handover`, `verify_handover_code`, `record_audit`, `set_user_role` | A | Present, SECURITY DEFINER, pinned `search_path`; EXECUTE granted only to `authenticated`. |
| M1-12 | Trigger-only claim audit (Sprint 10.1 finding) | `claims_audit_submitted` → `audit_claim_submitted()` | A | **Finding no longer true.** AFTER INSERT trigger exists, SECURITY DEFINER, fixed `search_path`, hardcodes the allowlisted `('claim_submitted','claim')` event, actor = `new.claimant_id`, EXECUTE revoked from every role. |
| M1-13 | Claim-approval integrity (Sprint 10.1 finding) | `update_claim_status()` + unique partial index `claims_one_approved_per_item` | A | **Finding no longer true.** Item row locked `FOR UPDATE`, sibling-approved check, DB backstop index. |
| M1-14 | Handover atomicity | `mark_handover_verified()` (boolean), `verify_handover_code()` read-only | A | Single consume point; handover + item + audit in one transaction; replay/expiry/lock checks. |
| M1-15 | Item state consistency | `update_item_status()` | A | Rejects `returned`; `in_custody→claimed` requires an approved claim. |
| M1-16 | Seed data | `supabase/seed.sql` | A | Matches canonical schema (claimed item, approved + pending claims, 30-day handover). |

## 2. Member 2 — items, search, matching, images

| ID | Feature | Implementation | Class | Evidence / blocker |
|---|---|---|---|---|
| M2-1 | Report lost/found form (UI) | `src/components/items/ReportItemForm.jsx` | A | Validates, previews image, calls `itemService`. Renders in both shells. |
| M2-2 | Item service write path | `itemService.createItem/reportLostItem/reportFoundItem` | **D** | Sends `reporter_id`, `date_reported`, `image_url`, `private_details` and uppercase `LOST`/`FOUND`/`REPORTED`. Canonical schema has none of these columns and rejects the enum values (`invalid input value for enum item_type: "LOST"`). |
| M2-3 | Item listing / browse | `BrowseItemsPanel` + `itemService.getItems` | **D** | Reads the base `items` table; RLS `items_select_self` (`created_by = auth.uid()`) hides everyone else’s items, so the catalogue is empty. `items_public_view` exists and is granted but is not used. Works in demo mode. |
| M2-4 | Search + filters | `itemService.queryItemsWithColumns` | **D** | Same table/column contract; filter columns (`date_reported`) do not exist. Pure filter logic itself is sound and unit-tested. |
| M2-5 | Item detail | `src/pages/items/ItemDetailPage.jsx` + `getItemById` | **D** | Embeds `profiles!reporter_id`; the FK is `created_by`, so PostgREST returns a relationship error. |
| M2-6 | Image upload | `itemService.uploadItemImage/deleteItemImage/replaceItemImage` | **B** | Client logic is complete (5 MB, MIME allow-list, per-user path, orphan cleanup on failed insert), but the `item-images` bucket and `storage.objects` policies exist only as a manual recipe in `HANDOFF_MEMBER2.md` — nothing in `schema.sql`. Column target `image_url` is also wrong. |
| M2-7 | Matching engine (browser) | `src/utils/matchingAlgorithm.js` | A | Pure, category-gated, weighted; 44 unit tests pass. |
| M2-8 | Matching service / persistence | `src/services/matchingService.js` | **D** | Writes `score`, `status`, `breakdown`; canonical `matches` has `confidence_score`, `match_status`, no `breakdown`. Service already contains fallbacks, but `onConflict` targets a unique key that does not exist. |
| M2-9 | Match suggestion UI | `SuggestedMatchesList`, `ItemMatchesPage` | A | 11 component tests pass. |
| M2-10 | Demo mode (browse, report, match) | `src/demo/*` | E | In-memory store mirrors the legacy shape on purpose; 13 tests pass; app boots in demo mode with no env vars. |
| M2-11 | Duplicate scorer | `src/lib/matching.js` | **D** | Second implementation with different weights (30/25/15/20/10 vs 35/20/10-category-gate/15/15), used only by `server/index.js` `/api/matches`. Inconsistent scores between UI and API. |

## 3. Member 3 — claims, verification, handover, inventory, audit

| ID | Feature | Implementation | Class | Evidence / blocker |
|---|---|---|---|---|
| M3-1 | Claim submission / review services | `src/services/claimService.js` | **D** | Calls `approve_claim_atomically`, which exists only in the incompatible migration (0 present in canonical schema). Also reads `items.reporter_id`/`private_details`. |
| M3-2 | Handover OTP service | `src/services/handoverService.js` | **D** | Calls `verify_handover_otp_atomically` (absent). Canonical flow is `create_handover` + `verify_handover_code` + `mark_handover_verified`. |
| M3-3 | Inventory service | `src/services/inventoryService.js` | **D** | Calls `update_inventory_status_atomically` (absent); uses `items.status` values `IN_STOCK`/`TRANSFERRED` that the canonical enum does not contain. |
| M3-4 | Audit service | `src/services/auditService.js` | **D** | Reads/writes `audit_logs.item_id/user_id/action_type`, but canonical columns are `actor_id/action/entity_type/entity_id/details`. |
| M3-5 | Expiry job | `src/jobs/expireHandovers.js` | **D** | Calls `expire_stale_handovers` (absent). |
| M3-6 | Express API + JWT verification | `server/index.js` (16 routes) | **B** | JWT verification, role gate and error mapping are complete and now role-casing-correct; every staff handler delegates to a D service. |
| M3-7 | Service-role RPC access | `src/lib/supabaseAdmin.js` | **D** | Canonical schema deliberately grants **no** EXECUTE to `service_role`; server RPC calls would be denied even if the functions existed. |
| M3-8 | Rate limiting | `src/lib/rateLimiter.js`, `src/lib/redis.js` | A | Redis-backed fixed window, fails open with a warning; used by claim/OTP services. |
| M3-9 | Claims UI | `ClaimForm`, `ClaimStatus`, `ClaimsManagement` | B | Complete screens wired to `/api`; backend D. |
| M3-10 | Handover UI | `HandoverPanel` | B | Complete screen; backend D. |
| M3-11 | Inventory / admin UI | `InventoryManagement`, `AdminDashboard`, `AuditLog` | B | Complete screens; backend D. |
| M3-12 | Browser transport | `src/lib/api.js` | E | Attaches bearer token, 12 s timeout, normalizes transport failures; imported by the pages above. |
| M3-13 | Server test suites | `tests/member3.services.test.js` (11 pass), `tests/integration` (13 skipped), `tests/e2e` (2 skipped) | B | Unit suite runs against mocks. Integration/e2e require a live database and are skipped, not passing. |

## 4. Cross-cutting

| ID | Feature | Class | Evidence |
|---|---|---|---|
| X-1 | Single route tree, no duplicate paths | E | `LiveRoutes`; `/match-details/:lostItemId` split from `/matches/:itemId`; all links updated. |
| X-2 | Broken imports | E | `@sonner/react` (non-existent package), 10 unused `React` imports, unused nav/modal symbols — all fixed; lint 0. |
| X-3 | Dependency sync | E | `npm install` restored 265 packages; lockfile unchanged; 104 tests, build, secrets scan pass. |
| X-4 | Strict lint | E | The non-strict suppression block was removed; `lint` and `lint:strict` are the same rules and both exit 0. |
| X-5 | Test environment | E | Vitest now loads `@vitejs/plugin-react`, matching the production JSX transform. |
| X-6 | Repository hygiene | E | Generated `build-output.txt`, `vitest-output.txt`, `supabase/.temp/cli-latest` untracked; `.gitignore` de-duplicated and covers `.env.*` (except `.env.example`). |
| X-7 | Profile page | C | `/profile` is a placeholder. |
| X-8 | My reports | C | `/my-reports` is a placeholder (service `getMyItems` exists). |
| X-9 | Notifications | C | `/notifications` is a placeholder. |
| X-10 | Custodian receive / incoming / history | C | Placeholders. |
| X-11 | Admin users / all reports / item management / reconciliation | C | Placeholders. |
| X-12 | Storage configuration in SQL | C | No bucket or `storage.objects` policy in the repository. |

## 5. Measured proof of the blocking mismatch

A disposable `postgres:16` container with a Supabase shim (`auth.users`,
`auth.uid()`, `anon`/`authenticated`/`service_role`, default privileges) was
used. `supabase/schema.sql` applied cleanly. Then:

```
items_canonical_cols | photo_url,date_lost_or_found,hidden_details,created_by
items_legacy_cols    | (none)
claims_cols          | claim_status
canonical_rpcs_present | 4        (update_claim_status, mark_handover_verified, create_handover, verify_handover_code)
m3_rpcs_present        | 0        (approve_claim_atomically, verify_handover_otp_atomically, …)
enum_upper_rejected    | yes      (no 'REPORTED' label in item_status)
```

Applying Member 3’s migration on top:

```
psql:/tmp/migration.sql:35: ERROR: invalid input value for enum item_status: "REPORTED"
MIGRATION_EXIT=3
```

Browse visibility for a signed-in member:

```
 base table items  | 1     (only their own row, via items_select_self)
 items_public_view | 2     (both rows — the intended catalogue)
```

Reproduction scripts: `scratch/contract_prelude.sql`, `scratch/contract_checks.sql`.

## 6. Summary counts

Counted from the 52 rows above (16 Member 1 + 11 Member 2 + 13 Member 3 + 12 cross-cutting).

| Class | Count | Rows |
|---|---|---|
| A — COMPLETED (ready to integrate) | 14 | M1-1, M1-8…M1-16, M2-1, M2-7, M2-9, M3-8 |
| B — PARTIALLY COMPLETED | 6 | M2-6, M3-6, M3-9, M3-10, M3-11, M3-13 |
| C — NOT STARTED | 6 | X-7…X-12 |
| D — BLOCKED | 12 | M2-2…M2-5, M2-8, M2-11, M3-1…M3-5, M3-7 |
| E — INTEGRATED (verified this pass) | 14 | M1-2…M1-7, M2-10, M3-12, X-1…X-6 |
| **Total** | **52** | |

## 7. The one decision that unblocks Member 2 and Member 3

`docs/DATABASE.md` and the project rules make `supabase/schema.sql` canonical
(Member 1 owns schema changes). Every D row above is D because the other two
modules target the **superseded** contract. Two coherent options:

1. **Adopt canonical (recommended).** Port the frontend to
   `created_by`/`hidden_details`/`photo_url`/`date_lost_or_found`,
   `claims.claim_status`, lowercase enums; read the catalogue through
   `items_public_view`; rename Member 3’s RPC calls to the four canonical
   functions and map `IN_STOCK`/`TRANSFERRED`/`COMPLETED`/`ADMIN_REVIEW` onto
   approved canonical states or request those enum values from Member 1.
2. **Keep the legacy shape.** Member 1 rewrites `schema.sql` back and the
   Sprint 11 security work is re-done on it.

Either way the choice belongs to Member 1, and the change is a cross-module
refactor (~72 source enum literals, ~55 test literals, 183 column references,
plus Member 3’s service layer and the migration). It was **not** performed here
because it would rewrite working implementations and change database behaviour
— both explicitly out of scope for this partial mission.
