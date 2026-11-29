# Member 3 Test Report (Canonical Schema Alignment)

Executed against Member 1's canonical `supabase/schema.sql` + `20261129090000_member3_enum_values.sql` + `20261129090500_member3_canonical_alignment.sql` on the disposable Supabase project (`aws-0-ap-northeast-2.pooler.supabase.com:6543`).

## Final PASS / FAIL Summary

| Suite / Check | Result | Scope & Notes |
| --- | --- | --- |
| Canonical schema + both migrations (2x) | PASS | Fresh `public` schema -> `schema.sql` -> `090000` -> `090500` -> `090000` -> `090500` (idempotent, 0 errors). |
| `npm run db:test` (SQL RPC tests) | PASS | `supabase/tests/member3_rpc_tests.sql` printed `ALL MEMBER 3 SQL RPC TESTS PASSED`. |
| `npm run check` (lint, unit, build, secrets) | PASS | ESLint 0 errors/warnings; 9/9 unit files (`104/104` tests); `vite build` + `scan:secrets` PASS. |
| `npm run smoke` (live API + Supabase) | PASS (16/16) | All 16 lifecycle/RBAC/OTP/lockout/reject/audit/error-hygiene checks passed on `:3002`. |
| `REQUIRE_DB=1 npm run test:integration` | PASS (13/13) | All 13 real-Postgres concurrency/RPC/RLS/immutability/privilege tests passed (`5f` in `15740ms` with `60000ms` timeout and `RESET ROLE` + JWT cleanup). |
| `profiles.role` protection (`5f` probe 7) | PASS | Authenticated `UPDATE public.profiles SET role = 'admin'` blocked by `profiles_protect_fields` trigger (`role` stayed `'member'`). |
| `npm run test:e2e` | NOT RUN | Playwright E2E suite was not run in this round. |

## Failure Triage (Real Bugs vs Out-of-Date Tests)

- **Out-of-date tests**: `member3_rpc_tests.sql`, `tests/integration/member3.integration.test.js` (`4a` expected `'void'` vs `'pending'` on lock, `4e-2` moved `claimed` directly to `transferred`, uppercase enums/old columns), and `tests/member3.services.test.js` mock DB were written for the pre-canonical draft schema.
- **Real bugs / setup gaps**:
  - Backend services (`claimService.js`, `handoverService.js`, `inventoryService.js`, `auditService.js`), `server/index.js`, `src/pages/*.jsx`, `scripts/seed-demo.mjs`, and `scripts/smoke.mjs` still used uppercase role/status strings and legacy column names (`private_details`, `action_type`, `status` on claims/handovers, `reporter_id`, `date_reported`).
  - Disposable DB `DROP SCHEMA public CASCADE` cleared Supabase's default `authenticated`/`service_role` table grants; restored explicit grants on `public` tables before running `5c`/`5f`.
