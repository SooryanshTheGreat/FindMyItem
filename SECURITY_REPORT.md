# Security Audit Report — Find My Item

## Scope
Audited frontend (`src/`), Express API (`server/index.js`), services (`src/services/`), photo upload pipeline (`src/services/photoPipeline.js`), Supabase RLS/grants, `.gitignore`, dependencies (`npm audit --omit=dev`), and localhost API security probes (no live site testing).

---

## Findings & Fixes

| # | Severity | Finding | Status | Fix Applied |
|---|----------|---------|--------|-------------|
| 1 | **High** | **IDOR on `GET /api/matches?lostItemId=`**: Any authenticated member could pass another user's `lostItemId` and run matches against their lost report (verified: returned `HTTP 200`). | **Fixed** | Added ownership/staff authorization check in [server/index.js](server/index.js) (`!isStaff && lostItem.created_by !== req.auth.userId` -> `403`). |
| 2 | **High** | **`react-router` / `react-router-dom@6.26.0` advisories** (`npm audit --omit=dev`: 1 high, 1 moderate — open redirect via tab/backslash, ReDoS, SSR hydration). | **Mitigated / Manual** | Hardened `sanitizeReturnUrl` in [src/pages/LoginPage.jsx](src/pages/LoginPage.jsx) to reject ASCII control characters (`\t`, `\r`, `\n`). Upgrading to `react-router-dom@7.x` is a breaking change left for manual evaluation. |
| 3 | **Medium** | **Missing `trust proxy` for Vercel deployment**: Without `app.set('trust proxy', 1)`, `express-rate-limit` cannot distinguish client IPs behind Vercel's reverse proxy. | **Fixed** | Added `app.set('trust proxy', 1)` in [server/index.js](server/index.js). |
| 4 | **Medium** | **Unhandled `item_type` enum error (`HTTP 500`) on `GET /api/items?type=evil`**: Invalid `type` query param hit Postgres and returned `500 DATABASE_ERROR`. | **Fixed** | Validated `req.query.type` against `['lost', 'found']` in [server/index.js](server/index.js) (`400 VALIDATION_ERROR`). |
| 5 | **Low** | **Missing UUID & path-traversal pre-validation**: `:itemId`, `lostItemId`, and `evidence-url?path=` were passed to Postgres/Storage without upfront format/traversal checks. | **Fixed** | Added `validateUuid` on `/api/items/:itemId`, `/api/items/:itemId/private-details`, `/api/matches`, and `..`/leading-`/` rejection on `/api/admin/evidence-url` in [server/index.js](server/index.js). |

---

## Verified Controls (Already Strong)
- **Secrets & Git**: `.env` and `.env.local` are in `.gitignore`; `scan:secrets` (`npm run scan:secrets`) confirms zero `SERVICE_ROLE` or secret markers in `dist/`; `supabaseAdmin.js` and `HANDOVER_OTP_PEPPER` are server-only.
- **API Auth & Hardening**: All `/api/*` routes (except `/api/health`) require a verified Supabase Bearer JWT (`401` without token); admin/staff routes enforce DB role (`403` for members); `helmet()`, `cors()` with explicit `ALLOWED_ORIGINS` allowlist, `express.json({ limit: '100kb' })`, and `express-rate-limit` are active.
- **Image Uploads**: [src/services/photoPipeline.js](src/services/photoPipeline.js) enforces 4 MB max, magic-byte inspection (JPEG/PNG/WebP only), EXIF/GPS stripping via `sharp`, and UUID object keys.
- **Supabase RLS & Grants**: All 14 `public` tables have `rowsecurity = true`; `anon` and `public` have zero table privileges.

---

## Localhost Probe & Test Results (After Fixes)
- `no-token /items`: `HTTP 401`
- `member->admin /admin/claims`: `HTTP 403`
- `IDOR /matches?lostItemId=otherUser`: `HTTP 403` *(previously `HTTP 200`)*
- `bad enum /items?type=evil`: `HTTP 400` *(previously `HTTP 500`)*
- `malformed UUID /items/not-a-uuid`: `HTTP 400`
- `path traversal /admin/evidence-url?path=../secret`: `HTTP 400`
- `oversized JSON (>100kb) /claims`: `HTTP 413`
- `malformed upload bytes /uploads/item-photo`: `HTTP 400`

---

## Manual Actions Required
1. **Supabase Dashboard**: Enable Cloudflare Turnstile CAPTCHA protection (Authentication -> Bot and Abuse Protection) and set `VITE_CAPTCHA_ENABLED=true` + `VITE_TURNSTILE_SITE_KEY` (frontend) and the Turnstile Secret Key in Supabase only (never in `VITE_*` or Git).
2. **Vercel / Backend Environment**: Set `CORS_ALLOWLIST` (or `CORS_ORIGIN`) to your exact production frontend origin, configure `REDIS_URL` so rate limiting is shared across serverless instances instead of failing open in memory, and ensure `SUPABASE_SERVICE_ROLE_KEY` and `HANDOVER_OTP_PEPPER` (>= 32 chars) are set only in server env vars.
3. **GitHub Actions**: Move/confirm `VITE_*` build values under **Settings -> Secrets and variables -> Actions -> Variables** (keeping backend secrets out of `VITE_*`).
4. **Dependency Upgrade (Optional)**: Plan a future upgrade of `react-router-dom` from `6.26.0` to `7.18.7+` (`npm audit fix --force` is a breaking major upgrade).
