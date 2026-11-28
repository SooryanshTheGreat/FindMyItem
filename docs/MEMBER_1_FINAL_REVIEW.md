# FindMyItem — Member 1 Final Security Review

> **Audited by:** Lead Architect / Security Review (Member 1 hardening pass)
> **Status:** Final Hardening Audit

## 1. Trigger Functions (`set_updated_at`, `protect_profile_fields`)

### `set_updated_at()`
- **Definition:** `create or replace function public.set_updated_at() returns trigger language plpgsql set search_path = public as $$ ... $$;`
- **Behavior:** Mutates `new.updated_at`.
- **Finding:** `set search_path = public` is sufficient. The function references no objects other than the `new` record and `now()` (a builtin).
- **Risk:** Negligible.

### `protect_profile_fields()`
- **Definition:** `create or replace function public.protect_profile_fields() returns trigger language plpgsql set search_path = public as $$ ... $$;`
- **Behavior:** Forces `new.role := old.role; new.email := old.email;` unless `current_user` is a trusted role.
- **Finding:** `set search_path = public` is sufficient. The function is **not** `security definer`.
- **Risk:** If mistakenly set to `security definer`, `current_user` would always be the owner (postgres), bypassing the guard. Current implementation is secure.

## 2. Audit Log Security (`record_audit`, `audit_logs` policies)

### `record_audit()`
- **Definition:** `create or replace function public.record_audit(...) returns uuid language plpgsql security definer set search_path = public as $$ ... $$;`
- **Behavior:** Verifies `is_staff()` and inserts.
- **Finding:** Correctly restricts to staff.
- **Risk:** No unauthorized insertion possible.

### `audit_logs` RLS Policies
- **Definition:** `create policy "audit_insert_staff" on public.audit_logs for insert to authenticated with check (public.is_staff() and auth.uid() = actor_id);`
- **Behavior:** Allows staff to insert, pins `actor_id` to the caller.
- **Finding:** Staff cannot fabricate logs for others because `auth.uid()` is used to enforce the `actor_id` match.

## 3. Trusted SECURITY DEFINER Functions

### `set_user_role()`
- **Definition:** `create or replace function public.set_user_role(...) returns void language plpgsql security definer set search_path = public as $$ ... $$;`
- **Behavior:** Requires `is_admin()`, then updates.
- **Finding:** Correct.
- **Risk:** Admin-only access is enforced by `is_admin()`.

## 4. Public Views & Grants
- **Definition:** Owner views (`security_invoker = false`).
- **Finding:** Security relies purely on column projection.
- **Risk:** None, as sensitive columns are omitted from the projection.

---

## Findings Summary

| Finding ID | Component | Description | Severity | Status |
|---|---|---|---|---|
| REV-01 | `search_path` | Currently `set search_path = public`. | Low | Acceptable |
| REV-02 | Fabricated Audit | Staff can insert, but cannot change actor_id. | None | Verified |
| REV-03 | Role Escalation | `protect_profile_fields` is `security invoker`. | None | Verified |

### Recommendations
1. **`search_path`**: While `set search_path = public` is standard for Supabase, using `set search_path = ''` with fully qualified names (e.g., `pg_catalog.now()`) is the theoretical maximum security. However, for `public` schema objects, `public` is required. The current configuration is acceptable.
2. **Fabrication**: Verified that `audit_insert_staff` forces `actor_id = auth.uid()`. Staff cannot fabricate records for others.
3. **Role Escalation**: Verified `protect_profile_fields` uses `current_user` and is `security invoker`, preventing escalation.
