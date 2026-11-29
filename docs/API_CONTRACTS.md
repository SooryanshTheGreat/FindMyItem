# API Contracts — FindMyItem

This document describes the actual Express API endpoints implemented in `server/index.js` and the client-side Supabase services in `src/services/`.

---

## 1. Authentication & Security Rules (`server/index.js`)

- Every protected `/api/*` route uses the `authenticate` middleware:
  - Extracts `Authorization: Bearer <access_token>`.
  - Verifies the JWT with `supabaseAuthVerifier.auth.getUser(token)` (anon client).
  - Loads the authoritative profile (`id, role, email, full_name`) from `profiles` via `supabaseAdmin`.
  - Attaches `req.auth = { userId, role, email, fullName }`.
- **Never** trust `claimantId`, `reviewerId`, `custodianId`, `actorId`, or `adminId` from `req.body` or `req.query`; `server/index.js` always injects `req.auth.userId`.
- `requireRole(allowedRoles)` enforces case-insensitive role membership (`MEMBER`, `CUSTODIAN`, `ADMIN`).
- Note: `src/lib/api.js` currently sends requests to `/api${path}` (proxied to `http://localhost:3001` in Vite dev). For production on GitHub Pages, `src/lib/api.js` / hosting configuration must target the separately hosted Express API origin.

---

## 2. Express API Routes (`server/index.js`)

| Method & Path | Auth / Role | Backing Handler / Service | Purpose |
| --- | --- | --- | --- |
| `GET /api/health` | Public | Inline | Health check (`{ ok: true }`) |
| `GET /api/auth/me` | Authenticated | Inline | Returns verified `req.auth` |
| `GET /api/items` | Authenticated | `supabaseAdmin` (`SAFE_ITEM_COLUMNS`) | Lists up to 100 items (`?type=`, `?mine=1`), never exposes `hidden_details` |
| `GET /api/items/:itemId/questions` | Authenticated | `claimService.getOwnershipQuestions` | Ownership verification prompts (without expected answers) |
| `GET /api/matches?lostItemId=` | Authenticated | `findMatches` (`src/lib/matching.js`) | Computes matches for a lost item against active found items |
| `POST /api/claims` | Authenticated | `claimService.submitClaim` | Submits claim (`itemId`, `answers`, `proofUrl`); Redis rate-limited |
| `GET /api/claims/mine` | Authenticated | `claimService.getClaimsByUser` | Lists claims belonging to `req.auth.userId` |
| `GET /api/admin/claims` | `ADMIN`, `CUSTODIAN` | `claimService.listClaims` | Lists claims (`?status=` filter) |
| `GET /api/admin/claims/:id` | `ADMIN`, `CUSTODIAN` | `claimService.getClaimById` + `validateOwnershipAnswers` | Claim details and ownership answer evaluation |
| `POST /api/admin/claims/:id/review` | `ADMIN`, `CUSTODIAN` | `claimService.reviewClaim` | Approves (`approve`) or rejects (`reject`) a claim with optional `remarks` |
| `POST /api/admin/claims/:id/resolve` | `ADMIN` only | `claimService.resolveAdminReviewClaim` | Resolves `admin_review` escalation (`action`, `remarks`) |
| `POST /api/handover/verify` | `CUSTODIAN`, `ADMIN` | `handoverService.verifyHandoverOtp` | Verifies 6-digit OTP (`claimId`, `otp`, `idVerified`, `remarks`) |
| `GET /api/admin/inventory` | `CUSTODIAN`, `ADMIN` | `inventoryService.listInventory` | Paginated inventory (`search`, `category`, `status`, `page`, `pageSize`) |
| `POST /api/admin/inventory/:id/status` | `CUSTODIAN`, `ADMIN` | `inventoryService.updateInventoryStatus` | Updates item inventory status (`status`, `remarks`, `transferDestination`) |
| `GET /api/admin/audit` | `ADMIN` only | `auditService.getAuditLogs` | Paginated audit logs (`page`, `pageSize`, `itemId`, `actionType`) |
| `GET /api/admin/dashboard` | `ADMIN`, `CUSTODIAN` | `inventoryService.getDashboardSummary` | Staff/admin dashboard summary metrics |

### Standard Error Status Mapping (`mapErrorStatus`)
- `400`: `VALIDATION_ERROR`, `OTP_INVALID`, `OTP_EXPIRED`, `ID_VERIFICATION_REQUIRED`
- `401`: Missing/empty/invalid Bearer token (`UNAUTHENTICATED`)
- `403`: `UNAUTHORIZED`
- `404`: `NOT_FOUND`
- `409`: `DUPLICATE_CLAIM`, `DUPLICATE_CONFLICT`, `INVALID_TRANSITION`
- `423`: `OTP_LOCKED`
- `429`: `RATE_LIMITED`
- `500`: `INTERNAL_ERROR`, `DATABASE_ERROR`

---

## 3. Direct Supabase Client Operations (Browser)

The frontend also calls Supabase directly (using the public `VITE_SUPABASE_ANON_KEY`, protected by RLS) for:
- **Auth & Profiles** (`src/services/authService.js`): `signUp`, `signIn`, `signOut`, `getSession`, `resetPassword`, `getProfile`, `updateProfile` (filtered to `SAFE_PROFILE_FIELDS`).
- **Items & Public Views** (`src/services/itemService.js`): Reading `items_public_view`, creating/updating own items.
- **Matching** (`src/services/matchingService.js`): Client-side/DB matching queries and status updates.
