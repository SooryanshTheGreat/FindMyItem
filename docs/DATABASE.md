# FindMyItem — Database Contract (Member 1)

> **This document is the shared contract for all team members.** If you need
> a new table, column, enum value, or function, add it here first, then to
> `supabase/schema.sql` — never create tables ad-hoc in the SQL editor.

## Source of truth

| File | Purpose |
|---|---|
| `supabase/schema.sql` | All enums, tables, indexes, triggers, trusted functions, views, RLS policies, grants/revokes |
| `supabase/seed.sql` | Demo accounts + demo data (password `demo1234`) |

Both files are applied to Supabase in that order (SQL Editor, or
`supabase db reset` locally).

## Roles (enum `user_role`)

| Value | Who | Capabilities |
|---|---|---|
| `member` | everyone after sign-up | report lost/found, browse, claim items, track own reports/claims |
| `custodian` | LNF desk staff | + receive items into inventory, assign `tag_number`/`shelf_location`, verify handover codes, record handovers |
| `admin` | administrators | + review/approve/reject claims, manage inventory status, view custody history, audit logs, stats |

Roles are **never** settable from the app. New profiles are created by the
`handle_new_user` trigger with role `member`. The only role change path is
`public.set_user_role()` (SECURITY DEFINER, admin-only guard) or direct SQL
as postgres. The `protect_profile_fields` trigger force-keeps `role` and
`email` on any non-trusted `UPDATE`.

## Tables

### `profiles`
`id (PK, → auth.users, cascade) · full_name · email · student_id? · phone? ·
role (default 'member') · avatar_url? · created_at · updated_at`

### `items`
`id (PK uuid) · tag_number? (unique) · type (lost|found) · category ·
title · description · color · brand · photo_url? · date_lost_or_found
(default today) · location · hidden_details (private ownership info) ·
shelf_location? (custody only) · status (default 'reported') ·
created_by (→ profiles, on delete set null) · created_at · updated_at`

**Statuses** (`item_status`): `reported → in_custody → claimed → returned | disposed`

Sprint 11 state rules (enforced in `public.update_item_status`, not just by
convention):

- `in_custody → claimed` requires an **approved** claim for that item.
- `returned` is **not** settable through `update_item_status`. An item becomes
  `returned` only by completing a handover (`mark_handover_verified`), which
  closes the handover and returns the item in one transaction.
- `returned → disposed` and `reported → disposed` remain staff transitions.

### `matches`
`id (PK) · lost_item_id (→ items) · found_item_id (→ items) ·
confidence_score numeric(5,2) 0–100 · match_status (default 'suggested') ·
created_at`
Check constraint: the two item ids must differ.

### `claims`
`id (PK) · item_id (→ items) · claimant_id (→ profiles) ·
claim_status (default 'pending') · verification_notes · created_at · updated_at`

- Unique partial index `claims_one_approved_per_item`: at most **one**
  `approved` claim per item, enforced by the database (protects concurrent
  approvals and direct staff `UPDATE`s).
- `verification_notes` belongs to the claimant and is never rewritten by an
  approval/rejection; staff remarks live in the `claim_decided` audit details.
- An `AFTER INSERT` trigger (`claims_audit_submitted`) writes the
  `claim_submitted` audit row as the claimant, in the same transaction.

### `handovers`
`id (PK) · item_id (→ items) · claim_id? (→ claims, set null) ·
custodian_id (→ profiles) · handover_code_hash (SHA-256 hex, never the code) ·
handover_status (default 'pending') · handed_over_at? · expires_at? ·
used (default false) · used_at? · created_at`

Completion requires a linked **approved** claim for the same item and an item
in `claimed`; it sets `used/used_at/handover_status='completed'/
handed_over_at` and `items.status='returned'` atomically.

### `audit_logs` (append-only)
`id (PK) · actor_id (→ profiles, set null) · action · entity_type ·
entity_id? · details jsonb · created_at`
No UPDATE/DELETE policies; those grants are revoked from anon,
authenticated **and** service_role.

## Trusted functions (SECURITY DEFINER, `search_path` pinned to `public`)

