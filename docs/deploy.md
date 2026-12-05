# Find MY Item — Deployment Guide

## 1. Architecture Overview
- **Frontend**: Static React + Vite SPA (`dist/`) hosted on GitHub Pages, Vercel, Netlify, or Cloudflare Pages (`base: /FindMyItem/` in `vite.config.js`).
- **API Server**: Express 5 Node service (`server/index.js`, default port `3001`) hosted on Render, Railway, Fly.io, or a Node VM. Never deploy `SUPABASE_SERVICE_ROLE_KEY` into the frontend bundle (`npm run scan:secrets` enforces this).
- **Database & Storage**: Supabase Postgres (`supabase/schema.sql` + `npm run db:migrate`) and Supabase Storage (`item-images` bucket).

## 2. Environment Variables

### Frontend (build-time `VITE_*` only)
| Variable | Purpose |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Supabase public anon key (safe for browser; protected by login-only RLS) |
| `VITE_API_BASE_URL` | Hosted API base URL (e.g., `https://findmyitem-api.onrender.com`) |

### Backend API Server (`server/index.js`)
| Variable | Purpose |
| --- | --- |
| `PORT` / `API_PORT` | HTTP listen port (default `3001`) |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_ANON_KEY` | Supabase anon key (used only to verify user Bearer JWTs) |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key (server-side only, never exposed to browser) |
| `CORS_ALLOWLIST` | Comma-separated exact allowed frontend origins (no `*`), e.g. `https://sooryanshthegreat.github.io,https://findmyitem.example.com` |
| `RATE_LIMIT_WINDOW_MS` | Optional rate-limit window in ms (default `900000` = 15 min) |
| `RATE_LIMIT_GENERAL_MAX` | Max general `/api` requests per window (default `600`) |
| `RATE_LIMIT_ADMIN_MAX` | Max `/api/admin` requests per window (default `300`) |
| `RATE_LIMIT_SENSITIVE_MAX` | Max `/api/claims` & `/api/handover/verify` requests per window (default `45`) |

## 3. CORS Allowlist Setup
`server/index.js` reads `CORS_ALLOWLIST` (or `CORS_ORIGIN` / `FRONTEND_ORIGIN`) as a comma-separated list of exact scheme+host origins (wildcard `*` is ignored/rejected). Set it to your deployed frontend origin (for example `https://sooryanshthegreat.github.io`).

## 4. Supabase Auth Redirect URLs
In **Supabase Dashboard -> Authentication -> URL Configuration**:
- **Site URL**: Your deployed frontend URL (e.g., `https://sooryanshthegreat.github.io/FindMyItem/`).
- **Redirect URLs**: Add all valid login/reset/signup return URLs, including:
  - `https://sooryanshthegreat.github.io/FindMyItem/`
  - `https://sooryanshthegreat.github.io/FindMyItem/**`
  - `http://localhost:5173/FindMyItem/**` (local development)

## 5. Pre-Deploy Build & Secret Check
```bash
npm run db:migrate
npm run check
```
`npm run check` runs ESLint (`--max-warnings 0`), Vitest unit tests, Vite production build, and `scripts/scan-dist-secrets.mjs` to guarantee no service-role keys exist in `dist/`.
