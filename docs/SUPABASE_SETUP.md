# FindMyItem — Supabase Setup Guide

Follow these steps to configure Supabase for local development and GitHub Pages production deployment.

---

## 1. Create the Supabase Project

1. In Supabase Dashboard → **New project**, choose a name, strong database password, and region.
2. Wait for provisioning to complete.

---

## 2. Apply Schema, Migrations, and Seed Data

You can apply SQL either via `npm` scripts (using `DATABASE_URL` in `.env.local`) or the Supabase SQL Editor:

### Option A: Using Project Scripts (Recommended)
Ensure `DATABASE_URL` is set in `.env.local`, then run:
```bash
npm run db:schema
npm run db:migrate
npm run db:test
```
Optionally seed sample users and items:
```bash
npm run seed:demo
```

### Option B: Using Supabase SQL Editor
Run these files in exact order:
1. `supabase/schema.sql`
2. `supabase/migrations/20261129090000_member3_enum_values.sql`
3. `supabase/migrations/20261129090500_member3_canonical_alignment.sql`
4. Optional sample data: `supabase/seed.sql` (creates 5 accounts with password `demo1234`: `ava.member@findmyitem.demo`, `custodian@findmyitem.demo`, `admin@findmyitem.demo`, `dev.student@findmyitem.demo`, `ezra.student@findmyitem.demo`)

---

## 3. Authentication Settings

In **Authentication → Providers → Email**:
- Ensure **Email** provider is enabled and **Disable signup** is off.
- Configure **Confirm email** as desired for your environment.

In **Authentication → URL Configuration**:
- **Site URL**:
  - Production: `https://sooryanshthegreat.github.io/FindMyItem/`
  - Local Dev: `http://localhost:5173/FindMyItem/`
- **Redirect URLs**: Add all of:
  - `https://sooryanshthegreat.github.io/FindMyItem/**`
  - `http://localhost:5173/FindMyItem/**`
  - `http://localhost:4173/FindMyItem/**`

---

## 4. Environment Variables

From **Project Settings → API**:
- **Project URL** → `VITE_SUPABASE_URL` (frontend) and `SUPABASE_URL` (backend)
- **anon / public** key → `VITE_SUPABASE_ANON_KEY` (frontend) and `SUPABASE_ANON_KEY` (backend)
- **service_role** key → `SUPABASE_SERVICE_ROLE_KEY` (**backend `.env.local` only — never in frontend or GitHub Pages**)

### Local Setup
```bash
cp .env.example .env
cp .env.example .env.local
```
Fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env`, and backend secrets (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `HANDOVER_OTP_PEPPER`, `DATABASE_URL`) in `.env.local`.

### Production (GitHub Pages)
In GitHub Repository → **Settings → Secrets and variables → Actions**, add:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

> **Never** put `SUPABASE_SERVICE_ROLE_KEY` or `HANDOVER_OTP_PEPPER` in `.env` or any `VITE_*` variable.
