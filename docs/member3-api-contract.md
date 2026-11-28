# Member 3 Backend API Contract & Authentication Boundaries

> **Dependency note for the API/Integration team:**
> Member 3 services (`src/services/claimService.js`, `handoverService.js`, `inventoryService.js`, `auditService.js`) are **server-only Node.js modules** backed by `supabaseAdmin` (`service_role`). They must NEVER be imported directly by React/Vite client code.
>
> Because `supabaseAdmin` bypasses Supabase RLS, the HTTP API layer (Express/Fastify/Serverless handlers) **MUST verify the caller's Supabase JWT** on every request and inject the trusted actor UUID from `req.user.id` — **NEVER** accept actor IDs from `req.body`, `req.query`, or `req.params`.

---

## Mandatory JWT-Derived Identity Rule

| Parameter Name | Service Functions | Must Come From | NEVER Read From |
| --- | --- | --- | --- |
| `claimantId` | `submitClaim`, `getClaimsByUser` | Verified JWT (`req.user.id`) | `req.body.claimantId`, `req.params` |
| `reviewerId` | `reviewClaim`, `updateClaimStatus`, `validateOwnershipAnswers`, `getPendingClaims` | Verified JWT (`req.user.id`) | `req.body.reviewerId` |
| `generatedBy` | `generateHandoverOtp` | Verified JWT (`req.user.id`) | `req.body.generatedBy` |
| `custodianId` | `verifyHandoverOtp`, `recordHandover`, `receiveIntoCustody` | Verified JWT (`req.user.id`) | `req.body.custodianId` |
| `actorId` | `updateCustodyLocation`, `updateInventoryStatus`, `reconcileInventory` | Verified JWT (`req.user.id`) | `req.body.actorId` |
| `adminId` | `resolveAdminReviewClaim`, `getAuditLogs`, `getAuditLogsByItem`, `getAuditLogsByUser` | Verified JWT (`req.user.id`) | `req.body.adminId`, `req.query.adminId` |

*(Note: `updateCustodyLocation` has an optional `custodianId` target field for reassigning custody to another officer; the caller performing the change is `actorId` from JWT.)*

---

## Endpoint Mapping

### 1. Claims & Ownership Verification (`src/services/claimService.js`)

| HTTP Route | Service Function | Required Role(s) | JWT-Derived ID(s) | Notes |
| --- | --- | --- | --- | --- |
| `GET /api/items/:itemId/questions` | `getOwnershipQuestions(itemId)` | `MEMBER`, `CUSTODIAN`, `ADMIN` | — | Strips expected answers; safe prompts only |
| `POST /api/claims` | `submitClaim({ itemId, claimantId, answers, proofUrl })` | `MEMBER`, `CUSTODIAN`, `ADMIN` | `claimantId` | Redis rate-limited per user & item; DB prevents duplicates & terminal-item claims |
| `GET /api/claims/me` | `getClaimsByUser(claimantId)` | `MEMBER`, `CUSTODIAN`, `ADMIN` | `claimantId` | Claimant's own claims |
| `GET /api/claims/:claimId` | `getClaimById(claimId)` | Owner (`claim.claimant_id === req.user.id`) or `CUSTODIAN`, `ADMIN` | Enforce ownership in API handler | Never exposes `items.private_details` |
| `GET /api/items/:itemId/claims` | `getClaimsByItem(itemId)` | `CUSTODIAN`, `ADMIN` | — | Staff review list |
| `GET /api/claims/pending` | `getPendingClaims({ reviewerId, includeAdminReview, limit })` | `CUSTODIAN`, `ADMIN` | `reviewerId` | Review queue |
| `GET /api/claims/:claimId/validate` | `validateOwnershipAnswers(claimId, reviewerId)` | `CUSTODIAN`, `ADMIN` | `reviewerId` | Returns private answer evaluation score |
| `PATCH /api/claims/:claimId/status` | `updateClaimStatus({ claimId, newStatus, reviewerId, adminRemarks })` | `CUSTODIAN`, `ADMIN` (`ADMIN` only if `ADMIN_REVIEW`) | `reviewerId` | Prefer `reviewClaim` for approvals/rejections |
| `POST /api/claims/:claimId/review` | `reviewClaim({ claimId, reviewerId, decision, adminRemarks, autoGenerateOtp, rejectCompetingClaims })` | `CUSTODIAN`, `ADMIN` (`ADMIN` only if `ADMIN_REVIEW`) | `reviewerId` | Atomic SQL approval + OTP issuance; returns plaintext `otp` once |
| `POST /api/claims/:claimId/resolve-admin-review` | `resolveAdminReviewClaim({ claimId, adminId, action, remarks })` | `ADMIN` only | `adminId` | `REISSUE_OTP` or `REJECT_AND_RELEASE` |

