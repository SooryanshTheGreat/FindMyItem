# FindMyItem — Member 1 Phase 2 Sprint 11 Report

> **Status:** **READY FOR SPRINT 12 REVIEW**
>
> **Scope:** Remediation of the Sprint 10.1 findings, each re-verified against
> the current source before any change.
> **Files modified:** `supabase/schema.sql`, `supabase/seed.sql`,
> `src/services/itemService.jsx`, `docs/DATABASE.md`,
> `docs/MEMBER_1_DEPLOYMENT_CHECKLIST.md` (addendum), this report.
> **Database:** **no SQL was executed against Supabase.** Behaviour was
> exercised in a throwaway local PostgreSQL 16 container with a
> Supabase-compatible shim (`auth.users`, `auth.uid()`, `anon` /
> `authenticated` / `service_role`, Supabase-style default grants). The
> container was deleted afterwards.

---

## 0. About the Sprint 10.1 source document

**The Sprint 10.1 report file is not present in this repository.** `docs/`
contains Sprint 08 (audit) and Sprint 09 (report) only; a repository-wide
search for `10.1` / `Sprint 10` returns no report.

I therefore worked from the two things that *are* authoritative here:

1. The three remediation requirements stated in the task:
   - do not call staff-only `record_audit()` from an ordinary member claim trigger;
   - use a dedicated, restricted `SECURITY DEFINER` trigger function;
   - protect concurrent claim approvals at the database level;
   - make item return / handover verification unable to leave inconsistent states.
2. An independent pass over `supabase/schema.sql` and `src/services/itemService.jsx`.

Every finding below is backed by a source citation. Nothing was implemented on
the strength of a suggested fix alone, and one suggested fix (calling
`record_audit()` from the claim trigger) is explicitly **rejected** in §3.

---

## 1. Findings and verdicts

| ID | Finding | Verdict | Source evidence |
|---|---|---|---|
| F-1 | Member claim submissions produce **no audit row**; `record_audit()` is staff-only | **CONFIRMED** | `claimService.submitClaim()` inserts into `claims` and writes nothing else. `record_audit()` raises `'record_audit() is restricted to staff'`. `('claim_submitted','claim')` is in `audit_event_types` and documented as a member action. Sprint 09 §9.6 left this open. |
| F-2 | Two staff can approve **two different claims for the same item** concurrently — both commit | **CONFIRMED** | `update_claim_status()` locked only the claim row (`where id = p_claim_id for update`) and never looked at sibling claims. No constraint existed on approved claims per item. |
| F-3 | Item return and handover verification can leave **inconsistent states** | **CONFIRMED** (5 distinct defects, §4) | `verify_handover_code()` marked the handover `used`/`completed` while `mark_handover_verified()` only wrote an audit row and never touched `items`; `update_item_status()` allowed `claimed → returned` with no handover at all; failed attempts recorded inside `mark_handover_verified()` were rolled back by its own `raise`; a handover could be completed for a pending claim. |
| F-4 | `handoverService.generateCode()` **cannot create a handover** (the return flow is unreachable from the app) | **CONFIRMED** | It calls `supabase.rpc('encode_sha256', …)` — no such function exists anywhere in `schema.sql`; it stores that RPC's `{ data, error }` object into the `text` column `handover_code_hash`; and it omits the `NOT NULL` `custodian_id`. |
| F-5 | Approving a claim **destroys the claimant's evidence** | **CONFIRMED** | `update_claim_status()` set `verification_notes = coalesce(p_remarks::text, '')`, overwriting the member's submitted notes with the staff remarks JSON. |
| F-6 | `getHistory()` selects `handover_code_hash` to the staff client | **CONFIRMED** (hardening) | `.select('*, …')` on `handovers`; a 6-digit code's SHA-256 digest is brute-forced instantly offline, which defeats the online attempt limit. |

Nothing else from the (missing) report was inferable; the observations in §9
were **not** changed.

---

## 2. F-1 — Member claim audit without touching `record_audit()`

**Decision:** a dedicated `AFTER INSERT` trigger, `public.audit_claim_submitted()`,
that inserts the audit row **directly** as the trigger function owner.

