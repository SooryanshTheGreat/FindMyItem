# FindMyItem — Supabase Setup Guide

Follow these steps once, on the shared Supabase project. Estimated time:
~15 minutes.

## 1. Create the project

1. Supabase → New project → give it a name, set a **strong database
   password**, pick the region closest to campus.
2. Wait for provisioning (1–2 min).

## 2. Apply the schema and seed

1. SQL Editor → New query → paste the entire contents of
   `supabase/schema.sql` → **Run**.
2. Repeat with `supabase/seed.sql` (order matters: schema first).
3. Spot check: Tables should show `profiles, items, matches, claims,
   handovers, audit_logs`; Functions show `is_admin, is_staff,
   set_user_role, verify_handover_code, record_audit`; Views show
   `items_public_view, profiles_public_view, handovers_mine`.

If the project is created with the new template, `pgcrypto` may already be
enabled; `seed.sql` handles both cases.

## 3. Authentication settings

Authentication → Providers → **Email**:
- Enable **Email**.
- Decide about **"Confirm email"**: for the hackathon demo, keep it
  OFF so sign-ups work instantly. (Seed users already have
  `email_confirmed_at` set, so it works either way.)
- "Disable signup" must stay **off** (Member demo).

Authentication → URL Configuration:
- **Site URL**: `http://localhost:5173` (dev) — add the Vercel URL
  (`https://<your-app>.vercel.app`) as well.
- **Redirect URLs**: add the same URLs. The password-reset flow
  (`resetPassword`) redirects back to `window.location.origin`, which
  only works if that origin is registered here.

## 4. Environment variables (frontend)

Project settings → API:
- **Project URL** → `VITE_SUPABASE_URL`
- **anon / public** key → `VITE_SUPABASE_ANON_KEY`

Locally:
```
copy .env.example .env
# edit .env and paste the two values
```
Deployed (Vercel → Settings → Environment Variables): set the same two
variables. `.env` is git-ignored and must never be committed.

> **The service-role key never enters this repository and never enters the
> browser.** Sensitive operations run inside Postgres as trusted
> `SECURITY DEFINER` functions (see `docs/DATABASE.md`), or in Edge
> Functions later if needed.

## 5. Verify the foundation

Run `npm run dev` and:
1. Sign up → a row appears in `profiles` with role `member`
   (auto-trigger `handle_new_user`).
2. Sign in with `admin@findmyitem.demo` / `demo1234`.
3. SQL Editor → `select id, email, role from profiles;` → all 5 seed
   accounts exist with the right roles.
4. As a **member** in the dashboard SQL editor:
   `select * from public.items_public_view;` works, and
   `select hidden_details from public.items;` returns nothing for
   non-owner rows (RLS).

## 6. Local development alternative (optional)

`supabase init && supabase start`, then `supabase db reset` applies
`supabase/schema.sql` + `supabase/seed.sql` to local Postgres, and
`npm run dev` with `VITE_SUPABASE_URL=http://localhost:54321` (local
REST) / the local anon key works too. Recommended only if the team is
comfortable with the Supabase CLI; the cloud project above is the demo
environment.
