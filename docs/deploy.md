# Find MY Item — Deployment Guide

## 1. Architecture Overview
- **Frontend**: Static React + Vite SPA (`dist/`) hosted on **Vercel** (`base: env.VITE_BASE || '/'` in `vite.config.js`; see `vercel.json` and `docs/DEPLOYMENT.md`). The previous GitHub Pages deployment (repo-subpath base, `404.html` fallback, `deploy.yml` Pages workflow) has been retired.
- **API Server**: Express 5 Node service (`server/index.js`, default port `3001`) hosted on Render, Railway, Fly.io, or a Node VM. Never deploy `SUPABASE_SERVICE_ROLE_KEY` into the frontend bundle (`npm run scan:secrets` enforces this).
- **Database & Storage**: Supabase Postgres (`supabase/schema.sql` + `npm run db:migrate`) and Supabase Storage (`item-images` bucket).

## 2. Environment Variables

### Frontend (build-time `VITE_*` only)
| Variable | Purpose |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Supabase public anon key (safe for browser; protected by login-only RLS) |
| `VITE_API_BASE_URL` | Hosted API base URL (= `https://findmyitem-ffq4.onrender.com`) |
| `VITE_DEMO_MODE` | `false` in production — disables the in-memory demo fallback |
| `VITE_SITE_URL` (optional) | Vercel production domain; if set, must match it. Used for auth email redirects |
| `VITE_CAPTCHA_ENABLED` (optional) | `true`/`false` (default `false`) — enables the Cloudflare Turnstile widget |
| `VITE_TURNSTILE_SITE_KEY` (optional) | Public Turnstile site key (safe for browser; never the secret key) |
| `VITE_BASE` | **Keep unset on Vercel** — Vite falls back to root `base: '/'`. Only set it for non-root hosts (e.g. `/FindMyItem/` on Pages) |

### Backend API Server (`server/index.js`)
| Variable | Purpose |
| --- | --- |
| `PORT` / `API_PORT` | HTTP listen port (default `3001`) |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_ANON_KEY` | Supabase anon key (used only to verify user Bearer JWTs) |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key (server-side only, never exposed to browser) |
| `CORS_ALLOWLIST` | Comma-separated exact allowed frontend origins (no `*`), e.g. `https://<your-vercel-domain>,http://localhost:5173,http://localhost:5174,http://localhost:4173` |
| `RATE_LIMIT_WINDOW_MS` | Optional rate-limit window in ms (default `900000` = 15 min) |
| `RATE_LIMIT_GENERAL_MAX` | Max general `/api` requests per window (default `600`) |
| `RATE_LIMIT_ADMIN_MAX` | Max `/api/admin` requests per window (default `300`) |
| `RATE_LIMIT_SENSITIVE_MAX` | Max `/api/claims` & `/api/handover/verify` requests per window (default `45`) |

## 3. CORS Allowlist Setup
`server/index.js` reads `CORS_ALLOWLIST` (or `CORS_ORIGIN` / `FRONTEND_ORIGIN`) as a comma-separated list of exact scheme+host origins (wildcard `*` is ignored/rejected). Set it on the Render service to your deployed frontend origin plus the local dev origins, e.g. `https://<your-vercel-domain>,http://localhost:5173,http://localhost:5174,http://localhost:4173` (full guidance in `docs/DEPLOYMENT.md` §3).

## 4. Supabase Auth Redirect URLs
In **Supabase Dashboard -> Authentication -> URL Configuration**:
- **Site URL**: Your deployed frontend URL (e.g., `https://<your-vercel-domain>/`).
- **Redirect URLs**: Add all valid login/reset/signup return URLs, including:
  - `https://<your-vercel-domain>/**`
  - `http://localhost:5173/**` (local development)

## 5. Pre-Deploy Build & Secret Check
```bash
npm run db:migrate
npm run check
```
`npm run check` runs ESLint (`--max-warnings 0`), Vitest unit tests, Vite production build, and `scripts/scan-dist-secrets.mjs` to guarantee no service-role keys exist in `dist/`.
