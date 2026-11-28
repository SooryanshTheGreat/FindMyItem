# FindMyItem — Member 1 Deployment Checklist (Final Privilege Corrections Applied)

> **Status:** **APPLIED** — all privilege corrections are folded into
> [`supabase/schema.sql`](../supabase/schema.sql) (single source of truth for
> fresh database setup). The seed mismatch is fixed in
> [`supabase/seed.sql`](../supabase/seed.sql).
> **No live Supabase instance was accessed** by this agent — nothing here
> claims live-verified security. §5's live checks are MANDATORY before
> go-live; static parsing (pgsql-parser) + `npm run build` passing is
> **not** evidence of production security.

---

## 1. Verified findings (all now fixed)

| ID | Area | Severity | Fix location | Status |
|---|---|---|---|---|
| F-1 | Functions: only `REVOKE ... FROM PUBLIC` existed. Supabase default privileges may carry **separate direct grants** to `anon` / `authenticated` / `service_role` that a PUBLIC-only revoke does **not** remove. | MEDIUM | `schema.sql` §7c | **FIXED** — every revoke now names `public, anon, authenticated, service_role` explicitly. |
| F-2 | Audit integrity: direct `audit_logs` INSERT was client-reachable; staff could fabricate arbitrary self-attributed events. | MEDIUM | `schema.sql` §4d, §6, §7a | **FIXED** — no INSERT policy, table INSERT revoked from all client roles, `record_audit()` staff-guarded + allowlist-enforced (`public.audit_event_types`). |
| F-3 | `service_role` documentation: prior docs claimed `service_role` executes functions "via owner" / role membership. **Incorrect model:** function EXECUTE is a separate ACL, not implied by BYPASSRLS or ownership. | Documentation | This checklist §6, `schema.sql` §7c comment | **CORRECTED** — `service_role` receives **no** function EXECUTE grants (reason in §6). |
| F-4 | Seed vocabulary mismatch: `seed.sql` demo audit row used `'item_received'`, which is NOT in the `audit_event_types` allowlist (`'item_received_in_custody'`). Seed succeeds (runs as owner, bypasses RPC validation) but desynchronises the audit vocabulary. | LOW | `seed.sql` line 150 | **FIXED** — now `'item_received_in_custody'`. |
| F-5 | Public views / profile trigger | — | §C/§D of prior reviews | **CONFIRMED SAFE** (owner views + column projection; `protect_profile_fields()` stays SECURITY INVOKER). No changes. |

Reference: detailed static analysis in `MEMBER_1_FINAL_PRIVILEGE_AUDIT.md`.

---

## 2. SQL changes in this pass

### 2.1 `supabase/schema.sql` §7 (single block, no duplicates, idempotent)

**Added/changed revokes (functions — all 8, exact signatures):**

```sql
revoke execute on function public.handle_new_user()                      from public, anon, authenticated, service_role;
revoke execute on function public.set_updated_at()                       from public, anon, authenticated, service_role;
revoke execute on function public.protect_profile_fields()               from public, anon, authenticated, service_role;
revoke execute on function public.is_admin()                             from public, anon, authenticated, service_role;
revoke execute on function public.is_staff()                             from public, anon, authenticated, service_role;
revoke execute on function public.set_user_role(uuid, public.user_role)  from public, anon, authenticated, service_role;
revoke execute on function public.verify_handover_code(uuid, text)       from public, anon, authenticated, service_role;
revoke execute on function public.record_audit(text, text, uuid, jsonb)  from public, anon, authenticated, service_role;
```

**Unchanged (already correct):**

```sql
revoke update, delete, truncate on public.audit_logs from anon, authenticated, service_role;
revoke insert on public.audit_logs from public, anon, authenticated;
revoke delete on public.items     from anon, authenticated;
revoke delete on public.matches   from anon, authenticated;
revoke delete on public.claims    from anon, authenticated;
revoke delete on public.handovers from anon, authenticated;
```

**Changed table revoke (added `service_role` — it needs no allowlist access):**

```sql
revoke all on public.audit_event_types from public, anon, authenticated, service_role;
```

**Grants (authenticated only; identical set as before, now AFTER the explicit
role-level revokes so they are the only remaining execute rights):**

```sql
grant execute on function public.is_admin()                             to authenticated;
grant execute on function public.is_staff()                              to authenticated;
grant execute on function public.set_user_role(uuid, public.user_role)  to authenticated;
grant execute on function public.verify_handover_code(uuid, text)       to authenticated;
grant execute on function public.record_audit(text, text, uuid, jsonb)  to authenticated;
```

