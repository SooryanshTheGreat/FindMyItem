# Find MY Item

Campus Lost & Found management web application built with React 18, Vite, Tailwind CSS, Express 5, and Supabase (Postgres + Auth + Storage). Students and staff report lost or found items, match reports with weighted scoring, verify hidden ownership questions, and complete in-person item handovers with single-use 6-digit OTPs, immutable audit logging, and a finder karma leaderboard.

## Environment Setup (`.env.local`)
Configure these variable names in `.env.local` (never commit values or expose server keys in `VITE_*`):
- Frontend (`VITE_*`): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_BASE_URL` (+ optional `VITE_SITE_URL`, `VITE_CAPTCHA_ENABLED`, `VITE_TURNSTILE_SITE_KEY`, `VITE_DEMO_MODE`; leave `VITE_BASE` unset for the Vercel root deployment)
- Backend & DB scripts: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `HANDOVER_OTP_PEPPER`, `CORS_ALLOWLIST`
- Optional rate-limit overrides: `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_GENERAL_MAX`, `RATE_LIMIT_ADMIN_MAX`, `RATE_LIMIT_SENSITIVE_MAX`
- Destructive dev/demo script guards: `ALLOW_DESTRUCTIVE_DB_TESTS`, `RESET_CONFIRM_HOST`

## Database & Migration Order
1. Apply canonical base schema: `npm run db:schema` (`supabase/schema.sql`)
2. Run all canonical migrations in order (`npm run db:migrate` -> `scripts/db-run-all.mjs`):
   - `20261129090000_member3_enum_values.sql`
   - `20261129090500_member3_canonical_alignment.sql`
   - `20261129100000_recognition_rewards.sql`
   - `20261129100500_org_only_signup.sql`
   - `20261129101000_student_id_and_open_email_signup.sql`
   - `20261129101500_items_public_view_rewards.sql`
   - `20261129110000_photo_privacy_and_reveal.sql`
   - `20261205151000_remove_photo_blur_and_reveal.sql`
   - `20261205153000_db_login_wall_and_hardening.sql`
   - `20261205154000_revoke_item_secret_columns.sql`

## Deployment

- **Frontend**: Vercel (Vite static build at root — `VITE_BASE` stays unset so `vite.config.js` falls back to `base: '/'`; SPA rewrite configured in `vercel.json`). The previous GitHub Pages deployment is retired.
- **Backend API**: Render — `https://findmyitem-ffq4.onrender.com` (start command `node server/index.js`).
- **Database & Auth**: Supabase.

Required Vercel environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`,
`VITE_API_BASE_URL` (= `https://findmyitem-ffq4.onrender.com`), `VITE_DEMO_MODE=false`.
Optional: `VITE_SITE_URL` (must match the Vercel production domain if set),
`VITE_CAPTCHA_ENABLED`, `VITE_TURNSTILE_SITE_KEY` (public key only).
Set `CORS_ALLOWLIST` on Render to include the Vercel domain. See
**[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** for the full runbook (Render CORS,
Supabase auth URL/redirect configuration, preview deployments, testing, and
troubleshooting).

## Common Commands
- Start dev frontend + API server: `npm run dev:all`
- Lint & unit suite & build & secret scan: `npm run check` (`npm run lint:strict` for strict lint)
- SQL RPC tests: `npm run db:test`
- Real-Postgres integration tests: `REQUIRE_DB=1 npx vitest run tests/integration --testTimeout=30000`
- End-to-end API & RLS smoke test: `npm run smoke` (requires API server running)
- Seed demo dataset: `npm run seed:demo`
- Reset demo items/claims for rehearsal: `ALLOW_DESTRUCTIVE_DB_TESTS=1 npm run demo:reset`
- Wipe all throwaway DB & bucket data: `ALLOW_DESTRUCTIVE_DB_TESTS=1 RESET_CONFIRM_HOST=<db-host> npm run db:wipe`

## Security Design
1. **Fail-Closed React Login Wall**: All app routes except `/login`, `/register`, and `/reset-password` require an active session and loaded profile role; API `401` responses sign out and redirect to `/login`.
2. **Hardened Express API**: Every `/api` route requires a valid Bearer JWT verified with Supabase Auth and role-checked via `profiles.role`; includes `helmet`, strict `CORS_ALLOWLIST` (never `*`), per-route rate limiters (`600` general, `300` admin, `45` claims/handover), `100kb` JSON limit, and sanitized error handling.
3. **Database Least-Privilege & RLS**: `anon` and `PUBLIC` have zero table/view/sequence/function privileges in `public`; default privileges revoke future `anon` grants.
4. **Secret Isolation & Immutable Audit**: `hidden_details`, `private_details`, and `original_photo_path` column `SELECT` is revoked from `authenticated`/`anon` (`service_role` only; exposed to reporter/staff via `/api/items/:id/private-details`); `audit_logs` blocks `UPDATE`/`DELETE`/`TRUNCATE` via triggers.
5. **Uploads & Handover OTP**: Uploads accept JPEG/PNG/WebP up to 5 MB with random filenames and browser canvas EXIF/GPS stripping; handover OTPs are stored as `HMAC-SHA256` hashes with 3-attempt lockout and atomic `SECURITY DEFINER` state transitions.
