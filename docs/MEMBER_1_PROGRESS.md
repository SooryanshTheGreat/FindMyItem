# FindMyItem — Member 1 Progress (Database & Authentication)

Status: **foundation complete** (security hardening implemented).

## Delivered

### 1. Supabase configuration
- `src/lib/supabase.js` — anon-key-only client. Refuses to crash when
  `.env` is missing (boots with placeholders + `supabaseConfigured =
  false`, warns once). `detectSessionInUrl` handles the password-reset
  redirect flow.
- `.env.example` documents `VITE_SUPABASE_URL` /
  `VITE_SUPABASE_ANON_KEY`. The service-role key is never referenced
  anywhere in the repo.

### 2. Database schema — `supabase/schema.sql`
- Enums: `user_role`, `item_type`, `item_status`, `claim_status`,
  `handover_status`, `match_status` (all lowercase, documented).
- Tables: `profiles`, `items`, `matches`, `claims`, `handovers`,
  `audit_logs` — PKs, FKs, CHECKs, useful indexes, `timestamptz`
  timestamps, sane defaults.
- Triggers: `handle_new_user` (auto profile, role always `member`),
  `set_updated_at` (profiles/items/claims), `protect_profile_fields`
  (role + email locked for untrusted updates).
- Trusted functions: `is_admin()`, `is_staff()`, `set_user_role()`,
  `verify_handover_code()`, `record_audit()` — all `SECURITY DEFINER`,
  `search_path` pinned to `public`, guards inside, EXECUTE revoked from
  `anon` where appropriate.
- Views: `items_public_view`, `profiles_public_view`, `handovers_mine`
  (owner views, column-projection security — see docs/DATABASE.md).
- RLS enabled on **all six tables**; least-privilege policies per
  table; hardening section revokes destructive grants (audit logs even
  from `service_role`).

### 3. Seed — `supabase/seed.sql`
- 5 demo users (fixed UUIDs, confirmed email, password `demo1234` via
  pgcrypto `crypt`).
- 4 items, 1 confirmed match, 1 pending claim, 1 pending handover
  (code `DEMO-4471`, stored as SHA-256 hash), 3 audit rows.
- Re-runnable: every insert is `ON CONFLICT DO NOTHING` /
  `DO UPDATE` where reconciling.

### 4. Authentication (frontend)
- `src/services/authService.js` — signUp (sends `full_name` metadata),
  signIn, signOut, getSession (restore), resetPassword, getProfile,
  updateProfile (safe-fields filter), onAuthStateChange, `AuthError`.
- `src/contexts/AuthContext.jsx` — session restore + live sync,
  fail-closed `ready` gate, `refreshProfile`.
- `src/hooks/useAuth.js`, `src/hooks/usePermissions.js` — role ladder
  member < custodian < admin, `canAccess(role)`, fail-closed while
  profile unknown.
- `src/main.jsx` + `src/App.jsx` — minimal demo shell proving the whole
  auth foundation end-to-end.

### 5. Docs
- `docs/DATABASE.md` — the **shared contract** for Members 2 & 3.
- `docs/SUPABASE_SETUP.md` — project setup, SQL run order, auth
  settings, env vars, verification checklist.

## Known limitations / next steps
1. No live Supabase project has been executed yet — apply
   `schema.sql` + `seed.sql` per `docs/SUPABASE_SETUP.md` when a
   project URL is available; the security audit
   (`docs/MEMBER_1_SECURITY_AUDIT.md`) lists the exact fixes to apply
   in the same pass.
2. Storage bucket `item-photos` is Member 2's contract item.
3. Protected routes / dashboard UI belong to Members 2 & 3 — they build
   on `AuthProvider` + `usePermissions`.
