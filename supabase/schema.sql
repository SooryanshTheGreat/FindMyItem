-- ============================================================================
-- FindMyItem — Shared Database Contract (Member 1)
-- ----------------------------------------------------------------------------
-- Run this file in the Supabase SQL Editor (or via `supabase db reset` for
-- local development). It is idempotent-friendly: re-running from scratch on a
-- fresh project is the expected flow.
--
-- Contents:
--   1. Enums
--   2. Tables: profiles, items, matches, claims, handovers, audit_logs,
--      audit_event_types
--   3. Indexes
--   4. Triggers (auto-profile on sign-up, updated_at, role lock)
--   5. Trusted helper functions (SECURITY DEFINER)
--   6. Views (public-safe projections) + explicit grants
--   7. Row Level Security (least privilege, tables only)
--   8. Hardening (least-privilege grants: destructive + INSERT revokes,
--      role-level EXECUTE revokes, explicit grants to intended callers)
--
-- Conventions:
--   - Role values are lowercase: 'member' | 'custodian' | 'admin'.
--   - All timestamps are timestamptz, default now().
--   - UUIDs default to gen_random_uuid() (built-in on Postgres 13+).
--   - Sensitive columns (items.hidden_details, handovers.handover_code_hash)
--     are only reachable through full-table access (staff) or trusted
--     functions — never through the public views.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. ENUMS
-- ----------------------------------------------------------------------------
do $$
begin
  create type public.user_role as enum ('member', 'custodian', 'admin');
exception
  when duplicate_object then null;
end $$;

do $$
begin
  create type public.item_type as enum ('lost', 'found');
exception
  when duplicate_object then null;
end $$;

do $$
begin
  create type public.item_status as enum
    ('reported', 'in_custody', 'claimed', 'returned', 'disposed');
exception
  when duplicate_object then null;
end $$;

do $$
begin
  create type public.claim_status as enum ('pending', 'approved', 'rejected');
exception
  when duplicate_object then null;
end $$;

do $$
begin
  create type public.handover_status as enum ('pending', 'completed', 'void');
exception
  when duplicate_object then null;
end $$;

do $$
begin
  create type public.match_status as enum ('suggested', 'confirmed', 'dismissed');
exception
  when duplicate_object then null;
end $$;

-- ----------------------------------------------------------------------------
-- 2. TABLES
-- ----------------------------------------------------------------------------

-- profiles ---------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null default '',
  email       text not null default '',
  student_id  text,
  phone       text,
  role        public.user_role not null default 'member',
  avatar_url  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists profiles_email_idx on public.profiles (email);
create index if not exists profiles_role_idx  on public.profiles (role);

