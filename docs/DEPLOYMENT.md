# Deployment Guide — FindMyItem

> **Migration note (2026-12):** The frontend moved from GitHub Pages to **Vercel**.
> The Express backend remains on **Render** (`https://findmyitem-ffq4.onrender.com`)
> and the database/auth remains on **Supabase**. The old GitHub Pages deployment
> (Pages-specific `VITE_BASE=/FindMyItem/`, `404.html` fallback, `deploy.yml` Pages
> workflow) has been retired.

## Deployment Architecture

| Component | Host | Purpose |
| --- | --- | --- |
| **Frontend SPA** | **Vercel** | Serves the static Vite build (`dist/`) at the root (`/`) of the Vercel domain |
| **Database & Auth** | **Supabase** | PostgreSQL, RLS, Auth, Storage, and `SECURITY DEFINER` RPCs |
| **Backend API** | **Render** (`https://findmyitem-ffq4.onrender.com`) | Runs `server/index.js` (Express 5), `supabaseAdmin`, OTP hashing, and Redis rate limiting |

Vercel hosts **only the static frontend**. Do **not** deploy the Express server or server
secrets to Vercel — `SUPABASE_SERVICE_ROLE_KEY` and `HANDOVER_OTP_PEPPER` are server-side
only and live on Render.

---

## 1. Vercel Frontend Configuration

The repository contains a `vercel.json` at the root that locks down the build settings:

| Setting | Value |
| --- | --- |
| Framework | `vite` (auto-detected from `vite.config.js`) |
| Install command | `npm ci` |
| Build command | `npm run build` |
| Output directory | `dist` |
| Root directory | repository root |
| SPA rewrites | `/(.*) → /index.html` (React Router deep links and refreshes) |

Key repo settings that make this work:
- **Vite base path** (`vite.config.js`): `base: env.VITE_BASE || '/'` — with `VITE_BASE`
  **unset on Vercel**, the SPA builds and serves at the root `/` (no repo subpath).
- **React Router** (`src/main.jsx`): `<BrowserRouter basename={import.meta.env.BASE_URL}>`.
  With `BASE_URL = '/'`, no subpath basename is in use.
- **Static assets**: `public/logo.png` is copied into `dist/` on build; `index.html` and
  components reference it via `BASE_URL`, so all assets resolve at the root on Vercel.
- **API calls**: `src/lib/api.js` uses `VITE_API_BASE_URL` to call the Render backend by
  absolute origin in production; in local dev it falls back to `/api/...` through the Vite
  dev proxy. No Vercel serverless functions are involved.
- **Optional features**: Cloudflare **Turnstile** captcha (`src/components/common/TurnstileWidget.jsx`,
  gated by `VITE_CAPTCHA_ENABLED` + `VITE_TURNSTILE_SITE_KEY`), optional demo mode
  (`VITE_DEMO_MODE`), and optional explicit auth redirect URL (`VITE_SITE_URL`).

