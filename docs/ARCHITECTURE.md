# System Architecture — FindMyItem

## 1. High-Level Architecture

FindMyItem consists of three distinct layers:

1. **Static Frontend SPA (GitHub Pages)**
   - Built with **React 18**, **Vite 5**, **Tailwind CSS**, and **React Router v6**.
   - Served under the repository subpath `/FindMyItem/` (`base: '/FindMyItem/'` in `vite.config.js`, `basename={import.meta.env.BASE_URL}` in `src/main.jsx`).
   - Uses `public/logo.png` (referenced via `${import.meta.env.BASE_URL}logo.png` and `%BASE_URL%logo.png`).
   - Communicates directly with Supabase (for auth, public views, item reporting, and client-side matching) and with the Express API (`src/lib/api.js`) for privileged claim, handover, inventory, and audit workflows.

2. **Backend API Server (Separate Node.js Host)**
   - Implemented in `server/index.js` using **Express 5**.
   - Verifies caller Bearer JWTs via `supabaseAuthVerifier.auth.getUser(token)` and fetches authoritative roles from `profiles` via `supabaseAdmin`.
   - Executes server-only services (`claimService`, `handoverService`, `inventoryService`, `auditService`) backed by `supabaseAdmin` (`SUPABASE_SERVICE_ROLE_KEY`), HMAC-SHA256 OTP hashing (`HANDOVER_OTP_PEPPER`), and Redis rate limiting (`src/lib/rateLimiter.js`, `src/lib/redis.js`).
   - **GitHub Pages cannot execute Node.js/Express**, so `server/index.js` must be hosted separately for production `/api/*` requests. Locally, Vite proxies `/api` to `http://localhost:3001` (`API_PROXY_TARGET`).

3. **Database & Authentication (Supabase)**
   - PostgreSQL schema defined in `supabase/schema.sql` plus migrations in `supabase/migrations/`.
   - Row-Level Security (RLS), column projections (`items_public_view`, `profiles_public_view`, `handovers_mine`), triggers (`handle_new_user`, `protect_profile_fields`, `claims_audit_submitted`), and `SECURITY DEFINER` RPCs (`approve_claim_atomically`, `resolve_admin_review_claim`, `issue_handover_otp_atomically`, `verify_handover_otp_atomically`, `update_inventory_status_atomically`, `expire_stale_handovers`).

---

## 2. Frontend Routing & Access Control (`src/App.jsx`)

`AuthProvider` (`src/contexts/AuthContext.jsx`) resolves both the Supabase session and the user's `profiles` row before setting `ready = true` (`loading = !ready`). `RequireRole` fails closed while `loading` is true, redirects unauthenticated users to `/login`, surfaces `profileError` if profile loading fails, and redirects unauthorized roles to `/unauthorized`.

### Implemented Routes
- **Public / Auth**: `/`, `/login`, `/register`, `/unauthorized`, `/browse`, `/item/:id`, `/report-lost`, `/report-found`, `/matches/:itemId`
- **Member (`member`, `custodian`, `admin`)**: `/member`, `/matches`, `/match-details/:lostItemId`, `/claim/:itemId`, `/my-reports`, `/my-claims`, `/notifications`, `/profile`, `/settings`
- **Custodian / Staff (`custodian`, `admin`)**: `/custodian` (redirects to `/custodian/handover`), `/custodian/inventory`, `/custodian/handover`
- **Admin (`admin`)**: `/admin`, `/admin/claims`, `/admin/inventory`, `/admin/audit`

### Placeholder Routes (Not Yet Implemented)
- `/custodian/incoming`, `/custodian/receive`, `/custodian/history`
- `/admin/reports`, `/admin/items`, `/admin/reconciliation`, `/admin/users`

---

## 3. End-to-End Data Flow

1. **Report Item**: User submits lost or found item via `ReportItemForm` -> `itemService` -> Supabase `items` table; `matchingAlgorithm.js` scores candidate matches.
2. **Submit Claim**: Claimant submits ownership verification answers via `ClaimForm` -> `POST /api/claims` -> `claimService.submitClaim` (rate-limited via Redis, audited via trigger).
3. **Review & Approve Claim**: Admin/Custodian reviews claim in `ClaimsManagement` -> `POST /api/admin/claims/:id/review` -> `approve_claim_atomically` RPC -> generates 6-digit OTP (stored only as HMAC-SHA256 hash).
4. **Handover & OTP Verification**: Custodian enters claimant's 6-digit OTP in `HandoverPanel` -> `POST /api/handover/verify` -> `verify_handover_otp_atomically` RPC -> marks handover `completed` and item `returned` atomically (or locks & escalates to `admin_review` after 3 failed attempts).
5. **Audit Trail**: Every claim submission, decision, handover event, and inventory status change is recorded in the append-only `audit_logs` table, viewable by Admins in `AuditLog`.