**Removed:** the old `from public`-only revoke lines and the incorrect
"service_role keeps EXECUTE via its postgres role membership" comment.

### 2.2 `supabase/seed.sql` (1 line)

```diff
- '22222222-2222-2222-2222-222222222222', 'item_received', 'item',
+ '22222222-2222-2222-2222-222222222222', 'item_received_in_custody', 'item',
```

**Source reference check (requirement: verify before changing):**
- `supabase/seed.sql:150` — the only occurrence of `'item_received'`; now fixed.
- `src/` tree: **no** references to `item_received` anywhere.
- The only other app audit reference, `src/services/itemService.jsx:120`
  (`action: 'claim_submitted'` inside the 4 draft `audit_logs` inserts), uses
  an allowlisted string but targets nonexistent columns, so it already fails
  at PostgREST column validation. Left untouched (out of scope; Member 2/3
  must move those writes to `rpc('record_audit')`).

---

## 3. Function privilege matrix (target state)

Owner of all 8 functions: the role that runs `schema.sql` in the SQL editor
(`postgres` / `supabase_admin`) — verify live (§5-T7).
Superuser owners (`postgres`, `supabase_admin`) always can execute their own
objects regardless of ACL.

| Function | PUBLIC | anon | authenticated | service_role | Effective control |
|---|---|---|---|---|---|
| `handle_new_user()` | **revoked** | **no** | **no** | **no** | Fires from the `auth.users` trigger only (trigger firing performs no EXECUTE check; the function is `SECURITY DEFINER` and runs as owner). |
| `set_updated_at()` | **revoked** | **no** | **no** | **no** | Fires from 3 `before update` triggers only; SECURITY INVOKER. |
| `protect_profile_fields()` | **revoked** | **no** | **no** | **no** | Fires from the profiles trigger only; SECURITY INVOKER by design (role/email lock depends on `current_user`). |
| `is_admin()` | **revoked** | **no** | **granted** | **no** | Required inside RLS policy expressions (they evaluate as the calling role). |
| `is_staff()` | **revoked** | **no** | **granted** | **no** | Same as `is_admin()`. |
| `set_user_role(uuid, public.user_role)` | **revoked** | **no** | **granted** | **no** | RPC; internal `is_admin()` guard; writes its own `role_changed` audit row. |
| `verify_handover_code(uuid, text)` | **revoked** | **no** | **granted** | **no** | RPC; internal `is_staff()` guard; hash-only compare. |
| `record_audit(text, text, uuid, jsonb)` | **revoked** | **no** | **granted** | **no** | RPC; `is_staff()` guard + non-empty args + `auth.uid()` pinning + `audit_event_types` allowlist. |

Notes:
- "no" = revoked from that role; Supabase default direct grants are removed
  by the explicit revokes, not merely by the PUBLIC revoke.
- `authenticated` EXECUTE on the 5 RPCs/helpers is the **only** client
  execute surface; every one has an internal role guard as second line of
  defence.
- `anon` has zero execute rights on any of the 8 functions.

---

## 4. Table privilege matrix (target state)

