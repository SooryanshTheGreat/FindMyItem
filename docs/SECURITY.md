# Security Documentation — FindMyItem

## 1. Key & Secret Boundaries

| Variable | Exposure | Purpose |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Public (browser) | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Public (browser) | Public anon key; all browser queries are constrained by PostgreSQL RLS |
| `SUPABASE_SERVICE_ROLE_KEY` | **Backend only** | Bypasses RLS inside `src/lib/supabaseAdmin.js` (`server/index.js` and admin scripts) |
| `HANDOVER_OTP_PEPPER` | **Backend only** | HMAC-SHA256 pepper (`>= 32` chars) for hashing 6-digit handover OTPs; server fails fast if missing/short |
| `HANDOVER_OTP_PEPPER_V<N>` | **Backend only** | Optional versioned peppers for zero-downtime key rotation |
| `DATABASE_URL` | **CLI/Admin only** | Direct Postgres connection for schema, migrations, and SQL tests |
| `REDIS_URL` | **Backend only** | Redis connection for distributed rate limiting |

- **Never** commit `.env` or `.env.local` (both are git-ignored).
- Run `npm run scan:secrets` (`scripts/scan-dist-secrets.mjs`) to verify no service-role keys or backend secrets are bundled into `dist/`.

---

## 2. Authentication & Authorization

- **Frontend (`src/contexts/AuthContext.jsx`, `src/App.jsx`)**:
  - `AuthContext` fails closed (`loading: true` until both session and `profiles` row are resolved).
  - `RequireRole` blocks access to `/member`, `/custodian/*`, and `/admin/*` routes until `ready` is true and the normalized role matches `allowedRoles`.
  - Missing Supabase configuration does **not** fall back to demo mode; production builds throw an error in `src/lib/supabase.js`.
- **Backend (`server/index.js`)**:
  - `authenticate` verifies the `Authorization: Bearer <token>` JWT via `supabaseAuthVerifier.auth.getUser(token)` and loads the user's role from `profiles` via `supabaseAdmin`.
  - `requireRole` enforces role checks per route; actor IDs are always derived from `req.auth.userId`, never from request body/query/params.

---

## 3. Database Security & RLS (`supabase/schema.sql`)

- **`profiles`**: Users can select/update only their own row (staff can select all). `profiles_protect_fields` trigger prevents users from modifying `role` or `email`. Role changes require `set_user_role()` (`admin` only).
- **`items` & `items_public_view`**: Public/member reads use `items_public_view` (omits `hidden_details` and `shelf_location`). Base `items` table restricts sensitive fields to owner and staff.
- **`claims`**: Unique partial index `claims_one_approved_per_item` prevents multiple approved claims on a single item.
- **`audit_logs`**: Append-only. `UPDATE` and `DELETE` are revoked from `anon`, `authenticated`, and `service_role`. Client `INSERT` is revoked; rows are written only by triggers and `SECURITY DEFINER` RPCs.

---

## 4. Handover OTP Security & Rate Limiting

- **OTP Hashing**: 6-digit OTPs are never stored or logged in plaintext; `handovers` stores only `HMAC-SHA256(otp, HANDOVER_OTP_PEPPER)` with `hash_version` and `expires_at` (`HANDOVER_OTP_TTL_HOURS`, default 48h).
- **Lockout & Escalation**: 3 failed OTP verification attempts lock the handover and escalate the claim to `admin_review`, requiring an Admin to resolve via `resolve_admin_review_claim`.
- **Redis Rate Limiting (`src/lib/rateLimiter.js`)**: Protects claim submissions (per user & per item) and OTP verification attempts (per custodian/claim & per IP). Defaults are configured in `.env.example` (`RATE_LIMIT_*`); fails open with a warning if Redis is unavailable.
