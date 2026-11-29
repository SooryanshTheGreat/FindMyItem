# FindMyItem — Campus Lost & Found Platform

FindMyItem is a full-stack campus lost-and-found web application that connects students and staff who lose belongings with finders and lost-and-found desk custodians, replacing ad-hoc messages and physical notice boards with a centralized, auditable workflow.

Production frontend URL: `https://sooryanshthegreat.github.io/FindMyItem/`

---

## Architecture Overview

FindMyItem uses a split static-frontend + API-backend + Supabase architecture:

- **Frontend (GitHub Pages)**: React 18, Vite 5, Tailwind CSS, React Router v6 (`basename={import.meta.env.BASE_URL}`), Lucide React, Recharts, and Sonner. Deployed as a static SPA under `/FindMyItem/` with `public/logo.png` and `404.html` fallback.
- **Database, Auth & Storage (Supabase)**: PostgreSQL with Row-Level Security (RLS), `SECURITY DEFINER` RPCs, Supabase Auth (email/password + JWT), and public/private views (`items_public_view`, `profiles_public_view`, `handovers_mine`).
- **Backend API (Separate Node.js / Express Host)**: `server/index.js` (Express 5) handles privileged server-side workflows using `supabaseAdmin` (`SUPABASE_SERVICE_ROLE_KEY`), HMAC-SHA256 handover OTP hashing (`HANDOVER_OTP_PEPPER`), and Redis-backed rate limiting (`ioredis`). **GitHub Pages only serves static frontend files and cannot run the Express server** — the Express API must be hosted separately (e.g., Render, Railway, Fly.io, or a VPS) for production API routes.

---

## User Roles & Implemented Workflows

| Role | Capabilities |
| --- | --- |
| **Member** (`member`) | Register/sign in, report lost or found items, browse public items, view weighted match suggestions, submit ownership claims with verification answers, track reports/claims, manage profile. |
| **Custodian** (`custodian`) | All Member capabilities + access staff inventory (`InventoryManagement`), update item custody/status, and verify 6-digit claimant handover OTPs (`HandoverPanel`). |
| **Admin** (`admin`) | All Custodian capabilities + view admin dashboard statistics (`AdminDashboard`), review/approve/reject claims and issue handover OTPs (`ClaimsManagement`), resolve `admin_review` escalations, and inspect append-only audit logs (`AuditLog`). |

### Core Implemented Workflows
1. **Authentication & Registration**: Email/password sign-up and sign-in via Supabase Auth (`src/services/authService.js`, `src/contexts/AuthContext.jsx`). Profiles are auto-created by the `handle_new_user` trigger with role `member`; `profiles.role` cannot be self-escalated.
2. **Lost & Found Reporting**: `ReportItemForm` validates and submits item reports (`src/services/itemService.js`) and triggers weighted similarity matching (`src/utils/matchingAlgorithm.js`).
3. **Matching Engine**: Weighted scoring across category (mandatory), title, color, brand, date, and location, with brand/category/date vetoes.
4. **Claims & Ownership Verification**: Members submit claims against found items; Admins/Custodians review answers and approve/reject via atomic SQL RPCs (`approve_claim_atomically`, `resolve_admin_review_claim`).
5. **Handover & OTP Verification**: Approving a claim generates a 6-digit OTP stored only as an HMAC-SHA256 hash (`HANDOVER_OTP_PEPPER`). Custodians verify the OTP and ID at handover (`verify_handover_otp_atomically`), transitioning the item to `returned` atomically.
6. **Audit Trail**: Append-only `audit_logs` table recording claim submissions, decisions, handover creations/verifications/failures, and item status changes.

---

## Tech Stack

- **Frontend**: React `^18.3.1`, Vite `^5.3.4`, React Router `^6.26.0`, Tailwind CSS `^3.4.6`, Lucide React, Recharts, Sonner
- **Backend**: Node.js 20+, Express `^5.3.0`, `ioredis` `^5.4.1`, `@supabase/supabase-js` `^2.45.0`
- **Database**: PostgreSQL (Supabase) with RLS, triggers, and `SECURITY DEFINER` RPCs
- **Testing & Quality**: Vitest `^2.1.9`, Testing Library, ESLint `^10.0.1`

---

## Repository Structure

