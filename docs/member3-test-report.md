# Member 3 Test Report

Executed against the freshly wiped and demo-seeded Supabase project (`aws-0-ap-northeast-2.pooler.supabase.com:6543`) after enforcing the 3-layer login wall, revoking item secret columns, and hardening uploads/API.

## Final PASS / FAIL Summary

| Suite / Check | Result | Observed Output Summary |
| --- | --- | --- |
| `npm run db:wipe` | PASS | Guarded by `ALLOW_DESTRUCTIVE_DB_TESTS=1` + `RESET_CONFIRM_HOST`; wiped 9 tables + `item-images`, triggers `tgenabled: "O"`, `updateBlocked=true`, `deleteBlocked=true`. |
| `npm run db:migrate` x2 | PASS | `[db-migrate] SUCCESS: 10 migration(s) executed cleanly.` on both runs. |
| `npm run seed:demo` x2 | PASS | Idempotent seed: `profiles:9, items:28 (4 lost, 8 found in_stock, 16 returned), claims:17 (1 pending, 16 completed), handovers:16, points_events:16, audit_logs:97`. |
| `npm run demo:reset` | PASS | `DEMO_RESET_SECONDS=4.03` — resets 4 lost + 8 found items & restores 1 pending wallet claim while leaving `audit_logs` & returned items untouched. |
| `npm run db:test` | PASS | `[pg NOTICE] ALL MEMBER 3 SQL RPC TESTS PASSED` |
| `REQUIRE_DB=1` `tests/integration --testTimeout=30000` | PASS (13/13) | All 13 concurrency, RPC, immutability, and privilege tests passed (`5c` verified `permission denied` on `hidden_details` & `original_photo_path`). |
| `npm run smoke` | PASS (18/18) | Verified unauth `401` on all 11 GET routes, anon PostgREST `401`, RBAC, matching, OTP flow, lockout, reject reason, returned transition guards, and error hygiene. |
| `npm run check` & `npm run lint:strict` | PASS | ESLint (standard & strict) 0 warnings; `11/11` test files (`113/113` tests); Vite build + `scan-dist-secrets PASS`. |
| `npm audit --omit=dev` | 2 VULNS (BREAKING ONLY) | 1 moderate, 1 high in `react-router`/`react-router-dom@6` (only `react-router-dom@7.18.7` breaking upgrade available). |