Supabase default privileges grant ALL on new public-schema tables to
`anon` / `authenticated` / `service_role`; §7 trims that. Tables **not**
listed below keep the default grants (that is the app's working model —
Member 1's RLS policies gate the behaviour).

| Table | anon | authenticated | service_role | RLS |
|---|---|---|---|---|
| `audit_logs` | SELECT **kept** but 0 rows (no anon policy); INSERT **revoked** (also from PUBLIC); UPDATE/DELETE/TRUNCATE **revoked** | SELECT kept, admin-only policy (`audit_select_admin`); INSERT **revoked** (no INSERT policy exists at all); UPDATE/DELETE/TRUNCATE **revoked** | SELECT+INSERT **kept** (trusted backend writer; bypasses RLS); UPDATE/DELETE/TRUNCATE **revoked** | enabled, append-only, no INSERT/UPDATE/DELETE policy |
| `audit_event_types` | **ALL revoked** (from PUBLIC, anon) | **ALL revoked** | **ALL revoked** | enabled, **zero policies** — readable only by owner `postgres` (i.e. `record_audit()`/`set_user_role()` definer bodies and trusted backend) |
| `items` | default grants kept; DELETE **revoked** | default grants kept; DELETE **revoked** (admin deletes go via `items_delete_admin` RLS policy as authenticated… see note) | default grants kept | enabled |
| `matches`, `claims`, `handovers` | default grants kept; DELETE **revoked** | default grants kept; DELETE **revoked** | default grants kept | enabled |
| `profiles` | default grants kept | default grants kept | default grants kept | enabled; `protect_profile_fields` trigger locks role/email for untrusted callers |

> **Note on `items`/`matches` DELETE:** revoking the direct DELETE grant from
> `authenticated` means the `items_delete_admin` / `matches_delete_admin` RLS
> policies can no longer authorise admin deletes **through the API** (a
> permission check runs before RLS; without the grant the policy is never
> reached). This is consistent with the current application: `src/`
> contains **no** `.delete()` calls on items/matches. Admin deletion is a
> trusted backend operation (`service_role`/SQL editor) only. If an
> in-app admin delete feature is added later, restore
> `grant delete on public.items, public.matches to authenticated;` and let
> the admin policy gate it — and live-test that path.

---

## 5. Live verification (MANDATORY — not yet performed)

Run against the deployed project after `schema.sql` + `seed.sql`.

### T1–T6 behavioural tests

| # | As | Action | Expected result |
|---|---|---|---|
| T1 | `anon` | `rpc('record_audit', …)`, `rpc('set_user_role', …)`, `rpc('verify_handover_code', …)` | 403 "permission denied for function" (no anon grant) |
| T2 | demo member (`4444…`) | `update profiles set role='admin' where id=<self>` | 200 but role stays `'member'` (trigger reset); same for `email` |
| T3 | demo member | `rpc('record_audit', {p_action:'item_received_in_custody', p_entity_type:'item', p_entity_id:<uuid>})` | exception "record_audit() is restricted to staff" |
| T4 | demo custodian (`2222…`) | `rpc('record_audit', {p_action:'hacker_event', …})` | exception "unknown event type (hacker_event / …)" |
| T5 | demo custodian | `rpc('record_audit', {p_action:'item_received_in_custody', p_entity_type:'item', p_entity_id:<uuid>})` | success; row's `actor_id` = custodian uuid |
| T6 | demo admin (`3333…`) | `rpc('set_user_role', {target_id: member, new_role:'custodian'})`; then admin `delete from items where id=…` | profile updated + `role_changed` audit row; **admin DELETE behaviour (see §4 note)** |
| T7 | demo member/custodian | direct `insert into audit_logs …` | 403 — no INSERT grant, no INSERT policy |
| T8 | `service_role` (local terminal only) | direct `insert into audit_logs …` | success (trusted path); `update`/`delete` on audit_logs → denied |
| T9 | fresh email signup via auth API | wait, then check | a `profiles` row with `role='member'` exists (trigger fired **after** all PUBLIC/role revokes) |

### T10–T12 privilege queries (run in the SQL editor as superuser)

```sql
-- T10: effective EXECUTE per role (expected: anon=NO for all 8;
-- authenticated=YES exactly for is_admin, is_staff, set_user_role,
-- verify_handover_code, record_audit; service_role=NO for all 8;
-- postgres/supabase_admin owner: has_function_privilege returns true for
-- owners regardless of ACL).
select p.proname,
  has_function_privilege('anon',          p.oid, 'execute') as anon,
  has_function_privilege('authenticated', p.oid, 'execute') as authed,
  has_function_privilege('service_role',  p.oid, 'execute') as service
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('handle_new_user','set_updated_at','protect_profile_fields',
                   'is_admin','is_staff','set_user_role','verify_handover_code','record_audit');

-- T11: raw ACLs — proves whether Supabase left direct role grants that a
-- PUBLIC-only revoke would have missed. Expect ONLY owner entries plus
-- 'authenticated' on the 5 granted functions; no anon/service_role entries.
select p.proname, coalesce(p.proacl,
       acldefault('f', p.proowner)) as acl
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('handle_new_user','set_updated_at','protect_profile_fields',
                   'is_admin','is_staff','set_user_role','verify_handover_code','record_audit');

-- T12: table ACLs + key effective privileges.
select c.relname, coalesce(c.relacl, acldefault('r', c.relowner)) as acl
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('audit_logs','audit_event_types','items','matches','claims','handovers','profiles');

select has_table_privilege('anon',          'public.audit_logs', 'insert')  as anon_ins,
       has_table_privilege('authenticated', 'public.audit_logs', 'insert')  as auth_ins,
       has_table_privilege('service_role',  'public.audit_logs', 'insert')  as svc_ins,
       has_table_privilege('service_role',  'public.audit_event_types', 'select') as svc_allowlist
;
-- expected: anon_ins=false, auth_ins=false, svc_ins=true, svc_allowlist=false

-- T12b: aclexplode view of the audit ACLs (grantee-by-grantee detail):
select c.relname, grantee_role.rolname, acl.privilege_type, acl.is_grantable
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
cross join lateral aclexplode(
       coalesce(c.relacl, acldefault('r', c.relowner))) acl
left join pg_roles grantee_role on grantee_role.oid = acl.grantee
where n.nspname = 'public'
  and c.relname in ('audit_logs','audit_event_types')
order by c.relname, grantee_role.rolname;
```

### Go/No-Go rule

The schema is **not** production-secure until T1–T9 all show the expected
results AND T10–T12b match the §3/§4 matrices. Static inspection and the
SQL parser are explicitly **not** sufficient evidence.

---

## 6. Backend RPC requirements (documented, no grants given)

**No `service_role` EXECUTE grant is justified today:**
- PostgREST RPC calls execute as `anon` or `authenticated` — never as
  `service_role` — so granting it would only widen the server-side surface.
- `record_audit()`, `set_user_role()` and `verify_handover_code()` all
  authorise via `auth.uid()` (the JWT `sub` claim), which is **null** for
  `service_role` requests; a service-role caller would be rejected by their
  internal guards anyway.
- Legitimate backend audit writes use **direct table access** as
  `service_role`/`postgres` (keeps SELECT+INSERT on `audit_logs` per §4) or
  run through the SQL editor — no function EXECUTE involved.
- BYPASSRLS and object ownership do **not** imply function EXECUTE; the
  earlier "via owner / role membership" explanation was wrong and is
  corrected everywhere.

**If a future Edge Function must call an RPC:** add
`grant execute on function <fn> to service_role;` in `schema.sql` §7 AND
either extend the function's guard (e.g. accept a service-role principal)
or wrap the operation in a dedicated `SECURITY DEFINER` helper with
`auth.uid()`-free authorisation. Document the change in this file.

---

## 7. Modified files (this pass)

1. `supabase/schema.sql` — §7 hardened (role-level revokes; allowlist revoke
   extended to `service_role`; grants unchanged in set, reordered after
   revokes); header contents note updated; wrong "via owner" comment removed.
2. `supabase/seed.sql` — one demo audit action string aligned to the
   allowlist vocabulary (`item_received` → `item_received_in_custody`).
3. `docs/MEMBER_1_DEPLOYMENT_CHECKLIST.md` — this file: matrices, live
   queries, RPC-requirement documentation.

**Not modified:** `src/**`, `.env`, public views, trigger definitions,
RLS policies. No SQL was executed against any Supabase instance.

---

## 8. Sprint 11 addendum (function surface changed)

The privilege matrices above cover the **8 functions** that existed at the time
of that pass. Sprint 11 added two functions and one event type, and changed one
return type. `supabase/schema.sql` §7 is the source of truth; this addendum
keeps the live-check queries honest.

| Function | SECURITY | PUBLIC | anon | authenticated | service_role | Guard |
|---|---|---|---|---|---|---|
| `audit_claim_submitted()` | DEFINER | revoked | no | **no** (trigger only) | no | none needed — trigger-only, writes one hardcoded event |
| `create_handover(uuid, uuid, int)` | DEFINER | revoked | no | **granted** | no | `is_staff()` + approved claim + item in custody/claimed + ttl bounds |
| `mark_handover_verified(uuid, text, jsonb)` | DEFINER | revoked | no | granted | no | `is_staff()` + atomic consume; **returns boolean** |

Live-check queries in §5 (T10/T11) must list all 13 functions:

```
handle_new_user, set_updated_at, protect_profile_fields, audit_claim_submitted,
is_admin, is_staff, set_user_role, verify_handover_code, record_audit,
update_item_status, update_claim_status, mark_handover_verified, create_handover
```

Additional live checks for the Sprint 11 invariants:

| # | As | Action | Expected |
|---|---|---|---|
| T13 | member | submit a claim | succeeds **and** a `claim_submitted` audit row exists with `actor_id` = that member |
| T14 | member | `rpc('record_audit', …)` | still rejected: `record_audit() is restricted to staff` |
| T15 | custodian | approve a second claim on an item that already has an approved claim | rejected: `Another claim for this item is already approved` |
| T16 | custodian | `rpc('update_item_status', {p_new_status:'returned'})` | rejected: return must go through the handover |
| T17 | custodian | complete a handover with the correct code | handover `completed` **and** item `returned`, two audit rows |
| T18 | custodian | replay the same handover | rejected: `Handover code already used` |
| T19 | custodian | wrong code | `false` returned, one `handover_verification_attempts` row committed |

No grants changed for `service_role`; it still receives no function EXECUTE.