Why this and not `record_audit()`:

- `record_audit()` is staff-gated by design (allowlist + actor pinning). A member
  submitting a claim would get `record_audit() is restricted to staff` on every
  attempt.
- Opening the staff guard for `claim_submitted` would turn a staff-only audit
  writer into a member-reachable one, which is exactly the integrity model
  Sprint 08/09 established.
- The trigger is strictly narrower: it accepts **no** caller input, writes one
  hardcoded allowlisted event for the row that was actually inserted, and is not
  callable at all.

```sql
create or replace function public.audit_claim_submitted()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (new.claimant_id, 'claim_submitted', 'claim', new.id,
          jsonb_build_object('item_id', new.item_id));
  return new;
end; $$;
```

Properties verified live:

- actor = the claimant, and `claims_insert_own` pins `claimant_id = auth.uid()`,
  so a member cannot attribute a claim (or its audit row) to another user
  (test T4: RLS violation).
- EXECUTE revoked from `public, anon, authenticated, service_role`; the trigger
  still fires (trigger firing performs no EXECUTE check).
- Failure of the audit insert rolls the claim back with it (same transaction).
- Every claim — seeded, member-submitted, or backend-inserted — gets exactly one
  row; the seed no longer inserts a duplicate.

---

## 3. F-2 — Concurrent claim approvals

Two independent layers, as required:

1. **Serialization (function level).** `update_claim_status()` now locks the
   parent **item** row before deciding an approval, then re-checks for another
   approved claim:

   ```sql
   select id into v_item_lock from public.items where id = v_item_id for update;
   if exists (select 1 from public.claims
              where item_id = v_item_id and claim_status = 'approved'
                and id <> p_claim_id) then
     raise exception 'Another claim for this item is already approved';
   end if;
   ```

   Lock order is consistently `claims → items`; no other function takes the
   reverse order, so this cannot deadlock.

2. **Constraint (database level).**

   ```sql
   create unique index if not exists claims_one_approved_per_item
     on public.claims (item_id) where claim_status = 'approved';
   ```

   This also covers paths that bypass the RPC, e.g. a staff client issuing a
   direct `UPDATE` under `claims_update_staff` (test T10).

Evidence (test T14, two live sessions): session A approved claim `8888…` and
held the transaction open for 4 s; session B's approval of a *different* pending
claim on the same item **waited ~3 s** and then failed with
`Another claim for this item is already approved`. A's approval committed, B's
claim stayed `pending`, and the item ended with exactly one approved claim.

---

## 4. F-3 — Item return / handover consistency

Five separate defects were verified and fixed:

| # | Defect | Fix |
|---|---|---|
| a | `verify_handover_code()` **consumed** the code (`used = true`, `status = 'completed'`), so the documented two-step flow (`verifyCode()` then `markIdVerified()`) always failed with `Handover code already used` | Verification is now a **read-only check** (no lock, no mutation) |
| b | `mark_handover_verified()` never updated the item: a completed handover left the item `claimed`/`reported` forever | Completion now closes the handover **and** sets the item `returned`, plus both audit rows, in one transaction |
| c | `update_item_status()` allowed `claimed → returned` with no handover at all, leaving a live code for an item already handed back | `returned` is rejected there; the only return path is handover completion |
| d | Failed attempts recorded inside `mark_handover_verified()` were rolled back by its own `raise`, so its rate limit never accumulated | It now **returns `false`** on a wrong code (attempt row commits); every other failure still raises |
| e | A handover could be completed for a `pending`/`rejected` claim, or one belonging to a different item | Completion requires a linked **approved** claim for the same item |

Completion preconditions, all checked under row locks:

```
handover FOR UPDATE → used? → expires_at? → hash? → claim approved? →
claim.item = handover.item? → item FOR UPDATE → item = 'claimed'?
```

The item lock is what makes two handovers for one item impossible to complete:
the second sees `returned` and fails. `in_custody → claimed` additionally
requires an approved claim, so "claimed with no approved claimant" is no longer
reachable.

**Invariants now enforced:**