```text
FindMyItem/
├── .github/workflows/
│   └── deploy.yml              # GitHub Actions workflow: lint, test, build, deploy dist/ to GitHub Pages
├── public/
│   └── logo.png                # Application logo & favicon (1024x1024 PNG)
├── server/
│   └── index.js                # Express 5 API server (/api/*) with JWT auth & RBAC
├── scripts/
│   ├── db-run.mjs              # Run SQL files against DATABASE_URL
│   ├── db-reset-dev.mjs        # Reset local/dev database
│   ├── seed-demo.mjs           # Seed demo accounts & items via Supabase Admin API
│   ├── scan-dist-secrets.mjs   # Verify no private secrets leaked into dist/
│   └── smoke.mjs               # End-to-end API smoke test
├── src/
│   ├── components/
│   │   ├── common/             # Button, Card, Input, Modal, Notification, StatusBadge, Table
│   │   ├── items/              # BrowseItemsPanel, ReportItemForm, SuggestedMatchesList
│   │   └── layout/             # AdminLayout, NavBar, Sidebar
│   ├── contexts/               # AuthContext, ThemeContext
│   ├── demo/                   # Opt-in in-memory demo store (only when VITE_DEMO_MODE=true)
│   ├── hooks/                  # useAuth, usePermissions
│   ├── jobs/                   # expireHandovers.js background job
│   ├── lib/                    # api.js, matching.js, rateLimiter.js, redis.js, supabase.js, supabaseAdmin.js
│   ├── pages/                  # LandingPage, LoginPage, MemberDashboard, AdminDashboard, ClaimsManagement,
│   │   │                       # ClaimForm, ClaimStatus, HandoverPanel, InventoryManagement, AuditLog,
│   │   │                       # MatchingResults, MatchDetails, MyReportsPage, NotificationsPage, ProfilePage
│   │   └── items/              # ItemDetailPage, ItemMatchesPage
│   ├── services/               # authService, itemService, matchingService, claimService,
│   │                           # handoverService, inventoryService, auditService, serviceUtils
│   ├── utils/                  # dbContract.js, matchingAlgorithm.js, index.js
│   ├── App.jsx                 # Route definitions & RequireRole guards
│   ├── index.css               # Tailwind & theme CSS variables
│   └── main.jsx                # React root & BrowserRouter (basename={import.meta.env.BASE_URL})
├── supabase/
│   ├── schema.sql              # Canonical database schema, views, triggers, RLS, RPCs
│   ├── seed.sql                # Seed accounts & sample database rows
│   ├── migrations/             # Incremental SQL migrations (enum values, canonical alignment)
│   └── tests/                  # SQL RPC verification tests
├── tests/                      # Unit, integration, e2e, and secret-scan tests
├── 404.html                    # GitHub Pages SPA fallback page
├── index.html                  # Vite HTML entry (%BASE_URL%logo.png favicon)
├── package.json                # Scripts and dependencies
├── vite.config.js              # Vite config (base: '/FindMyItem/', /api proxy)
└── .env.example                # Environment variable template
```

---

## Local Setup & Installation

### Prerequisites
- **Node.js** 20+ and **npm**
- A **Supabase** project (cloud or local Supabase CLI)
- Optional: **Redis** (for rate limiting; fails open with a warning in dev if unset)

### 1. Clone and Install Dependencies
```bash
git clone https://github.com/SooryanshTheGreat/FindMyItem.git
cd FindMyItem
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` (for Vite frontend) and/or `.env.local` (for Node.js backend/scripts):
```bash
cp .env.example .env
cp .env.example .env.local
```

**Frontend variables** (`.env`, safe for browser):
- `VITE_SUPABASE_URL` — Your Supabase project URL
- `VITE_SUPABASE_ANON_KEY` — Your Supabase anon/public key
- `VITE_API_BASE_URL` — Optional API base URL when pointing to a separately hosted Express server

**Backend-only variables** (`.env.local`, **never** expose to frontend):
- `SUPABASE_URL` — Your Supabase project URL
- `SUPABASE_SERVICE_ROLE_KEY` — Supabase service-role key (server-side only)
- `HANDOVER_OTP_PEPPER` — Secret pepper string (`>= 32` characters; server fails fast if missing/short)
- `DATABASE_URL` — PostgreSQL connection string (for `db:schema`, `db:migrate`, `db:test`)
- `REDIS_URL` — Optional Redis connection string for rate limiting

> **Important:** Missing `VITE_SUPABASE_URL` or `VITE_SUPABASE_ANON_KEY` will **not** silently switch the app into demo mode. Production builds throw a configuration error unless valid Supabase variables are provided.

### 3. Apply Database Schema & Migrations
```bash
npm run db:schema
npm run db:migrate
```
Optionally verify SQL RPCs and seed sample database rows:
```bash
npm run db:test
npm run seed:demo
```

### 4. Run Locally
- **Frontend only** (`http://localhost:5173/FindMyItem/`):
  ```bash
  npm run dev
  ```
- **Backend API only** (`http://localhost:3001`, requires `.env.local`):
  ```bash
  npm run dev:server
  ```
- **Frontend + Backend together**:
  ```bash
  npm run dev:all
  ```

### 5. Lint, Test, and Build
```bash
npm run lint          # ESLint (--max-warnings 0)
npm test              # Vitest unit tests
npm run build         # Production build into dist/
npm run preview       # Preview dist/ locally at http://localhost:4173/FindMyItem/
npm run scan:secrets  # Verify no private secrets exist in dist/
npm run check         # Runs lint + test + build + scan:secrets
```

---

## Deployment

- **Frontend**: Deployed to **GitHub Pages** at `https://sooryanshthegreat.github.io/FindMyItem/` via `.github/workflows/deploy.yml` with `base: '/FindMyItem/'`.
- **Backend**: Express API (`server/index.js`) must be deployed to a Node.js host (e.g., Render, Railway, Fly.io) with `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `HANDOVER_OTP_PEPPER` configured.
- See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for full GitHub Pages, Supabase Redirect URL, and backend hosting instructions.

---

## Documentation Index

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — System architecture, data flow, and route map
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — GitHub Pages + separate backend deployment guide
- [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md) — Supabase setup, migrations, and auth URL configuration
- [docs/API_CONTRACTS.md](docs/API_CONTRACTS.md) — Express `/api/*` endpoints and Supabase service boundaries
- [docs/DATABASE.md](docs/DATABASE.md) — Schema, views, triggers, RLS, and `SECURITY DEFINER` RPCs
- [docs/SECURITY.md](docs/SECURITY.md) — Secret handling, RBAC, RLS, OTP hashing, and rate limiting
- [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) — Functional requirements
