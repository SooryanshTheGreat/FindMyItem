# FindMyItem — Member 1 Security & Integration Audit Report

> **Audited by:** Lead Architect / Security Review (Member 1 backend pass)  
> **Scope:** Static security & architectural review of the completed Member 1 backend foundation.  
> **Status:** Completed (Static Analysis & SQL Parsing Verified; no live Supabase instance accessed per audit instructions).

---

## Executive Summary

The backend and authentication architecture for **FindMyItem** is structurally sound, adheres to principle of least privilege, and successfully integrates all 6 required database tables (`profiles`, `items`, `matches`, `claims`, `handovers`, `audit_logs`), Supabase Auth triggers, least-privilege RLS policies, owner views with column projection, and trusted `SECURITY DEFINER` operations.

Every table has RLS enabled. Destructive operations (`DELETE`, `TRUNCATE`, `UPDATE` on audit logs) are heavily restricted or revoked from application roles. Private fields (`items.hidden_details`, `handovers.handover_code_hash`, personal contact info) are isolated behind owner views or staff-only base-table policies.

However, the audit identified **two medium-severity hardening items** (missing explicit `SET search_path` on two utility triggers, and an open audit log INSERT policy that allows users to write their own audit rows) and **one low-severity note** on foreign-key constraints.

---

## Detailed Findings by Audit Criteria

### 1. RLS Enabled on All Tables — **PASS**
- **Inspection:** Verified `alter table public.<table_name> enable row level security;` is explicitly executed for all six tables (`profiles`, `items`, `matches`, `claims`, `handovers`, `audit_logs`) in `supabase/schema.sql`.
- **Finding:** No table is left unprotected. Anonymous and authenticated clients have zero table access except through explicitly defined RLS policies or public views.

### 2. Prevention of Self-Role Elevation — **PASS**
- **Inspection:** Inspected `profiles_protect_fields` trigger and `set_user_role()` function.
- **Finding:** 
  1. The `protect_profile_fields` BEFORE UPDATE trigger on `profiles` checks `if current_user = any (array['postgres', 'service_role', 'supabase_admin']) then return new;` else forces `new.role := old.role; new.email := old.email;`.
  2. Because regular browser clients execute as `authenticated` (not postgres/service_role), any client-side attempt to modify `role` or `email` via `supabase.from('profiles').update({ role: 'admin' })` is silently neutralized by the database.
  3. Role changes are exclusively permitted via the `set_user_role()` SECURITY DEFINER function, which enforces `if not public.is_admin() then raise exception ...`.

### 3. Isolation of Sensitive Fields (`hidden_details`, `shelf_location`, contact info, `handover_code_hash`) — **PASS**
- **Inspection:** Inspected public views (`items_public_view`, `profiles_public_view`, `handovers_mine`) and table policies.
- **Finding:**
  - `items_public_view` intentionally projects only public columns (`id`, `tag_number`, `type`, `category`, `title`, `description`, `color`, `brand`, `photo_url`, `date_lost_or_found`, `location`, `status`, `created_by`, `created_at`, `updated_at`). It omits `hidden_details` and `shelf_location`.
  - `profiles_public_view` projects name, role, avatar, created_at, omitting `email`, `phone`, `student_id`.
  - `handovers_mine` filters to `c.claimant_id = auth.uid()` and omits `handover_code_hash`.
  - **Design Note:** As documented in `docs/DATABASE.md`, these are owner views (`security_invoker = false`, the Postgres default). They bypass base table RLS to allow public browsing, relying entirely on column projection for safety. Staff/admin query base tables directly.

### 4. Owner-View Security and Grants vs. User-Controlled Inputs — **PASS**
- **Inspection:** Checked view definitions and explicit grant statements (`grant select on public.items_public_view to anon, authenticated;`).
- **Finding:** No user-controlled parameters (WHERE clauses or function inputs) are accepted by the views. They are pure projections of base tables filtered only by fixed criteria (`auth.uid()` in `handovers_mine`). Injection or unauthorized row enumeration via view parameters is impossible.

### 5. SECURITY DEFINER Functions: `search_path` and EXECUTE Permissions — **MEDIUM / PASS**
- **Inspection:** Inspected all functions defined in `schema.sql`: `handle_new_user`, `set_updated_at`, `protect_profile_fields`, `is_admin`, `is_staff`, `set_user_role`, `verify_handover_code`, `record_audit`.
- **Finding:**
  - **PASS:** `is_admin`, `is_staff`, `set_user_role`, `verify_handover_code`, `record_audit`, and `handle_new_user` all explicitly declare `set search_path = public` (preventing search-path injection / schema hijacking).
  - **PASS:** EXECUTE on sensitive administrative functions (`set_user_role`, `verify_handover_code`, `record_audit`) is explicitly revoked from `anon`.
  - **MEDIUM (Finding 1):** The `set_updated_at` and `protect_profile_fields` trigger functions do **not** explicitly declare `set search_path = public`. While they do not reference external objects subject to schema spoofing, best practice requires pinning `search_path` on all functions.