- `handover.handover_status = 'completed'` ⟺ the handover's item is `returned`
  (both written in one transaction, audit included).
- An item can only be `returned` through that transaction.
- `handover.used = true` is set exactly once, atomically.
- `claimed` implies at least one approved claim; at most one approved claim
  exists per item.

---

## 5. F-4 — Handover creation moved server-side

New `public.create_handover(p_item_id, p_claim_id, p_ttl_hours)`:

- staff-only (`is_staff()`), `SECURITY DEFINER`, pinned `search_path`;
- requires an **approved** claim belonging to that item and an item in
  `in_custody` or `claimed`;
- generates a 6-digit code from `gen_random_uuid()` (pg_catalog CSPRNG, no
  pgcrypto dependency), stores only its SHA-256 hex digest, stamps
  `custodian_id = auth.uid()`, sets `expires_at`, and writes a
  `handover_created` audit row (new allowlisted event);
- returns the plaintext code once.

`handoverService.generateCode(itemId, claimId)` now calls this RPC and requires
a `claimId`. `getHistory()` lists explicit columns and no longer returns
`handover_code_hash`.

---

## 6. F-5 — Claimant evidence preserved

`update_claim_status()` no longer writes `verification_notes`; staff remarks are
kept in the `claim_decided` audit details. Verified: after a live approval the
claimant's text was unchanged (T14d).

---

## 7. Verification

### 7.1 Static

| Check | Result |
|---|---|
| `node scratch/check-sql.mjs` (pgsql-parser, schema + seed) | **OK** |
| `npm run build` (vite) | **OK** (82 modules, 5.9 s) |
| Supabase SQL executed | **none** |

### 7.2 Runtime (local PostgreSQL 16 + Supabase shim; schema + seed applied cleanly)

| # | Check | Result |
|---|---|---|
| T1 | member inserts a claim | PASS |
| T1b | trigger wrote `claim_submitted` with actor = claimant, correct entity + item | PASS |
| T2 | member calling `record_audit()` | PASS (rejected: staff only) |
| T3 | member inserting `audit_logs` directly | PASS (permission denied) |
| T4 | member forging `claimant_id` | PASS (RLS violation) |
| T5 | staff `verify_handover_code()` on the demo code | PASS (`true`) |
| T5b | verification did **not** consume the handover | PASS (`false / pending`) |
| T6 | wrong code via `mark_handover_verified()` | PASS (`false`, no exception) |
| T6b | wrong code recorded exactly 1 attempt (not rolled back) | PASS |
| T7 | `update_item_status(…,'returned')` | PASS (rejected) |
| T8 | `in_custody → claimed` with no approved claim | PASS (rejected) |
| T9 | approving a second claim for an already-claimed item | PASS (rejected) |
| T10 | direct staff `UPDATE` to `approved` — unique index backstop | PASS (`claims_one_approved_per_item`) |
| T11 | complete the demo handover | PASS (`true`) |
| T11b | handover `used / completed / handed_over_at` set | PASS |
| T11c | item flipped to `returned` in the same transaction | PASS |
| T11d | both audit rows written atomically | PASS |
| T12 | replay of a completed handover | PASS (rejected: already used) |
| T13 | `anon` executing a staff RPC | PASS (permission denied) |
| T14 | **concurrent approvals, two sessions** | PASS (B waited ~3 s, then rejected; A committed) |
| T14b/c | first claim `approved`, second still `pending` | PASS |
| T14d | claimant's `verification_notes` preserved | PASS |
| T14e | exactly one approved claim for the item | PASS |
| T15 | rate-limit table unaffected by successful paths | PASS |
| T16 | `create_handover()` × 5 → `^[0-9]{6}$`, SHA-256 stored, expiry set, `custodian_id` stamped, 5 `handover_created` rows | PASS |
| T17 | completing a handover for an item still `in_custody` | PASS (rejected; handover untouched) |
| T18 | seed applies cleanly and yields exactly one `claim_submitted` row per claim | PASS |

### 7.3 Not verified

- Nothing was applied to the hosted Supabase project. The live checks in
  `MEMBER_1_DEPLOYMENT_CHECKLIST.md` §5 remain mandatory before go-live.