### Importing the repository into Vercel (manual, one-time)
1. Open [vercel.com](https://vercel.com) → **Add New… → Project**.
2. Import the GitHub repository `SooryanshTheGreat/FindMyItem`.
3. Framework preset: **Vite** (values above are already pinned by `vercel.json` — verify
   they match the table).
4. Add the **production** environment variables from §2, then **Deploy**.
5. Enable **Preview Deployments** for pull requests (on by default with the GitHub
   integration) and connect the `main` branch to the **Production** environment.
6. Optionally attach a custom domain under **Settings → Domains**.

After the GitHub integration is connected, every push to `main` redeploys production and
every pull request gets an isolated preview URL — no GitHub Actions deployment is needed.
(The GitHub Actions `github-pages` deployment environment and Pages site settings can be
deleted from the repo once Vercel is confirmed working.)

## 2. Vercel Environment Variables

Configure these under **Project → Settings → Environment Variables** for **Production**
(and Preview/Development as needed):

### Required

| Variable | Value / where to get it | Purpose |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Supabase Dashboard → Settings → API → **Project URL** | Supabase client base URL (browser-safe) |
| `VITE_SUPABASE_ANON_KEY` | Supabase Dashboard → Settings → API → **anon / public key** | Browser auth + RLS-constrained reads (safe to expose) |
| `VITE_API_BASE_URL` | `https://findmyitem-ffq4.onrender.com` | The existing Render backend; `src/lib/api.js` calls `<origin>/api/...` |
| `VITE_DEMO_MODE` | `false` | Ensures demo mode is explicitly off; missing keys then fail loudly instead of silently falling back to the in-memory demo |

### Optional

| Variable | Value / where to get it | Notes |
| --- | --- | --- |
| `VITE_SITE_URL` | Your Vercel production domain, e.g. `https://<your-vercel-domain>/` | If configured it **must match the Vercel production domain**. Honored by `src/services/authService.js` for auth email redirects; when unset, redirects fall back to `window.location.origin` + `BASE_URL`. |
| `VITE_CAPTCHA_ENABLED` | `true` / `false` | Turns on the Cloudflare Turnstile bot-protection widget (default `false` — widget is disabled unless enabled). |
| `VITE_TURNSTILE_SITE_KEY` | Cloudflare Turnstile → your site key | **Public** key, safe for the browser. Required only when `VITE_CAPTCHA_ENABLED=true`. Never put the Turnstile *secret* key in any `VITE_*` variable. |

### Must stay unset on Vercel

| Variable | Why |
| --- | --- |
| `VITE_BASE` | The Vercel SPA is served at the root. Vite's `base: env.VITE_BASE \|\| '/'` therefore falls back to `/`. Setting it to `/FindMyItem/` (the old Pages value) would break asset paths on Vercel. |

### Security rules (enforced by `npm run scan:secrets` on every build)
- Never add `SUPABASE_SERVICE_ROLE_KEY` or any `VITE_*`-prefixed service-role/pepper variable to Vercel.
- Never add `HANDOVER_OTP_PEPPER` (Render-only, ≥ 32 chars).
- Never commit `.env` files; `.gitignore` already excludes them.

## 3. Render Backend CORS Configuration (manual)

`server/index.js` builds its CORS allowlist from env vars:

- `CORS_ALLOWLIST` (or `CORS_ORIGIN` / `FRONTEND_ORIGIN`): comma-separated **exact**
  `scheme://host` origins. Wildcard `*` is ignored. **If set, the whole allowlist comes
  from this variable — the built-in defaults are replaced, not extended.**
- Built-in defaults (used only when none of the env vars is set):
  `https://sooryanshthegreat.github.io`, `http://localhost:5173`, `http://localhost:5174`,
  `http://localhost:4173`.

### Required Render dashboard change
Once the Vercel production domain is known, set on the Render web service
(`findmyitem-ffq4`):

```
CORS_ALLOWLIST=https://<your-vercel-production-domain>,http://localhost:5173,http://localhost:5174,http://localhost:4173
```

- Keep the three `localhost` dev origins — local development must not break.
- Keep `https://sooryanshthegreat.github.io` in the list only until the old Pages site is
  decommissioned.
- **Vercel preview deployments** get a unique `*.vercel.app` subdomain per branch/PR.
  Each preview URL must be added to `CORS_ALLOWLIST` individually (CORS does not support
  wildcard subdomains here), or test previews via `npm run preview` (`http://localhost:4173`).
- After changing the env var, **redeploy** the Render service for it to take effect.

No code change to `server/index.js` is required or made for this migration.

## 4. Supabase Auth URL & Redirect Configuration (manual)

The frontend computes redirect targets from `VITE_SITE_URL` (when set) or otherwise
`window.location.origin + BASE_URL` for sign-up confirmation, password reset
(`resetPasswordForEmail`), and session restore (`detectSessionInUrl: true` in
`src/lib/supabase.js`). No code change is required, but the Supabase project must allow
the new origins:

In **Supabase Dashboard → Authentication → URL Configuration**:
- **Site URL**: `https://<your-vercel-production-domain>/` (replace the old
  `https://sooryanshthegreat.github.io/FindMyItem/`).
- **Redirect URLs**: add
  - `https://<your-vercel-production-domain>/**`
  - `http://localhost:5173/**` (local dev — keep)
  - `http://localhost:4173/**` (vite preview — keep)
- Remove the obsolete `https://sooryanshthegreat.github.io/FindMyItem/**` entry only after
  Vercel is confirmed live.
- **Database schema and migrations are unchanged** by this hosting migration.

## 5. GitHub Actions

- `.github/workflows/deploy.yml` (GitHub Pages deploy) has been **retired**.
- `.github/workflows/ci.yml` keeps all useful checks — `npm ci`, `npm run lint`,
  `npm test`, `npm run build` (with the `VITE_*` build variables), and
  `npm run scan:secrets` — running on pushes to `main`, pull requests, and manual
  dispatch. It does **not** deploy, and it intentionally does **not** set `VITE_BASE`.
- Frontend deployment is handled exclusively by the **Vercel GitHub integration**
  (production on `main`, previews on PRs).

## 6. Testing the Deployed Application

After a Vercel production deployment completes:
1. **SPA routing**: open a deep route directly (e.g. `/<domain>/browse` or an item URL)
   and refresh — the app should render, not a 404.
2. **Static assets**: the logo/favicon and hashed JS/CSS load (no `/FindMyItem/` 404s in
   the browser Network tab).
3. **Auth flow**: sign up / sign in / reset-password end-to-end; the confirmation and
   reset email links must land on the Vercel domain. If `VITE_CAPTCHA_ENABLED=true`, the
   Turnstile widget should appear on the login screen and verify.
4. **Backend calls**: exercise `/api/*` flows (claims, matches, handover) from the browser
   console — DevTools should show CORS success against `https://findmyitem-ffq4.onrender.com`.
   If the browser shows `403` CORS errors, the Render `CORS_ALLOWLIST` (§3) is missing the
   Vercel origin.
5. **Render health**: `GET https://findmyitem-ffq4.onrender.com/api/health` → `{ "ok": true }`.

## 7. Troubleshooting Common Failures

| Symptom | Likely cause / fix |
| --- | --- |
| Refreshing a nested route shows a 404 page | `vercel.json` missing from the repo root, or `rewrites` entry removed; redeploy. |
| Assets (logo, JS) 404, app shell is blank | `VITE_BASE` is set on Vercel (e.g. `/FindMyItem/`); leave it **unset** so the build is root-based, then redeploy. |
| `[FindMyItem] Supabase environment variables are not set` at load time | `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` not set in Vercel env vars, or set only for a different environment; add them and redeploy (Vite inlines `VITE_*` vars at build time). |
| API requests blocked with CORS 403 | Vercel origin not in Render `CORS_ALLOWLIST`; update the env var and redeploy the Render service. |
| Sign-up / reset email links fail or bounce | Vercel domain missing from Supabase → Authentication → URL Configuration (Site URL / Redirect URLs); or `VITE_SITE_URL` set to a value that does not match the actual domain. |
| Login works but API routes return "Cannot reach the server" | `VITE_API_BASE_URL` unset or wrong on Vercel; set it to `https://findmyitem-ffq4.onrender.com`. |
| Turnstile shows a config warning in the console | `VITE_CAPTCHA_ENABLED=true` but `VITE_TURNSTILE_SITE_KEY` missing; set the public site key (or disable CAPTCHA). |
| Preview deployment API calls blocked | Preview `*.vercel.app` subdomain not in `CORS_ALLOWLIST` (add it, or preview-test via `npm run preview`). |
| Free-tier Render cold starts (slow first request) | Expected on the free plan; the 12 s `REQUEST_TIMEOUT_MS` in `src/lib/api.js` may expire on the very first request — retry. |
| Build fails on secret scan | A service-role marker or live secret leaked into `dist/`; check which `VITE_*` variable contains a server secret and remove it. |