-- items ------------------------------------------------------------------
create table if not exists public.items (
  id                  uuid primary key default gen_random_uuid(),
  tag_number          text unique,
  type                public.item_type not null,
  category            text not null,
  title               text not null,
  description         text not null default '',
  color               text not null default '',
  brand               text not null default '',
  photo_url           text,
  date_lost_or_found  date not null default current_date,
  location            text not null default '',
  hidden_details      text not null default '',
  shelf_location      text,
  status              public.item_status not null default 'reported',
  created_by          uuid not null references public.profiles (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists items_type_idx       on public.items (type);
create index if not exists items_category_idx   on public.items (category);
create index if not exists items_status_idx     on public.items (status);
create index if not exists items_created_by_idx on public.items (created_by);
create index if not exists items_location_idx   on public.items (location);
create index if not exists items_date_idx       on public.items (date_lost_or_found);

-- matches ----------------------------------------------------------------
create table if not exists public.matches (
  id               uuid primary key default gen_random_uuid(),
  lost_item_id     uuid not null references public.items (id) on delete cascade,
  found_item_id    uuid not null references public.items (id) on delete cascade,
  confidence_score numeric(5, 2) not null
    check (confidence_score >= 0 and confidence_score <= 100),
  match_status     public.match_status not null default 'suggested',
  created_at       timestamptz not null default now(),
  constraint matches_distinct_items check (lost_item_id <> found_item_id)
);
create index if not exists matches_lost_item_idx  on public.matches (lost_item_id);
create index if not exists matches_found_item_idx on public.matches (found_item_id);
create index if not exists matches_status_idx     on public.matches (match_status);

-- claims -----------------------------------------------------------------
create table if not exists public.claims (
  id                 uuid primary key default gen_random_uuid(),
  item_id            uuid not null references public.items (id) on delete cascade,
  claimant_id        uuid not null references public.profiles (id) on delete cascade,
  claim_status       public.claim_status not null default 'pending',
  verification_notes text not null default '',
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists claims_item_idx     on public.claims (item_id);
create index if not exists claims_claimant_idx on public.claims (claimant_id);
create index if not exists claims_status_idx   on public.claims (claim_status);

-- Sprint 11: at most ONE approved claim per item, enforced by the database.
--
-- public.update_claim_status() serializes approvals by locking the parent
-- item row, and this unique partial index is the hard backstop behind that
-- logic: two concurrent approvals of different claims for the same item
-- cannot both commit. Item status 'claimed' / 'returned' is meaningless if
-- two people hold an approved claim on one item.
--
-- MIGRATION PRECONDITION: on an existing database that already contains more
-- than one approved claim for an item, this index creation fails (and aborts
-- the script). Check first:
--   select item_id, count(*) from public.claims
--   where claim_status = 'approved' group by item_id having count(*) > 1;
create unique index if not exists claims_one_approved_per_item
  on public.claims (item_id)
  where claim_status = 'approved';

-- handovers ---------------------------------------------------------------
create table if not exists public.handovers (
  id                 uuid primary key default gen_random_uuid(),
  item_id            uuid not null references public.items (id) on delete cascade,
  claim_id           uuid references public.claims (id) on delete set null,
  custodian_id       uuid not null references public.profiles (id) on delete set null,
  handover_code_hash text not null,
  handover_status    public.handover_status not null default 'pending',
  handed_over_at     timestamptz,
  expires_at         timestamptz,
  used               boolean not null default false,
  used_at            timestamptz,
  created_at         timestamptz not null default now()
);
create index if not exists handovers_item_idx      on public.handovers (item_id);
create index if not exists handovers_claim_idx     on public.handovers (claim_id);
create index if not exists handovers_custodian_idx on public.handovers (custodian_id);
create index if not exists handovers_code_hash_idx on public.handovers (handover_code_hash);
create index if not exists handovers_expires_at_idx on public.handovers (expires_at);
create index if not exists handovers_used_idx on public.handovers (used);

-- Handover verification attempt tracking for rate limiting
create table if not exists public.handover_verification_attempts (
  id            uuid primary key default gen_random_uuid(),
  handover_id   uuid not null references public.handovers (id) on delete cascade,
  attempt_at    timestamptz not null default now(),
  ip_address    inet,
  user_agent    text
);
create index if not exists handover_verification_attempts_handover_idx on public.handover_verification_attempts (handover_id);
create index if not exists handover_verification_attempts_attempt_idx on public.handover_verification_attempts (attempt_at);
alter table public.handover_verification_attempts enable row level security;
-- No policies: app roles cannot read or write attempt records directly.
-- Only SECURITY DEFINER functions access this table.
revoke all on public.handover_verification_attempts from public, anon, authenticated, service_role;

-- audit_logs ---------------------------------------------------------------
create table if not exists public.audit_logs (
  id          uuid primary key default gen_random_uuid(),
  actor_id    uuid not null references public.profiles (id) on delete set null,
  action      text not null,
  entity_type text not null,
  entity_id   uuid,
  details     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists audit_logs_entity_idx  on public.audit_logs (entity_type, entity_id);
create index if not exists audit_logs_actor_idx   on public.audit_logs (actor_id);
create index if not exists audit_logs_created_idx on public.audit_logs (created_at desc);

-- audit_event_types (allowlist of canonical audit events) ------------------
-- record_audit() (section 4d) only writes audit rows whose
-- (action, entity_type) pair exists here. This blocks arbitrary event
-- fabrication through the client-reachable RPC — even staff can only log
-- known event types (they may still choose entity_id / details freely).
-- The table is trusted data: RLS is enabled in section 6 with NO policies,
-- and section 7 strips all grants from app roles, so only trusted code
-- (postgres / service_role / SECURITY DEFINER functions) reads it. New
-- event types are added by trusted backend work, never by clients.
create table if not exists public.audit_event_types (
  action      text not null,
  entity_type text not null,
  description text not null default '',
  constraint audit_event_types_pk primary key (action, entity_type)
);
insert into public.audit_event_types (action, entity_type, description) values
  ('role_changed',             'profile',  'user role changed by an admin (set_user_role)'),
  ('item_status_changed',      'item',     'item status transition (staff)'),
  ('item_received_in_custody', 'item',     'found item received at the LNF desk (staff)'),
  ('item_tag_assigned',        'item',     'tag_number / shelf_location assigned (staff)'),
  ('item_disposed',            'item',     'item disposed per retention policy (staff)'),
  ('claim_submitted',          'claim',    'member submitted a claim'),
  ('claim_decided',            'claim',    'claim approved / rejected (staff)'),
  ('handover_created',         'handover', 'handover code issued by staff (create_handover)'),
  ('handover_verified',        'handover', 'handover code verified (staff)'),
  ('handover_voided',          'handover', 'handover voided (staff)')
on conflict (action, entity_type) do nothing;

-- ----------------------------------------------------------------------------
-- 3. TRIGGERS
-- ----------------------------------------------------------------------------

-- 3a. Auto-create a profile for every new auth user (least-privilege role).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, email, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    coalesce(new.email, ''),
    'member'
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 3b. Keep updated_at current.
--
-- Hardening (AUDIT-01): pin the search_path so a malicious or accidental
-- search_path change in the caller's session cannot redirect object
-- resolution inside this trigger.
--
-- NOTE: intentionally NOT SECURITY DEFINER. This trigger only mutates the
-- in-memory `new` record (`now()` is a pg_catalog builtin, always
-- resolvable); it touches no schema objects and needs no privilege the
-- caller does not already have to run the UPDATE. SECURITY INVOKER (the
-- default) is the least-privilege choice here, so adding SECURITY DEFINER
-- would only widen the trust surface with no benefit.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists items_set_updated_at on public.items;
create trigger items_set_updated_at
  before update on public.items
  for each row execute function public.set_updated_at();

drop trigger if exists claims_set_updated_at on public.claims;
create trigger claims_set_updated_at
  before update on public.claims
  for each row execute function public.set_updated_at();

-- 3c. Lock untrusted profile updates: a user may edit their own safe fields
--     (full_name, student_id, phone, avatar_url) but can NEVER change their
--     role or email. Trusted updates (postgres / service_role /
--     supabase_admin, i.e. set_user_role and admin tooling) pass through.
--
-- Hardening (AUDIT-01): pin the search_path (defense in depth — the body
-- uses only the `current_user` builtin and a literal array, so no object
-- resolution is actually at risk, but pinning keeps the function safe under
-- any caller-controlled search_path).
--
-- CRITICAL: this trigger MUST stay SECURITY INVOKER (no `security definer`).
-- It decides who is trusted via `current_user`. A SECURITY DEFINER trigger
-- runs as its owner (postgres), so `current_user` would report `postgres`
-- for EVERY caller — the branch below would always take the "trusted" path
-- and the role/email lock would silently stop working, letting any member
-- escalate their own role. SECURITY INVOKER keeps `current_user` equal to
-- the real calling role (e.g. `authenticated`), which is exactly the
-- distinction this guard depends on.
create or replace function public.protect_profile_fields()
returns trigger
language plpgsql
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

drop trigger if exists profiles_protect_fields on public.profiles;
create trigger profiles_protect_fields
  before update on public.profiles
  for each row execute function public.protect_profile_fields();

-- 3d. Audit member claim submissions.
--
-- Sprint 11: the canonical event ('claim_submitted', 'claim') is written by an
-- ORDINARY MEMBER submitting a claim, but public.record_audit() is
-- deliberately staff-only. Calling record_audit() from this trigger would
-- either fail for every member claim or force the staff guard open. This
-- dedicated trigger function is the restricted alternative:
--
--   * SECURITY DEFINER, so it can INSERT even though `authenticated` holds no
--     INSERT privilege on audit_logs (section 7 keeps that revoked);
--   * NOT client-callable: EXECUTE is revoked from every role (trigger firing
--     performs no EXECUTE check), and nothing else calls it;
--   * it can only ever write ONE hardcoded, allowlisted event for the row that
--     was actually inserted — no caller-supplied action/entity/actor input, so
--     it cannot be used to fabricate arbitrary audit rows.
--
-- Trust model: claims_insert_own pins claimant_id = auth.uid() for client
-- inserts, so new.claimant_id IS the authenticated submitter; trusted backend
-- inserts name the claimant explicitly. The row insert and its audit event
-- commit or roll back together (AFTER INSERT, same transaction).
--
-- Idempotent note: a repeated seed run inserts no claim (ON CONFLICT DO
-- NOTHING), so no duplicate audit event is produced.
create or replace function public.audit_claim_submitted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (
    new.claimant_id,
    'claim_submitted',
    'claim',
    new.id,
    jsonb_build_object('item_id', new.item_id)
  );
  return new;
end;
$$;

drop trigger if exists claims_audit_submitted on public.claims;
create trigger claims_audit_submitted
  after insert on public.claims
  for each row execute function public.audit_claim_submitted();

-- ----------------------------------------------------------------------------
-- 4. TRUSTED HELPER FUNCTIONS (SECURITY DEFINER)
-- ----------------------------------------------------------------------------

-- 4a. Role helpers. SECURITY DEFINER so they can read profiles from inside
--     other RLS checks without recursing.
create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

create or replace function public.is_staff()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('custodian', 'admin')
  );
$$;

-- 4b. Trusted role management. The ONLY way a role changes after sign-up.
--     Callable by an admin (in-app RPC) or by postgres (seed data).
--     Regular members calling it get a hard error. The audit row it writes
--     uses the allowlisted event ('role_changed', 'profile') — the same
--     vocabulary record_audit() enforces via public.audit_event_types.
create or replace function public.set_user_role(target_id uuid, new_role public.user_role)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only administrators may change user roles';
  end if;

  update public.profiles
     set role = new_role
   where id = target_id;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (auth.uid(), 'role_changed', 'profile', target_id,
          jsonb_build_object('role', new_role));
end;
$$;

-- 4c. Trusted handover-code verification (STAFF ONLY) — READ-ONLY CHECK.
--     Compares the SHA-256 hash of the supplied code against the stored hash;
--     the hash itself is never returned to the client. Restricted to
--     custodian/admin so a regular member cannot brute-force codes online.
--
--     Sprint 11: this function no longer consumes or completes the handover.
--     It is a CHECK: compare, rate-limit, report. The single atomic state
--     change lives in mark_handover_verified(), which locks the row and flips
--     handover + item together. Keeping the check side-effect-free fixes the
--     old two-step flow, where verifyCode() already set used = true and the
--     following markIdVerified() call always failed with
--     'Handover code already used'.
--
--     A wrong code returns false (it does NOT raise) so the recorded attempt
--     is committed rather than rolled back with the exception.
create or replace function public.verify_handover_code(
  p_handover_id uuid,
  p_code        text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hash       text;
  v_used       boolean;
  v_expires_at timestamptz;
  v_attempts   int;
begin
  -- Authorize staff explicitly inside the SECURITY DEFINER function.
  if not public.is_staff() then
    raise exception 'Only custodian or admin may verify handover codes';
  end if;

  -- Rate limiting: block if 5+ failed attempts in the last 15 minutes.
  select count(*) into v_attempts
  from public.handover_verification_attempts
  where attempt_at >= now() - interval '15 minutes'
    and handover_id = p_handover_id;

  if v_attempts >= 5 then
    raise exception 'Too many failed verification attempts. Try again later.';
  end if;

  -- Read-only lookup: no row lock and no state change here. The single atomic
  -- consume happens in mark_handover_verified(), which locks FOR UPDATE.
  select h.handover_code_hash, h.used, h.expires_at
  into v_hash, v_used, v_expires_at
  from public.handovers h
  where h.id = p_handover_id;

  if not found then
    raise exception 'Handover not found';
  end if;

  if v_used then
    raise exception 'Handover code already used';
  end if;

  if v_expires_at is null or now() > v_expires_at then
    raise exception 'Handover code expired';
  end if;

  -- Compare SHA-256 hash of supplied code against stored hash.
  if encode(sha256(convert_to(p_code, 'UTF8')), 'hex') <> v_hash then
    -- Record failed attempt for rate limiting.
    insert into public.handover_verification_attempts (handover_id, attempt_at)
    values (p_handover_id, now());
    return false;
  end if;

  -- Deliberately NO state change: verification is a check. Completing the
  -- handover (and returning the item) is mark_handover_verified()'s job.
  return true;
end;
$$;

-- 4d. Trusted audit writer. Hardened (AUDIT-02 + permission review F-2):
--     this is the ONLY client-reachable audit write path (direct INSERT is
--     removed in section 7). Audit integrity model:
--
--   * STAFF-ONLY: `public.is_staff()` guard — a regular member gets a hard
--     error.
--   * ALLOWLISTED EVENTS: (action, entity_type) must exist in
--     public.audit_event_types (canonical vocabulary, section 2). Blocking
--     arbitrary event types stops event fabrication, INCLUDING the
--     self-attributed kind that a staff-only policy cannot prevent.
--   * ACTOR PINNED: actor is always auth.uid(); cross-user fabrication is
--     impossible.
--   * ARGUMENTS VALIDATED: non-empty action / entity_type.
--   * SECURITY DEFINER + pinned search_path: it inserts as the function
--     owner (postgres), so it keeps working even though the caller holds
--     no table INSERT privilege, and no object resolution can be hijacked.
create or replace function public.record_audit(
  p_action      text,
  p_entity_type text,
  p_entity_id   uuid,
  p_details     jsonb default '{}'::jsonb
)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_actor uuid;
  v_id    uuid;
begin
  -- Safe permissions: staff (custodian / admin) only. Fail-closed when the
  -- caller has no profile row or is not staff.
  if not public.is_staff() then
    raise exception 'record_audit() is restricted to staff (custodian/admin)';
  end if;

  -- Argument validation: both required fields must be present and non-empty.
  if p_action is null or trim(p_action) = '' then
    raise exception 'record_audit(): p_action must be a non-empty string';
  end if;
  if p_entity_type is null or trim(p_entity_type) = '' then
    raise exception 'record_audit(): p_entity_type must be a non-empty string';
  end if;

  -- Actor is always the calling authenticated user — never a foreign id.
  v_actor := auth.uid();
  if v_actor is null then
    raise exception 'record_audit() requires an authenticated staff user';
  end if;

  -- Event allowlist: only canonical (action, entity_type) pairs may be
  -- written through the client-reachable RPC. Arbitrary fabrication of
  -- event types is rejected. New event types are added to
  -- public.audit_event_types by trusted backend work, never by clients.
  if not exists (
    select 1 from public.audit_event_types
    where action = trim(p_action)
      and entity_type = trim(p_entity_type)
  ) then
    raise exception 'record_audit(): unknown event type (% / %); allowed types are in public.audit_event_types',
                    trim(p_action), trim(p_entity_type);
  end if;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (v_actor, trim(p_action), trim(p_entity_type), p_entity_id,
          coalesce(p_details, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;

-- 4e. Atomic staff operations. Each function performs a database update and
--     the corresponding audit insert in a single transaction. If the audit
--     insert fails, the entire transaction rolls back.
--     All functions check staff authorization internally and derive the
--     actor from auth.uid() — never from client-supplied input.

-- 4e-i. Update item status with audit (staff only).
create or replace function public.update_item_status(
  p_item_id   uuid,
  p_new_status public.item_status,
  p_remarks   jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old_status public.item_status;
begin
  if not public.is_staff() then
    raise exception 'Only custodian or admin may update item status';
  end if;

  -- Verify target record exists and capture current status.
  select status into v_old_status
  from public.items
  where id = p_item_id
  for update;

  if not found then
    raise exception 'Item not found';
  end if;

  -- Sprint 11: 'returned' is not a staff-selectable transition. An item may
  -- only become 'returned' as part of an atomic handover completion
  -- (mark_handover_verified), which also closes the handover. Setting it here
  -- would leave a live handover code for an item already back with its owner.
  if p_new_status = 'returned' then
    raise exception 'Item return must be recorded by completing its handover (mark_handover_verified)';
  end if;

  -- Validate permitted state transitions.
  if v_old_status = 'reported' and p_new_status = 'in_custody' then
    null; -- allowed: custodian takes item into custody
  elsif v_old_status = 'in_custody' and p_new_status = 'claimed' then
    -- Sprint 11: 'claimed' must be backed by an approved claim, otherwise the
    -- item is earmarked for a claimant nobody approved.
    if not exists (
      select 1 from public.claims
      where item_id = p_item_id and claim_status = 'approved'
    ) then
      raise exception 'Item cannot be marked claimed without an approved claim';
    end if;
  -- NOTE: there is deliberately no 'claimed' -> 'returned' branch here; the
  -- guard above rejects that target. Return is recorded by completing the
  -- handover (mark_handover_verified), which performs the transition atomically.
  elsif v_old_status = 'returned' and p_new_status = 'disposed' then
    null; -- allowed: item disposed per retention
  elsif v_old_status = 'reported' and p_new_status = 'disposed' then
    null; -- allowed: item disposed without custody
  else
    raise exception 'Invalid item status transition from % to %', v_old_status, p_new_status;
  end if;

  -- Perform the update.
  update public.items
  set status = p_new_status,
      updated_at = now()
  where id = p_item_id;

  -- Write audit record atomically.
  perform public.record_audit(
    'item_status_changed',
    'item',
    p_item_id,
    jsonb_build_object('old_status', v_old_status, 'new_status', p_new_status, 'remarks', coalesce(p_remarks, '{}'::jsonb))
  );
end;
$$;

-- 4e-ii. Update claim status with audit (staff only).
create or replace function public.update_claim_status(
  p_claim_id   uuid,
  p_new_status public.claim_status,
  p_remarks    jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old_status  public.claim_status;
  v_claimant_id uuid;
  v_item_id     uuid;
  v_item_lock   uuid;
begin
  if not public.is_staff() then
    raise exception 'Only custodian or admin may update claim status';
  end if;

  -- Verify target record exists and capture current status + claimant + item.
  select claim_status, claimant_id, item_id
    into v_old_status, v_claimant_id, v_item_id
  from public.claims
  where id = p_claim_id
  for update;

  if not found then
    raise exception 'Claim not found';
  end if;

  -- Validate permitted state transitions.
  if v_old_status = 'pending' and p_new_status = 'approved' then
    null; -- allowed: claim approved
  elsif v_old_status = 'pending' and p_new_status = 'rejected' then
    null; -- allowed: claim rejected
  else
    raise exception 'Invalid claim status transition from % to %', v_old_status, p_new_status;
  end if;

  -- Sprint 11: serialize approvals per item.
  --
  -- Locking only the claim row let two staff approve two DIFFERENT pending
  -- claims on the same item concurrently: each saw the other claim as
  -- 'pending' and both committed, leaving one item with two approved
  -- claimants. Locking the parent item row makes those approvals wait for
  -- each other and the re-check below then rejects the second one.
  -- The index claims_one_approved_per_item is the database-level backstop.
  --
  -- Lock order is claims -> items here; no other function takes items ->
  -- claims, so this ordering cannot deadlock.
  if p_new_status = 'approved' then
    select id into v_item_lock
    from public.items
    where id = v_item_id
    for update;

    if v_item_lock is null then
      raise exception 'Item not found for claim';
    end if;

    if exists (
      select 1 from public.claims
      where item_id = v_item_id
        and claim_status = 'approved'
        and id <> p_claim_id
    ) then
      raise exception 'Another claim for this item is already approved';
    end if;
  end if;

  -- Perform the update.
  --
  -- Sprint 11: verification_notes is the CLAIMANT's submitted evidence and is
  -- no longer overwritten with the staff remarks JSON (that destroyed the
  -- member's proof at decision time). Staff remarks are kept in the
  -- 'claim_decided' audit details below.
  update public.claims
  set claim_status = p_new_status,
      updated_at = now()
  where id = p_claim_id;

  -- Write audit record atomically.
  perform public.record_audit(
    'claim_decided',
    'claim',
    p_claim_id,
    jsonb_build_object('old_status', v_old_status, 'new_status', p_new_status, 'claimant_id', v_claimant_id, 'remarks', coalesce(p_remarks, '{}'::jsonb))
  );
end;
$$;

-- 4e-iii. Complete a handover atomically (staff only).
--
-- Sprint 11: this is now the ONLY operation that returns an item. It consumes
-- the code, closes the handover and flips the item to 'returned' in ONE
-- transaction, so a completed handover and a returned item can never
-- disagree. Preconditions are checked under row locks:
--   * the handover must be linked to an APPROVED claim for the SAME item;
--   * the item must be in 'claimed' (the only legal predecessor of
--     'returned').
-- A second handover for the same item therefore fails instead of
-- double-returning it.
--
-- It returns boolean and does NOT raise on a wrong code: raising would roll
-- back the failed-attempt row and defeat the rate limit. Every other failure
-- still raises and rolls the whole transaction back.
--
-- Return type changes void -> boolean, so the old definition is dropped first
-- (CREATE OR REPLACE cannot change a return type). Grants are re-applied in
-- section 7.
drop function if exists public.mark_handover_verified(uuid, text, jsonb);

create or replace function public.mark_handover_verified(
  p_handover_id uuid,
  p_code        text,
  p_remarks     jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hash          text;
  v_used          boolean;
  v_expires_at    timestamptz;
  v_item_id       uuid;
  v_claim_id      uuid;
  v_attempts      int;
  v_claim_status  public.claim_status;
  v_claim_item_id uuid;
  v_item_status   public.item_status;
begin
  if not public.is_staff() then
    raise exception 'Only custodian or admin may complete handovers';
  end if;

  -- Rate limiting: same window/policy as verify_handover_code().
  select count(*) into v_attempts
  from public.handover_verification_attempts
  where handover_id = p_handover_id
    and attempt_at >= now() - interval '15 minutes';

  if v_attempts >= 5 then
    raise exception 'Too many failed verification attempts. Try again later.';
  end if;

  -- Lock the handover: the single atomic consume point for this code.
  select h.handover_code_hash, h.used, h.expires_at, h.item_id, h.claim_id
    into v_hash, v_used, v_expires_at, v_item_id, v_claim_id
  from public.handovers h
  where h.id = p_handover_id
  for update;

  if not found then
    raise exception 'Handover not found';
  end if;

  if v_used then
    raise exception 'Handover code already used';
  end if;

  if v_expires_at is null or now() > v_expires_at then
    raise exception 'Handover code expired';
  end if;

  if encode(sha256(convert_to(p_code, 'UTF8')), 'hex') <> v_hash then
    -- Record the failed attempt and RETURN (do not raise) so this row commits.
    insert into public.handover_verification_attempts (handover_id, attempt_at)
    values (p_handover_id, now());
    return false;
  end if;

  -- Consistency preconditions: approved claim, same item. A plain read is
  -- enough — claim decisions are monotonic (pending -> approved/rejected),
  -- so an approved claim cannot revert underneath us.
  if v_claim_id is null then
    raise exception 'Handover is not linked to a claim; it cannot be completed without an approved claim';
  end if;

  select c.claim_status, c.item_id
    into v_claim_status, v_claim_item_id
  from public.claims c
  where c.id = v_claim_id;

  if not found then
    raise exception 'Claim for this handover no longer exists';
  end if;

  if v_claim_item_id <> v_item_id then
    raise exception 'Handover item does not match its claim';
  end if;

  if v_claim_status <> 'approved' then
    raise exception 'Claim must be approved before its handover can be completed (current: %)', v_claim_status;
  end if;

  -- Lock the item and require 'claimed'. The lock serializes two handovers
  -- for the same item: the second one sees 'returned' and fails.
  select status into v_item_status
  from public.items
  where id = v_item_id
  for update;

  if not found then
    raise exception 'Item for this handover no longer exists';
  end if;

  if v_item_status <> 'claimed' then
    raise exception 'Item must be in claimed status before handover completion (current: %)', v_item_status;
  end if;

  -- One atomic state change: handover + item together.
  update public.handovers
  set used = true,
      used_at = now(),
      handover_status = 'completed',
      handed_over_at = now()
  where id = p_handover_id;

  update public.items
  set status = 'returned',
      updated_at = now()
  where id = v_item_id;

  -- Both audit rows are in the same transaction: if either insert fails, the
  -- handover and item changes roll back too.
  perform public.record_audit(
    'handover_verified',
    'handover',
    p_handover_id,
    jsonb_build_object(
      'item_id', v_item_id,
      'claim_id', v_claim_id,
      'remarks', coalesce(p_remarks, '{}'::jsonb)
    )
  );

  perform public.record_audit(
    'item_status_changed',
    'item',
    v_item_id,
    jsonb_build_object(
      'old_status', 'claimed',
      'new_status', 'returned',
      'handover_id', p_handover_id,
      'remarks', coalesce(p_remarks, '{}'::jsonb)
    )
  );

  return true;
end;
$$;

-- 4e-iv. Issue a handover code (staff only).
--
-- Sprint 11: replaces the client-side handover insert in
-- handoverService.generateCode(), which could never succeed — it called a
-- non-existent encode_sha256 RPC, stored that call's { data, error } object
-- into a text column, and omitted the NOT NULL custodian_id. Generating the
-- code and its hash server-side also stops a client from choosing the stored
-- hash. The plaintext code is returned exactly once to the staff caller;
-- only its SHA-256 digest is stored.
create or replace function public.create_handover(
  p_item_id   uuid,
  p_claim_id  uuid,
  p_ttl_hours int default 24
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code         text;
  v_claim_status public.claim_status;
  v_claim_item   uuid;
  v_item_status  public.item_status;
  v_handover_id  uuid;
begin
  if not public.is_staff() then
    raise exception 'Only custodian or admin may issue handover codes';
  end if;

  if p_claim_id is null then
    raise exception 'A handover code must be issued for an approved claim';
  end if;

  if p_ttl_hours is null or p_ttl_hours < 1 or p_ttl_hours > 168 then
    raise exception 'p_ttl_hours must be between 1 and 168';
  end if;

  select c.claim_status, c.item_id
    into v_claim_status, v_claim_item
  from public.claims c
  where c.id = p_claim_id;

  if not found then
    raise exception 'Claim not found';
  end if;

  if v_claim_item <> p_item_id then
    raise exception 'Claim does not belong to the given item';
  end if;

  if v_claim_status <> 'approved' then
    raise exception 'Claim must be approved before a handover code is issued (current: %)', v_claim_status;
  end if;

  select i.status into v_item_status
  from public.items i
  where i.id = p_item_id;

  if not found then
    raise exception 'Item not found';
  end if;

  if v_item_status not in ('in_custody', 'claimed') then
    raise exception 'Item must be in custody or claimed to issue a handover code (current: %)', v_item_status;
  end if;

  -- 6-digit code from a CSPRNG. gen_random_uuid() (pg_catalog, strong RNG)
  -- supplies 32 random bits; no pgcrypto dependency, and the code is never
  -- stored in plaintext (only its SHA-256 hex digest is).
  v_code := lpad(
    ((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint % 900000) + 100000)::text,
    6, '0'
  );

  insert into public.handovers (
    item_id, claim_id, custodian_id, handover_code_hash, handover_status, expires_at
  )
  values (
    p_item_id,
    p_claim_id,
    auth.uid(),
    encode(sha256(convert_to(v_code, 'UTF8')), 'hex'),
    'pending',
    now() + make_interval(hours => p_ttl_hours)
  )
  returning id into v_handover_id;

  perform public.record_audit(
    'handover_created',
    'handover',
    v_handover_id,
    jsonb_build_object(
      'item_id', p_item_id,
      'claim_id', p_claim_id,
      'ttl_hours', p_ttl_hours
    )
  );

  return v_code;
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. VIEWS (public-safe projections)
-- ----------------------------------------------------------------------------
-- SECURITY MODEL FOR VIEWS (critical — read carefully):
--
-- These are INTENTIONALLY owner views (security_invoker = false, the
-- Postgres default). An owner view executes with the VIEW OWNER's privileges
-- (postgres) and therefore BYPASSes the base tables' RLS. That is exactly
-- what we want here, because these views are public read surfaces:
--
--   * items_public_view  -> lets anon + members browse ALL public items.
--     (The base `items` table has no anon SELECT policy and only
--      self/staff SELECT, so a security_invoker=true view would return ZERO
--      rows to anon and only the caller's own rows to members — breaking
--      public browsing. Owner view + column projection is the fix.)
--   * profiles_public_view -> public directory of names/roles/avatars.
--   * handovers_mine -> each caller sees only their own handovers (filtered
--     by auth.uid() in the view body), without the code hash.
--
-- Because owner views bypass base RLS, security comes ENTIRELY from the
-- COLUMN PROJECTION: sensitive columns are never part of the view, so they
-- can never be returned through it.
--   - items_public_view omits:  hidden_details, shelf_location
--   - profiles_public_view omits: email, phone, student_id
--   - handovers_mine omits:      handover_code_hash (and is self-scoped)
--
-- Consequence (documented design decision): staff/admin must query the BASE
-- tables (items / profiles / handovers), NOT these views, to see the
-- sensitive fields. These views are only for public / self-scoped reads.
--
-- Idempotency: on a fresh project these views do not exist; the
-- `drop ... if exists` keeps the file safe to re-run.
drop view if exists public.profiles_public_view;
drop view if exists public.items_public_view;
drop view if exists public.handovers_mine;

-- Public profile directory. Deliberately omits email, phone, student_id so
-- members can display names/avatars/roles without leaking private data.
create view public.profiles_public_view
as
select p.id, p.full_name, p.role, p.avatar_url, p.created_at
from public.profiles p;

-- Public items listing. Deliberately omits hidden_details and
-- shelf_location so private ownership information can never leak through
-- public/member item queries. Staff query the base table instead.
create view public.items_public_view
as
select
  i.id, i.tag_number, i.type, i.category, i.title, i.description,
  i.color, i.brand, i.photo_url, i.date_lost_or_found, i.location,
  i.status, i.created_by, i.created_at, i.updated_at
from public.items i;

-- A claimant's own handover progress, without exposing the code hash.
create view public.handovers_mine
as
select h.id, h.item_id, h.claim_id, h.handover_status, h.handed_over_at, h.created_at
from public.handovers h
join public.claims c on c.id = h.claim_id
where c.claimant_id = auth.uid();

-- ----------------------------------------------------------------------------
-- 6. ROW LEVEL SECURITY
-- ----------------------------------------------------------------------------
alter table public.profiles   enable row level security;
alter table public.items      enable row level security;
alter table public.matches    enable row level security;
alter table public.claims     enable row level security;
alter table public.handovers  enable row level security;
alter table public.audit_logs enable row level security;
-- Trusted-code-only lookup table (event allowlist read by record_audit):
-- RLS enabled, NO policies, and all grants revoked in section 7 — app roles
-- get zero rows; postgres / service_role / SECURITY DEFINER functions read
-- it directly.
alter table public.audit_event_types enable row level security;

-- Note: the three *_view objects above are OWNER views (security_invoker =
-- false, the Postgres default). Owner views execute as the view owner and
-- therefore do NOT support view-level RLS; their access control comes from
-- (a) the explicit grants below and (b) the column projection, which simply
-- never includes the sensitive columns. No "alter view ... enable row level
-- security" and no view policies are created on purpose.

-- profiles ---------------------------------------------------------------
create policy "profiles_select_self"   on public.profiles for select to authenticated
  using (auth.uid() = id);
create policy "profiles_select_staff"  on public.profiles for select to authenticated
  using (public.is_staff());
create policy "profiles_insert_self"   on public.profiles for insert to authenticated
  with check (auth.uid() = id);
create policy "profiles_update_self"   on public.profiles for update to authenticated
  using (auth.uid() = id) with check (auth.uid() = id);

-- items --------------------------------------------------------------------
create policy "items_select_self"   on public.items for select to authenticated
  using (auth.uid() = created_by);
create policy "items_select_staff"  on public.items for select to authenticated
  using (public.is_staff());
create policy "items_insert_self"   on public.items for insert to authenticated
  with check (auth.uid() = created_by);
create policy "items_update_self"   on public.items for update to authenticated
  using (auth.uid() = created_by and status = 'reported');
create policy "items_update_staff"  on public.items for update to authenticated
  using (public.is_staff());
create policy "items_delete_admin"  on public.items for delete to authenticated
  using (public.is_admin());

-- matches ------------------------------------------------------------------
create policy "matches_select_auth"    on public.matches for select to authenticated
  using (true);
create policy "matches_insert_auth"    on public.matches for insert to authenticated
  with check (true);
create policy "matches_update_staff"   on public.matches for update to authenticated
  using (public.is_staff());
create policy "matches_delete_admin"   on public.matches for delete to authenticated
  using (public.is_admin());

-- claims --------------------------------------------------------------------
create policy "claims_select_own_or_staff" on public.claims for select to authenticated
  using (auth.uid() = claimant_id or public.is_staff());
create policy "claims_insert_own"          on public.claims for insert to authenticated
  with check (auth.uid() = claimant_id);
create policy "claims_update_staff"        on public.claims for update to authenticated
  using (public.is_staff());

-- handovers ----------------------------------------------------------------
create policy "handovers_select_staff" on public.handovers for select to authenticated
  using (public.is_staff());
create policy "handovers_insert_staff" on public.handovers for insert to authenticated
  with check (auth.uid() = custodian_id and public.is_staff());
create policy "handovers_update_staff" on public.handovers for update to authenticated
  using (public.is_staff());

-- audit_logs (append-only, trusted-writer only) ---------------------------
create policy "audit_select_admin" on public.audit_logs for select to authenticated
  using (public.is_admin());
-- Hardened (AUDIT-02 + permission review F-2): audit_logs has DELIBERATELY
-- NO INSERT policy.
--   * the former "audit_insert_self" (any member could spam the log) and
--     "audit_insert_staff" (staff could fabricate arbitrary self-attributed
--     events) are both removed — dropped explicitly so the statement also
--     applies to already-deployed projects, no-op on a fresh one;
--   * the table-level INSERT grant is revoked from PUBLIC, anon and
--     authenticated in section 7, so no client role can write audit rows
--     directly even if a policy were ever misconfigured.
-- Audit rows are therefore written ONLY by trusted operations:
--   * record_audit() (section 4d) — staff guard + allowlisted event types
--     (public.audit_event_types) + actor pinned to auth.uid(): the only
--     client-reachable audit writer;
--   * set_user_role() (section 4b) — admin-guarded, writes its own row;
--   * trusted backend (service_role / postgres / Edge Functions) — insert
--     directly, bypassing RLS. Keep the service_role key server-side only:
--     an RLS policy is NOT a substitute for protecting that credential.
-- No UPDATE / DELETE policy or grant exists for app roles: the log is
-- append-only (section 7).
drop policy if exists "audit_insert_self"  on public.audit_logs;
drop policy if exists "audit_insert_staff" on public.audit_logs;

-- Public views (owner views — access via grants, safety via projection) ----
-- Explicit grants make the intended readers obvious and do not depend on
-- Supabase default privileges:
--   * the two *_public_view views: anon + authenticated may SELECT the
--     public field sets (sensitive columns are not in the projection).
--   * handovers_mine: authenticated only (anon gets no rows anyway because
--     auth.uid() is null for them).
grant select on public.profiles_public_view to anon, authenticated;
grant select on public.items_public_view    to anon, authenticated;
grant select on public.handovers_mine       to authenticated;

-- ----------------------------------------------------------------------------
-- 7. HARDENING — least-privilege grants for tables AND functions.
-- Two defaults to trim:
--   * Supabase default privileges grant ALL on new public-schema tables to
--     anon / authenticated / service_role;
--   * PostgreSQL grants EXECUTE on new functions to PUBLIC (i.e. everyone,
--     including anon) unless explicitly revoked.
-- Supabase may additionally carry SEPARATE DIRECT grants to the named roles
-- (anon / authenticated / service_role) that a PUBLIC-only revoke would not
-- remove, so every revoke below names the roles explicitly.
-- 7a. Tables: audit_logs is append-only, trusted-code writers only.
--     No app role gets direct INSERT; every client-reachable audit write
--     flows through record_audit(), which pins the actor to auth.uid().
--     service_role KEEPS SELECT+INSERT on audit_logs on purpose: it is the
--     trusted backend write path (Edge Functions / server tooling).
-- 7b. audit_event_types is trusted-code-only allowlist data, read by the
--     record_audit() definer (owner postgres). No client-facing role — not
--     even service_role — needs access; new event types are added by
--     postgres-level backend work only.
-- 7c. Functions: revoke EXECUTE from PUBLIC AND from every named app role,
--     then grant back ONLY to the intended callers.
--     * Triggers fire WITHOUT an EXECUTE privilege check, so the
--       handle_new_user / set_updated_at / protect_profile_fields /
--       audit_claim_submitted revokes cannot break trigger behaviour; they
--       get no client grants at all.
--     * is_admin()/is_staff() are called inside RLS policy expressions,
--       which evaluate as the *calling* role — authenticated must keep
--       EXECUTE or every staff/admin-gated policy fails.
--     * NO EXECUTE is granted to service_role: PostgREST RPC calls run as
--       anon/authenticated, and record_audit() / set_user_role() /
--       verify_handover_code() all rely on auth.uid() (JWT sub claim),
--       which is null for service_role requests, so a service_role caller
--       would fail their internal guards anyway. If a future Edge
--       Function must invoke an RPC, grant EXECUTE to service_role then
--       and document it (see MEMBER_1_DEPLOYMENT_CHECKLIST.md §6).
-- ----------------------------------------------------------------------------
revoke update, delete, truncate on public.audit_logs from anon, authenticated, service_role;
revoke insert on public.audit_logs from public, anon, authenticated;
revoke delete on public.items     from anon, authenticated;
revoke delete on public.matches   from anon, authenticated;
revoke delete on public.claims    from anon, authenticated;
revoke delete on public.handovers from anon, authenticated;

revoke all on public.audit_event_types from public, anon, authenticated, service_role;

revoke execute on function public.handle_new_user()                      from public, anon, authenticated, service_role;
revoke execute on function public.set_updated_at()                       from public, anon, authenticated, service_role;
revoke execute on function public.protect_profile_fields()               from public, anon, authenticated, service_role;
revoke execute on function public.is_admin()                             from public, anon, authenticated, service_role;
revoke execute on function public.is_staff()                             from public, anon, authenticated, service_role;
revoke execute on function public.set_user_role(uuid, public.user_role)  from public, anon, authenticated, service_role;
revoke execute on function public.verify_handover_code(uuid, text)       from public, anon, authenticated, service_role;
revoke execute on function public.record_audit(text, text, uuid, jsonb)  from public, anon, authenticated, service_role;
revoke execute on function public.update_item_status(uuid, public.item_status, jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.update_claim_status(uuid, public.claim_status, jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.mark_handover_verified(uuid, text, jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.create_handover(uuid, uuid, int)          from public, anon, authenticated, service_role;
-- Trigger-only (Sprint 11 claim audit): no role may call it directly.
revoke execute on function public.audit_claim_submitted()                   from public, anon, authenticated, service_role;

-- Explicit grants for intended callers only (anon gets nothing; see 7c).
grant execute on function public.is_admin()                             to authenticated;
grant execute on function public.is_staff()                              to authenticated;
grant execute on function public.set_user_role(uuid, public.user_role)  to authenticated;
grant execute on function public.verify_handover_code(uuid, text)       to authenticated;
grant execute on function public.record_audit(text, text, uuid, jsonb)  to authenticated;
grant execute on function public.update_item_status(uuid, public.item_status, jsonb) to authenticated;
grant execute on function public.update_claim_status(uuid, public.claim_status, jsonb) to authenticated;
grant execute on function public.mark_handover_verified(uuid, text, jsonb) to authenticated;
grant execute on function public.create_handover(uuid, uuid, int)          to authenticated;