- Lock behaviour was exercised on a single-node PostgreSQL 16; the same
  guarantees rely on standard row locking and a unique index, not on timing.

---

## 8. Migration notes (apply in the Supabase SQL editor)

1. **Precondition for the new unique index.** If an existing database already
   holds two approved claims for one item, index creation aborts the script:

   ```sql
   select item_id, count(*) from public.claims
   where claim_status = 'approved' group by item_id having count(*) > 1;
   ```

   Resolve duplicates (reject one claim) before applying. This check is also in
   the schema comment.
2. `mark_handover_verified` changes return type `void → boolean`, so the file
   drops it before re-creating it. Its EXECUTE grant is re-applied in §7.
3. Two new functions (`create_handover`, `audit_claim_submitted`) and one new
   event type (`handover_created`) are added idempotently.
4. `schema.sql`'s `create policy` statements are **not** idempotent (a re-run on
   a populated database stops at the first existing policy). This predates this
   sprint and was not changed; apply to a fresh project or guard policy creation
   separately.

---

## 9. Contract changes for Members 2 & 3

| Item | Before | Now |
|---|---|---|
| `handoverService.generateCode(itemId, claimId)` | broken client insert | `create_handover` RPC; `claimId` **required**; returns the plaintext code |
| `handoverService.verifyCode()` | consumed the code | read-only check; `false` = wrong code |
| `handoverService.markIdVerified()` | `void`, threw on wrong code | `boolean`; throws a normal error when the RPC returns `false` |
| `itemService.updateStatus(id,'returned')` | allowed | **rejected** — complete the handover instead |
| `itemService.updateStatus(id,'claimed')` | allowed | requires an approved claim |
| `claimService.updateClaimStatus()` | overwrote `verification_notes` | leaves claimant evidence intact |
| Claim insert audit | none | automatic (`claim_submitted`); do **not** call `record_audit()` for it |
| `handoverService.getHistory()` | `*` incl. code hash | explicit columns, no hash |

Seed changes: item `LNF-0002` is `claimed`; claim `ffff…` is `approved` (it backs
the demo handover); a second **pending** claim on the same item demonstrates the
one-approved-claim rule; the demo handover now has `expires_at` (30 days) so it
can actually be completed; the explicit `claim_submitted` audit row was removed
because the trigger produces it.

---

## 10. Verified but deliberately not changed

| Observation | Why not changed |
|---|---|
| `audit_logs.actor_id uuid not null … on delete set null` — deleting a profile fails on the NOT NULL conflict | Real defect, outside the Sprint 10.1 findings; fix needs an explicit product decision (nullable actor vs. `restrict`) |
| Staff can still bypass function-level checks with direct `UPDATE`s on `claims` / `handovers` (RLS allows it). The unique index blocks the dangerous claim case, not all of them | Pre-existing design (staff-only RLS); tightening it is a separate change |
| `handover_voided` is in the allowlist but no void function exists | Out of scope |
| Multiple pending handovers per claim are allowed; only one can ever complete (item becomes `returned`) | Acceptable: completion is single-use; a void/rotate flow is future work |
| No retention/cleanup for `handover_verification_attempts` | Documented Sprint 09 limitation |
| `schema.sql` policy creation is not idempotent | See §8.4 |
| 6-digit codes and per-handover rate limiting | Unchanged code format (product constraint); hash exposure is now closed, which was the real weakness |

---

## 11. Final decision

**READY FOR SPRINT 12 REVIEW.**

- The three stated requirements are implemented as specified — in particular,
  **no member-reachable path calls `record_audit()`**; a dedicated, restricted
  `SECURITY DEFINER` trigger function writes member claim audits.
- Concurrent claim approvals are protected by row locking **and** a unique
  partial index, verified with two live sessions.
- Item return and handover verification now share one atomic transaction, and
  no verified path can leave a completed handover with a non-returned item (or
  vice versa).
- Unrelated work (auth, views, RLS, item/claim UI, matching) was preserved;
  no SQL was executed against Supabase.
