# Deployment Guide — FindMyItem

## Deployment Architecture

FindMyItem is split into three parts:

| Component | Host | Purpose |
| --- | --- | --- |
| **Frontend SPA** | **GitHub Pages** | Serves static Vite build (`dist/`) at `https://sooryanshthegreat.github.io/FindMyItem/` |
| **Database & Auth** | **Supabase** | PostgreSQL, RLS, Auth, Storage, and `SECURITY DEFINER` RPCs |
| **Backend API** | **Separate Node.js Host** (e.g. Render, Railway, Fly.io) | Runs `server/index.js` (Express 5), `supabaseAdmin`, OTP hashing, and Redis rate limiting |

> **Important:** GitHub Pages is static hosting and **cannot execute Node.js/Express server code**. Features that call `/api/*` endpoints (claims submission/review, handover OTP verification, inventory management, admin dashboard summary, and audit logs) require `server/index.js` to be hosted on a separate Node.js platform.

---

## 1. GitHub Pages Frontend Configuration

The frontend is configured for the `/FindMyItem/` repository subpath:
- **Vite base path** (`vite.config.js`): `base: '/FindMyItem/'`
- **React Router basename** (`src/main.jsx`): `<BrowserRouter basename={import.meta.env.BASE_URL} ...>`
- **Logo & Favicon**:
  - Logo file lives at `public/logo.png` (copied to `dist/logo.png` on build).
  - `index.html` references `%BASE_URL%logo.png`.
  - React components reference `` `${import.meta.env.BASE_URL}logo.png` ``.
- **SPA Routing Fallback**:
  - `404.html` provides a fallback page for direct/refreshed nested routes on GitHub Pages.
- **GitHub Actions Workflow** (`.github/workflows/deploy.yml`):
  - Triggers on pushes to `main` (and `workflow_dispatch`).
  - Runs `npm ci`, `npm run lint`, `npm test`, `npm run build`, uploads `dist/`, and deploys via `actions/deploy-pages@v4`.

### Required GitHub Repository Settings
1. **Settings → Pages → Build and deployment → Source**: Select **GitHub Actions**.
2. **Settings → Secrets and variables → Actions**: Add the **public** frontend build variables:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - Do **not** add `SUPABASE_SERVICE_ROLE_KEY` or `HANDOVER_OTP_PEPPER` to frontend builds or expose them in `VITE_*` variables.

---

## 2. Supabase URL & Auth Redirect Configuration

In **Supabase Dashboard → Authentication → URL Configuration**:
- **Site URL**: `https://sooryanshthegreat.github.io/FindMyItem/` (or `http://localhost:5173/FindMyItem/` during local dev)
- **Redirect URLs**: Add all allowed origins:
  - `https://sooryanshthegreat.github.io/FindMyItem/**`
  - `http://localhost:5173/FindMyItem/**`
  - `http://localhost:4173/FindMyItem/**`

---

## 3. Separate Backend API Hosting (`server/index.js`)

Deploy `server/index.js` to a Node.js 20+ host with:
- **Start command**: `node server/index.js`
- **Health check**: `GET /api/health` → `{ "ok": true }`
- **Required backend environment variables**:
  - `SUPABASE_URL`
  - `SUPABASE_ANON_KEY` (used by `supabaseAuthVerifier` to validate caller JWTs)
  - `SUPABASE_SERVICE_ROLE_KEY` (used by `supabaseAdmin` — **server-only**)
  - `HANDOVER_OTP_PEPPER` (`>= 32` characters — **server-only**)
  - `PORT` (or `API_PORT`, defaults to `3001`)
  - Optional: `REDIS_URL`, `HANDOVER_OTP_TTL_HOURS`, `HANDOVER_OTP_HASH_VERSION`, `ALLOW_MANUAL_APPROVAL_FALLBACK=false`
- Note: `src/lib/api.js` currently fetches `/api${path}`. When hosting the Express backend on a different domain than GitHub Pages, configure `VITE_API_BASE_URL` in `src/lib/api.js` (and CORS in `server/index.js` for `https://sooryanshthegreat.github.io`).