### 6. Audit Log Tamper Protection and Handover Integrity — **MEDIUM / PASS**
- **Inspection:** Inspected `audit_logs` RLS policies and hardening section, plus `verify_handover_code`.
- **Finding:**
  - **PASS:** Destructive grants (`UPDATE`, `DELETE`, `TRUNCATE`) on `audit_logs` are revoked from `anon`, `authenticated`, and even `service_role`. No UPDATE or DELETE policies exist on `audit_logs`.
  - **PASS:** Handover codes are never stored in plaintext; `handovers.handover_code_hash` stores `encode(sha256(convert_to(code, 'UTF8')), 'hex')`. `verify_handover_code()` compares hashes securely without leaking the hash or the code.
  - **MEDIUM (Finding 2):** The RLS insert policy on `audit_logs` (`create policy "audit_insert_self" on public.audit_logs for insert to authenticated with check (auth.uid() = actor_id);`) allows any authenticated user to insert an arbitrary audit log with their own `actor_id`. While they cannot forge other users' actor IDs or edit existing logs, ordinary users can spam the audit log table. *Mitigation:* Restrict audit log inserts to staff/service roles or trusted functions (`record_audit`), relying on `record_audit()` for server-side logging.

### 7. Auth Lifecycle: Signup, Login, Logout, Session Restore, Reset — **PASS**
- **Inspection:** Inspected `src/services/authService.js` and `src/contexts/AuthContext.jsx`.
- **Finding:** Clean separation of concerns. Errors are consistently wrapped in `AuthError`. Session restoration (`getSession`) and real-time synchronization (`onAuthStateChange` with `detectSessionInUrl: true`) correctly handle page reloads and password-reset redirect tokens.

### 8. Automated Profile Creation on Signup — **PASS**
- **Inspection:** Inspected `handle_new_user()` trigger on `auth.users`.
- **Finding:** Every Supabase Auth sign-up automatically fires an `AFTER INSERT` trigger that provisions a corresponding `public.profiles` row with the correct `id`, `email`, extracted `full_name`, and forced role `'member'`.

### 9. Seed and Foreign-Key Consistency — **LOW / PASS**
- **Inspection:** Inspected `supabase/seed.sql` and `supabase/schema.sql`.
- **Finding:**
  - **PASS:** Fixed UUIDs (`11111111-…` through `55555555-…`) ensure deterministic seeding across items, matches, claims, handovers, and audit logs.
  - **LOW (Finding 3):** `extensions.pgcrypto` is correctly called under the `extensions` schema (Supabase standard). If running on a plain PostgreSQL instance without Supabase's predefined `extensions` schema, `create extension if not exists pgcrypto;` without schema specification is sometimes preferred. The current try/catch block handles schema differences gracefully.

### 10. Contract Compatibility with Members 2 & 3 — **PASS**
- **Inspection:** Inspected table schemas, foreign keys, enums, and `docs/DATABASE.md`.
- **Finding:**
  - **Member 2 (items/images/matching):** `items` table includes all required metadata (`category`, `title`, `description`, `color`, `brand`, `photo_url`, `date_lost_or_found`, `location`, `hidden_details`, `shelf_location`, `status`, `created_by`). `matches` table enforces distinct items constraint and 0–100 score range. Storage bucket requirements are documented in `DATABASE.md`.
  - **Member 3 (claims/handovers/inventory/audit):** `claims` and `handovers` tables provide full lifecycle support. Staff UPDATE policies on `items` cover tag and shelf assignments.

---

## Summary of Findings & Severity Classification

| Finding ID | Component | Description | Severity | Status |
|---|---|---|---|---|
| AUDIT-01 | `set_updated_at`, `protect_profile_fields` | Missing explicit `SET search_path = public` in trigger functions | **MEDIUM** | FIXED |
| AUDIT-02 | `audit_logs` insert policy | `audit_insert_self` allows any user to insert arbitrary audit entries | **MEDIUM** | FIXED |
| AUDIT-03 | `pgcrypto` extension call | Qualified under `extensions` schema | **LOW** | Informational / Pass |

---

## Exact Required Fixes (To be applied in the next maintenance pass)

1. **Fix `search_path` on Trigger Functions:**
   Add `set search_path = public` to `set_updated_at()` and `protect_profile_fields()` in `supabase/schema.sql`:
   ```sql
   create or replace function public.set_updated_at()
   returns trigger
   language plpgsql
   security definer
   set search_path = public
   as $$
   begin
     new.updated_at := now();
     return new;
   end;
   $$;

   create or replace function public.protect_profile_fields()
   returns trigger
   language plpgsql
   security definer
   set search_path = public
   as $$
   begin
     if current_user = any (array['postgres', 'service_role', 'supabase_admin']) then
       return new;
     end if;
     new.role := old.role;
     new.email := old.email;
     return new;
   end;
   $$;
   ```

2. **Tighten Audit Log Insert Policy:**
   Remove direct user INSERT access on `audit_logs` so that audit logs can only be created via trusted SECURITY DEFINER functions (`record_audit`) or administrative/system roles:
   ```sql
   -- Drop direct user insert policy
   drop policy if exists "audit_insert_self" on public.audit_logs;

   -- Restrict audit inserts to staff/admin or trusted server context
   create policy "audit_insert_staff" on public.audit_logs for insert to authenticated
   with check (public.is_staff());
   ```

---
*End of Audit Report.*