| Function | Who may call | What |
|---|---|---|
| `is_admin()` / `is_staff()` | called inside RLS policies | role checks without RLS recursion |
| `set_user_role(uuid, user_role)` | admin only (hard guard) | the only legal role change; writes an audit row |
| `verify_handover_code(uuid handover_id, text code)` | staff only | **read-only check**: compares SHA-256 of `code` to the stored hash and rate-limits failures; does **not** consume the handover |
| `mark_handover_verified(uuid, text, jsonb)` → boolean | staff only | **the only** return path: consumes the code, closes the handover and sets the item `returned` atomically; returns `false` (recording the attempt) for a wrong code |
| `create_handover(uuid item_id, uuid claim_id, int ttl_hours)` → text | staff only | issues a 6-digit code for an approved claim; stores only its SHA-256 digest and returns the plaintext once |
| `update_item_status(uuid, item_status, jsonb)` | staff only | validated item transitions + audit; rejects `returned` |
| `update_claim_status(uuid, claim_status, jsonb)` | staff only | validated claim decisions, one approved claim per item, audit |
| `record_audit(text, text, uuid, jsonb)` | **staff only** | trusted audit writer (allowlisted event types, actor = `auth.uid()`); ordinary members cannot call it |
| `audit_claim_submitted()` | trigger only | restricted `SECURITY DEFINER` trigger function that writes the member's `claim_submitted` audit row |

`anon` has EXECUTE revoked on every user-facing function; `service_role` too.
`audit_claim_submitted()` is not client-callable (trigger firing performs no
EXECUTE check).

## Views (public read surfaces — OWNER views by design)

Owner views (`security_invoker = false`) bypass base-table RLS on purpose;
their safety comes from **column projection** — sensitive columns are simply
not in the view:

| View | Grant to | Omitted sensitive columns |
|---|---|---|
| `items_public_view` | anon, authenticated | `hidden_details`, `shelf_location` |
| `profiles_public_view` | anon, authenticated | `email`, `phone`, `student_id` |
| `handovers_mine` | authenticated | `handover_code_hash` (self-scoped via `auth.uid()`) |

**Rule for Members 2 & 3:** public/member-facing reads use the views;
staff/admin screens query the **base tables** (RLS gives staff the full
field set). Never read the base table for public data and never read a
public view for sensitive fields.

## RLS summary

- `profiles`: select self **or** staff; insert/update self only (trigger
  locks role/email); no delete.
- `items`: select owner **or** staff; insert own (owner = caller);
  update own while `status='reported'` **or** staff; delete admin only.
- `matches`: any authenticated user can select/insert; update staff; delete admin.
- `claims`: select own claim **or** staff; insert own; update staff only.
- `handovers`: select/insert/update staff only; insert additionally requires
  `custodian_id = auth.uid()` (a custodian cannot record a handover under
  someone else's name).
- `audit_logs`: select admin only; **no INSERT policy for any client role**
  (INSERT privilege revoked); rows come only from `record_audit()`,
  `set_user_role()`, the claim-audit trigger and trusted backend code; no
  update/delete.

## Demo seed accounts (`supabase/seed.sql`)

| Email | Role | UUID (prefix) |
|---|---|---|
| `ava.member@findmyitem.demo` | member | `11111111-…` |
| `custodian@findmyitem.demo` | custodian | `22222222-…` |
| `admin@findmyitem.demo` | admin | `33333333-…` |
| `dev.student@findmyitem.demo` | member | `44444444-…` |
| `ezra.student@findmyitem.demo` | member | `55555555-…` |

All passwords: `demo1234`. Demo data: 4 items (incl. tags `LNF-0001`,
`LNF-0002`), 1 confirmed match (87.50), 1 **approved** claim (`ffff…`) plus
1 pending claim on the same item (`7777…`), 1 pending handover (code
`DEMO-4471`, stored as SHA-256, valid for 30 days) on a `claimed` item, and 2
explicit audit rows; the `claim_submitted` rows are generated by the claims
trigger.

Demo handover path: log in as the custodian and complete `DEMO-4471` — the
item becomes `returned` and the handover `completed` in one step. Approving
`7777…` fails by design (the item already has an approved claim).

## Division of work (contract notes)

- **Member 2 (items, images, matching):** create a Supabase Storage bucket
  `item-photos` (public) with policies: uploader = the item's creator,
  public read; store the resulting public URL in `items.photo_url`.
  Weighted matcher writes `matches` via the existing RLS insert policy
  (any authenticated user); `confidence_score` is `0–100` with
  `match_status` `suggested/confirmed/dismissed`.
- **Member 3 (claims, verification, handovers, inventory, audit):** claims
  status changes go through `update_claim_status()` (staff); handover codes
  are generated server-side by `create_handover()` (only the hash is stored),
  `verify_handover_code()` is a read-only check, and completion goes through
  `mark_handover_verified()`; audit rows come from `record_audit()` (staff) or
  the claim trigger — never a direct INSERT; tag/shelf assignment = staff
  UPDATE on `items` (`tag_number`, `shelf_location`, `status='in_custody'`).