### 2. Handover & OTP Verification (`src/services/handoverService.js`)

| HTTP Route | Service Function | Required Role(s) | JWT-Derived ID(s) | Notes |
| --- | --- | --- | --- | --- |
| `POST /api/handovers/otp` | `generateHandoverOtp({ claimId, generatedBy, expiresInHours })` | `CUSTODIAN`, `ADMIN` | `generatedBy` | Marks prior `ACTIVE` handovers `SUPERSEDED`; returns plaintext `otp` once |
| `POST /api/handovers/verify` | `verifyHandoverOtp({ claimId, otp, custodianId, idVerified, ipAddress, remarks })` | `CUSTODIAN`, `ADMIN` | `custodianId` (`ipAddress` from `req.ip`) | Atomic SQL verify; 3 failures lock OTP & escalate to `ADMIN_REVIEW` |
| `POST /api/handovers/record` | `recordHandover({ claimId, handoverId, custodianId, idVerified, remarks })` | `CUSTODIAN`, `ADMIN` | `custodianId` | Legacy/manual completion fallback |
| `GET /api/handovers/claim/:claimId` | `getHandoversByClaim(claimId)` | Claimant owner or `CUSTODIAN`, `ADMIN` | Enforce ownership in API handler | Never returns `handover_code_hash` |
| `GET /api/handovers/item/:itemId` | `getHandoversByItem(itemId)` | `CUSTODIAN`, `ADMIN` | — | Never returns `handover_code_hash` |

### 3. Inventory & Custody (`src/services/inventoryService.js`)

| HTTP Route | Service Function | Required Role(s) | JWT-Derived ID(s) | Notes |
| --- | --- | --- | --- | --- |
| `POST /api/inventory/:itemId/receive` | `receiveIntoCustody({ itemId, custodianId, shelfLocation, tagNumber, remarks })` | `CUSTODIAN`, `ADMIN` | `custodianId` | Sets status `IN_STOCK`, assigns tag & shelf |
| `PATCH /api/inventory/:itemId/custody` | `updateCustodyLocation({ itemId, actorId, shelfLocation, custodianId, tagNumber, remarks })` | `CUSTODIAN`, `ADMIN` | `actorId` | Reassigns shelf, tag, or officer |
| `PATCH /api/inventory/:itemId/status` | `updateInventoryStatus({ itemId, newStatus, actorId, remarks, transferDestination })` | `CUSTODIAN`, `ADMIN` | `actorId` | Atomic SQL transition; auto-rejects `PENDING`/`ADMIN_REVIEW` claims on `DISPOSED`/`TRANSFERRED` |
| `GET /api/inventory/in-stock` | `getExpectedInStockItems(filters)` | `CUSTODIAN`, `ADMIN` | — | Paginated (`count`, `page`, `pageSize`, `totalPages`) |
| `POST /api/inventory/reconcile` | `reconcileInventory({ actorId, scannedTagNumbers, scannedItemIds, remarks })` | `CUSTODIAN`, `ADMIN` | `actorId` | Balance equation + physical scan diff |

### 4. Audit Logs (`src/services/auditService.js`)

| HTTP Route | Service Function | Required Role(s) | JWT-Derived ID(s) | Notes |
| --- | --- | --- | --- | --- |
| `GET /api/audit/logs` | `getAuditLogs(filters)` | `ADMIN` only | `adminId` | Paginated, sorted newest-first |
| `GET /api/audit/items/:itemId` | `getAuditLogsByItem(itemId, adminId, pagination)` | `ADMIN` only | `adminId` | Item audit history |
| `GET /api/audit/users/:userId` | `getAuditLogsByUser(userId, adminId, pagination)` | `ADMIN` only | `adminId` | Actor audit history |

---

## Open Item: Plaintext Handover OTP Delivery & Pepper Rotation

- `reviewClaim`, `resolveAdminReviewClaim` (`REISSUE_OTP`), and `generateHandoverOtp` return `{ otp, expiresAt, hashVersion }` **exactly once** to the API caller and **never** store or log the plaintext OTP (`handovers` stores only `HMAC-SHA256(otp, HANDOVER_OTP_PEPPER)` alongside `hash_version` for zero-downtime pepper rotation via `HANDOVER_OTP_PEPPER_V<N>`).
- **Startup enforcement**: `src/services/handoverService.js` fails fast at module startup if `HANDOVER_OTP_PEPPER` is missing or shorter than 32 characters.
- **Open integration decision**: The API route handler (or notification microservice) must deliver `otp` directly to the **claimant's verified channel** (SMS via Twilio/MSG91, verified campus email via Nodemailer, or authenticated push/in-app session) and **must NOT return the plaintext `otp` in the Admin/Custodian's HTTP response** when an Admin approves a claim, so desk staff cannot read the claimant's OTP before handover.
