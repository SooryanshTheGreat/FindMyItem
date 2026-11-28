-- =============================================================================
-- Member 3 canonical alignment — part 2 of 2: columns, constraints, RPCs
-- =============================================================================
-- Depends on 20261129090000_member3_enum_values.sql (run that first).
--
-- Design rules applied here:
--   * canonical `supabase/schema.sql` names are kept (`claim_status`,
--     `verification_notes`, `handover_status`, `handover_code_hash`,
--     `used`/`used_at`/`handed_over_at`) — no parallel vocabulary;
--   * only columns Member 3's real workflows need are added;
--   * every RPC is SECURITY DEFINER with a pinned search_path, validates the
--     actor's database role (never a client-supplied role string), locks rows
--     it mutates, and writes audit rows itself inside the same transaction;
--   * `auth.uid()` is pinned when present, so an authenticated caller cannot
--     pass somebody else's id. Server-side calls (service_role) have no
--     auth.uid(); for those the actor is the explicit, role-checked parameter
--     — the service-role key never reaches the browser (src/lib/supabaseAdmin.js
--     throws when imported in a browser, and the secret is scanned out of dist).
--
-- One data-repair step is included and is idempotent: duplicate *active*
-- claims by the same claimant on the same item are marked `rejected` before
-- the partial unique index is created, and duplicate match pairs are pruned to
-- the oldest row before the unique pair index is created. Nothing is deleted
-- from claims.
-- =============================================================================

-- ----------------------------------------------------------------------------
-- 1. Columns
-- ----------------------------------------------------------------------------
alter table public.claims add column if not exists admin_remarks text not null default '';
alter table public.claims add column if not exists reviewed_by uuid
  references public.profiles (id) on delete set null;
alter table public.claims add column if not exists reviewed_at timestamptz;

alter table public.handovers add column if not exists hash_version int not null default 1;
alter table public.handovers add column if not exists failed_attempts int not null default 0;
alter table public.handovers add column if not exists is_locked boolean not null default false;
alter table public.handovers add column if not exists locked_at timestamptz;
alter table public.handovers add column if not exists id_verified boolean not null default false;
alter table public.handovers add column if not exists verified_at timestamptz;

alter table public.items add column if not exists custodian_id uuid
  references public.profiles (id) on delete set null;
alter table public.items add column if not exists pre_claim_status public.item_status;
-- Circular by design (claims.item_id -> items, items.active_claim_id -> claims).
-- Both tables already exist, and ON DELETE SET NULL on this side means deleting
-- a claim never cascades into deleting its item.
alter table public.items add column if not exists active_claim_id uuid
  references public.claims (id) on delete set null;

-- The stale-handover job can run without a human actor. Canonical
-- audit_logs.actor_id was NOT NULL, which made a system-attributed row
-- impossible; nullable actor_id + the events below preserve the audit trail
-- instead of silently dropping it.
alter table public.audit_logs alter column actor_id drop not null;

-- ----------------------------------------------------------------------------
-- 2. New canonical audit event types (allowlist stays authoritative)
-- ----------------------------------------------------------------------------
insert into public.audit_event_types (action, entity_type, description) values
  ('handover_failed', 'handover', 'handover code rejected, attempt counted or OTP locked (staff)'),
  ('claim_expired',   'claim',    'claim closed because its handover OTP expired unused (system)')
on conflict (action, entity_type) do nothing;

-- ----------------------------------------------------------------------------
-- 3. Constraints / indexes
-- ----------------------------------------------------------------------------
-- Supersede duplicate active claims (data repair, not deletion).
with ranked as (
  select id,
         row_number() over (
           partition by item_id, claimant_id
           order by created_at, id
         ) as rn
  from public.claims
  where claim_status in ('pending', 'approved', 'admin_review')
)
update public.claims c
   set claim_status = 'rejected',
       admin_remarks = case
         when c.admin_remarks = '' then 'Duplicate active claim superseded by migration 20261129090500.'
         else c.admin_remarks
       end,
       updated_at = now()
  from ranked r
 where c.id = r.id
   and r.rn > 1;

create unique index if not exists claims_one_active_per_claimant
  on public.claims (item_id, claimant_id)
  where claim_status in ('pending', 'approved', 'admin_review');

-- Duplicate match pairs: keep the oldest row per pair, then forbid new dupes.
delete from public.matches m
 using public.matches d
 where m.lost_item_id = d.lost_item_id
   and m.found_item_id = d.found_item_id
   and m.created_at > d.created_at;

create unique index if not exists matches_pair_uniq
  on public.matches (lost_item_id, found_item_id);

create index if not exists items_custodian_idx on public.items (custodian_id);
create index if not exists handovers_status_idx on public.handovers (handover_status);

-- ----------------------------------------------------------------------------
-- 4. RPCs
-- ----------------------------------------------------------------------------

-- 4a. Approve a claim, claim its item, optionally reject competitors and
--     optionally issue the first handover OTP — one transaction.
create or replace function public.approve_claim_atomically(
  p_claim_id            uuid,
  p_reviewer_id         uuid,
  p_admin_remarks       text,
  p_handover_code_hash  text,
  p_expires_at          timestamptz,
  p_answer_match_score  int,
  p_reject_competing    boolean,
  p_hash_version        int
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_actor           uuid := auth.uid();
  v_role            public.user_role;
  v_claim           public.claims;
  v_item            public.items;
  v_handover        public.handovers;
  v_old_claim       public.claim_status;
  v_old_item        public.item_status;
  v_rejected        int := 0;
begin
  if v_actor is not null and v_actor <> p_reviewer_id then
    raise exception 'unauthorized: reviewer does not match authenticated user';
  end if;

  select role into v_role from public.profiles where id = p_reviewer_id;
  if v_role is null or v_role not in ('custodian', 'admin') then
    raise exception 'unauthorized: staff role required';
  end if;

  select * into v_claim from public.claims where id = p_claim_id for update;
  if not found then
    raise exception 'Claim not found';
  end if;

  if v_claim.claim_status not in ('pending', 'admin_review') then
    raise exception 'Claim cannot be approved from status %', v_claim.claim_status;
  end if;

  if v_claim.claim_status = 'admin_review' and v_role <> 'admin' then
    raise exception 'unauthorized: only an admin may decide a claim in admin_review';
  end if;

  select * into v_item from public.items where id = v_claim.item_id for update;
  if not found then
    raise exception 'Item not found';
  end if;

  if v_item.status in ('returned', 'disposed') then
    raise exception 'Cannot approve claim: item is in terminal status %', v_item.status;
  end if;

  if v_item.status = 'claimed'
     and v_item.active_claim_id is not null
     and v_item.active_claim_id <> p_claim_id then
    raise exception 'Another claim for this item is already approved';
  end if;

  if exists (
    select 1 from public.claims
    where item_id = v_item.id
      and claim_status = 'approved'
      and id <> p_claim_id
  ) then
    raise exception 'Another claim for this item is already approved';
  end if;

  v_old_claim := v_claim.claim_status;
  v_old_item  := v_item.status;

  update public.claims
     set claim_status  = 'approved',
         admin_remarks = coalesce(p_admin_remarks, ''),
         reviewed_by   = p_reviewer_id,
         reviewed_at   = now(),
         updated_at    = now()
   where id = p_claim_id
  returning * into v_claim;

  update public.items
     set status           = 'claimed',
         pre_claim_status = case when v_old_item = 'claimed' then pre_claim_status else v_old_item end,
         active_claim_id  = p_claim_id,
         custodian_id     = coalesce(custodian_id, p_reviewer_id),
         updated_at       = now()
   where id = v_item.id
  returning * into v_item;

  if coalesce(p_reject_competing, false) then
    with rejected as (
      update public.claims
         set claim_status  = 'rejected',
             admin_remarks = 'Another claim was approved for this item.',
             reviewed_by   = p_reviewer_id,
             reviewed_at   = now(),
             updated_at    = now()
       where item_id = v_item.id
         and id <> p_claim_id
         and claim_status in ('pending', 'admin_review')
      returning id
    )
    select count(*) into v_rejected from rejected;
  end if;

  if p_handover_code_hash is not null and btrim(p_handover_code_hash) <> '' then
    update public.handovers
       set handover_status = 'void'
     where claim_id = p_claim_id
       and handover_status = 'pending';

    insert into public.handovers (
      item_id, claim_id, custodian_id, handover_code_hash,
      handover_status, expires_at, hash_version
    )
    values (
      v_item.id, p_claim_id, p_reviewer_id, p_handover_code_hash,
      'pending',
      coalesce(p_expires_at, now() + interval '48 hours'),
      coalesce(p_hash_version, 1)
    )
    returning * into v_handover;

    insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
    values (
      p_reviewer_id, 'handover_created', 'handover', v_handover.id,
      jsonb_build_object(
        'item_id', v_item.id,
        'claim_id', p_claim_id,
        'hash_version', v_handover.hash_version,
        'expires_at', v_handover.expires_at
      )
    );
  end if;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (
    p_reviewer_id, 'claim_decided', 'claim', p_claim_id,
    jsonb_build_object(
      'old_status', v_old_claim,
      'new_status', 'approved',
      'admin_remarks', coalesce(p_admin_remarks, ''),
      'answer_match_score', p_answer_match_score,
      'rejected_competing_claims', v_rejected
    )
  );

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (
    p_reviewer_id, 'item_status_changed', 'item', v_item.id,
    jsonb_build_object(
      'old_status', v_old_item,
      'new_status', 'claimed',
      'claim_id', p_claim_id
    )
  );

  return jsonb_build_object(
    'claim', to_jsonb(v_claim),
    'item', to_jsonb(v_item),
    'handover', case when v_handover.id is null then null else to_jsonb(v_handover) end,
    'rejected_competing', v_rejected
  );
end;
$$;

-- 4b. Resolve a claim escalated to admin_review. ADMIN only.
create or replace function public.resolve_admin_review_claim(
  p_claim_id           uuid,
  p_admin_id           uuid,
  p_action             text,
  p_remarks            text,
  p_handover_code_hash text,
  p_expires_at         timestamptz,
  p_hash_version       int
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_actor     uuid := auth.uid();
  v_role      public.user_role;
  v_claim     public.claims;
  v_item      public.items;
  v_handover  public.handovers;
  v_action    text := upper(btrim(coalesce(p_action, '')));
  v_old_item  public.item_status;
begin
  if v_actor is not null and v_actor <> p_admin_id then
    raise exception 'unauthorized: admin does not match authenticated user';
  end if;

  select role into v_role from public.profiles where id = p_admin_id;
  if v_role is distinct from 'admin' then
    raise exception 'unauthorized: only an admin may resolve an admin_review claim';
  end if;

  select * into v_claim from public.claims where id = p_claim_id for update;
  if not found then
    raise exception 'Claim not found';
  end if;

  if v_claim.claim_status <> 'admin_review' then
    raise exception 'Claim is not in admin_review (current: %)', v_claim.claim_status;
  end if;

  select * into v_item from public.items where id = v_claim.item_id for update;
  if not found then
    raise exception 'Item not found';
  end if;
  v_old_item := v_item.status;

  if v_action = 'REISSUE_OTP' then
    if p_handover_code_hash is null or btrim(p_handover_code_hash) = '' then
      raise exception 'REISSUE_OTP requires a handover code hash';
    end if;

    update public.claims
       set claim_status = 'approved',
           admin_remarks = coalesce(p_remarks, admin_remarks),
           reviewed_by = p_admin_id,
           reviewed_at = now(),
           updated_at = now()
     where id = p_claim_id
    returning * into v_claim;

    update public.handovers set handover_status = 'void'
     where claim_id = p_claim_id and handover_status = 'pending';

    insert into public.handovers (
      item_id, claim_id, custodian_id, handover_code_hash,
      handover_status, expires_at, hash_version
    )
    values (
      v_item.id, p_claim_id, p_admin_id, p_handover_code_hash,
      'pending',
      coalesce(p_expires_at, now() + interval '48 hours'),
      coalesce(p_hash_version, 1)
    )
    returning * into v_handover;

    insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
    values (
      p_admin_id, 'handover_created', 'handover', v_handover.id,
      jsonb_build_object('item_id', v_item.id, 'claim_id', p_claim_id, 'reissued', true)
    );

    insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
    values (
      p_admin_id, 'claim_decided', 'claim', p_claim_id,
      jsonb_build_object('old_status', 'admin_review', 'new_status', 'approved',
                         'action', v_action, 'admin_remarks', coalesce(p_remarks, ''))
    );
  elsif v_action = 'REJECT_AND_RELEASE' then
    update public.claims
       set claim_status = 'rejected',
           admin_remarks = coalesce(p_remarks, ''),
           reviewed_by = p_admin_id,
           reviewed_at = now(),
           updated_at = now()
     where id = p_claim_id
    returning * into v_claim;

    update public.handovers set handover_status = 'void'
     where claim_id = p_claim_id and handover_status = 'pending';

    update public.items
       set status = coalesce(pre_claim_status, 'in_stock'),
           pre_claim_status = null,
           active_claim_id = null,
           updated_at = now()
     where id = v_item.id
    returning * into v_item;

    insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
    values (
      p_admin_id, 'claim_decided', 'claim', p_claim_id,
      jsonb_build_object('old_status', 'admin_review', 'new_status', 'rejected',
                         'action', v_action, 'admin_remarks', coalesce(p_remarks, ''))
    );

    insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
    values (
      p_admin_id, 'item_status_changed', 'item', v_item.id,
      jsonb_build_object('old_status', v_old_item, 'new_status', v_item.status,
                         'claim_id', p_claim_id, 'reason', 'claim_released')
    );
  else
    raise exception 'Unsupported admin_review action: %', v_action;
  end if;

  return jsonb_build_object(
    'action', v_action,
    'claim', to_jsonb(v_claim),
    'item', to_jsonb(v_item),
    'handover', case when v_handover.id is null then null else to_jsonb(v_handover) end
  );
end;
$$;

-- 4c. Issue (or re-issue) a handover OTP for an approved claim. Staff only.
--     Supersedes any previous pending handover so only one code can be live.
create or replace function public.issue_handover_otp_atomically(
  p_claim_id           uuid,
  p_generated_by       uuid,
  p_handover_code_hash text,
  p_expires_at         timestamptz,
  p_hash_version       int
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_actor    uuid := auth.uid();
  v_role     public.user_role;
  v_claim    public.claims;
  v_handover public.handovers;
begin
  if p_generated_by is null then
    raise exception 'unauthorized: generating staff member is required';
  end if;
  if v_actor is not null and v_actor <> p_generated_by then
    raise exception 'unauthorized: staff member does not match authenticated user';
  end if;

  select role into v_role from public.profiles where id = p_generated_by;
  if v_role is null or v_role not in ('custodian', 'admin') then
    raise exception 'unauthorized: staff role required';
  end if;

  if p_handover_code_hash is null or btrim(p_handover_code_hash) = '' then
    raise exception 'A handover code hash is required';
  end if;

  select * into v_claim from public.claims where id = p_claim_id for update;
  if not found then
    raise exception 'Claim not found';
  end if;

  if v_claim.claim_status <> 'approved' then
    raise exception 'Handover OTP can only be issued for an approved claim (current: %)', v_claim.claim_status;
  end if;

  update public.handovers set handover_status = 'void'
   where claim_id = p_claim_id and handover_status = 'pending';

  insert into public.handovers (
    item_id, claim_id, custodian_id, handover_code_hash,
    handover_status, expires_at, hash_version
  )
  values (
    v_claim.item_id, p_claim_id, p_generated_by, p_handover_code_hash,
    'pending',
    coalesce(p_expires_at, now() + interval '48 hours'),
    coalesce(p_hash_version, 1)
  )
  returning * into v_handover;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (
    p_generated_by, 'handover_created', 'handover', v_handover.id,
    jsonb_build_object('item_id', v_claim.item_id, 'claim_id', p_claim_id,
                       'hash_version', v_handover.hash_version)
  );

  return jsonb_build_object('handover', to_jsonb(v_handover));
end;
$$;

-- 4d. Verify an OTP and complete the handover atomically.
--     Attempt-limited (3), lockout -> admin_review, replay-proof, and a
--     failure never completes the handover. Returns a machine status.
create or replace function public.verify_handover_otp_atomically(
  p_claim_id     uuid,
  p_custodian_id uuid,
  p_otp_hash     text,
  p_id_verified  boolean,
  p_remarks      text
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_actor    uuid := auth.uid();
  v_role     public.user_role;
  v_claim    public.claims;
  v_item     public.items;
  v_handover public.handovers;
  v_attempts int;
  v_max      int := 3;
  v_old_item public.item_status;
begin
  if v_actor is not null and v_actor <> p_custodian_id then
    raise exception 'unauthorized: custodian does not match authenticated user';
  end if;

  select role into v_role from public.profiles where id = p_custodian_id;
  if v_role is null or v_role not in ('custodian', 'admin') then
    raise exception 'unauthorized: staff role required';
  end if;

  select * into v_claim from public.claims where id = p_claim_id;
  if not found then
    return jsonb_build_object('status', 'NOT_FOUND');
  end if;

  select * into v_item from public.items where id = v_claim.item_id for update;
  if not found then
    return jsonb_build_object('status', 'NOT_FOUND');
  end if;

  if v_role = 'custodian'
     and v_item.custodian_id is not null
     and v_item.custodian_id <> p_custodian_id then
    raise exception 'unauthorized: not the assigned custodian for this item';
  end if;

  -- Lock the single live code for this claim.
  select * into v_handover
  from public.handovers
  where claim_id = p_claim_id
    and handover_status = 'pending'
  order by created_at desc
  limit 1
  for update;

  if not found then
    return jsonb_build_object('status', 'NOT_FOUND');
  end if;

  if v_handover.is_locked then
    return jsonb_build_object('status', 'LOCKED', 'attempts_remaining', 0);
  end if;

  if v_handover.used then
    return jsonb_build_object('status', 'INVALID', 'reason', 'Handover code already used');
  end if;

  if v_handover.expires_at is null or now() > v_handover.expires_at then
    update public.handovers
       set handover_status = 'void'
     where id = v_handover.id;

    if v_claim.claim_status = 'approved' then
      update public.claims
         set claim_status = 'admin_review', updated_at = now()
       where id = p_claim_id;
    end if;

    insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
    values (
      p_custodian_id, 'handover_voided', 'handover', v_handover.id,
      jsonb_build_object('item_id', v_item.id, 'reason', 'expired')
    );

    return jsonb_build_object('status', 'EXPIRED');
  end if;

  if not coalesce(p_id_verified, false) then
    return jsonb_build_object('status', 'ID_VERIFICATION_REQUIRED');
  end if;

  v_old_item := v_item.status;

  if p_otp_hash is null or p_otp_hash <> v_handover.handover_code_hash then
    v_attempts := v_handover.failed_attempts + 1;

    if v_attempts >= v_max then
      update public.handovers
         set failed_attempts = v_attempts,
             is_locked = true,
             locked_at = now()
       where id = v_handover.id;

      if v_claim.claim_status = 'approved' then
        update public.claims
           set claim_status = 'admin_review', updated_at = now()
         where id = p_claim_id;
      end if;

      insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
      values (
        p_custodian_id, 'handover_failed', 'handover', v_handover.id,
        jsonb_build_object('item_id', v_item.id, 'attempts', v_attempts,
                           'locked', true, 'remarks', coalesce(p_remarks, ''))
      );

      return jsonb_build_object('status', 'LOCKED', 'attempts_remaining', 0);
    end if;

    update public.handovers
       set failed_attempts = v_attempts
     where id = v_handover.id;

    insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
    values (
      p_custodian_id, 'handover_failed', 'handover', v_handover.id,
      jsonb_build_object('item_id', v_item.id, 'attempts', v_attempts,
                         'locked', false, 'remarks', coalesce(p_remarks, ''))
    );

    return jsonb_build_object(
      'status', 'INVALID',
      'attempts_remaining', v_max - v_attempts,
      'reason', 'Invalid handover code'
    );
  end if;

  if v_claim.claim_status <> 'approved' then
    raise exception 'Claim must be approved before its handover can be completed (current: %)', v_claim.claim_status;
  end if;

  if v_item.status <> 'claimed' then
    raise exception 'Item must be in claimed status before handover completion (current: %)', v_item.status;
  end if;

  update public.handovers
     set used = true,
         used_at = now(),
         handover_status = 'completed',
         handed_over_at = now(),
         id_verified = true,
         verified_at = now()
   where id = v_handover.id
  returning * into v_handover;

  update public.claims
     set claim_status = 'completed', updated_at = now()
   where id = p_claim_id
  returning * into v_claim;

  update public.items
     set status = 'returned',
         active_claim_id = null,
         updated_at = now()
   where id = v_item.id
  returning * into v_item;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (
    p_custodian_id, 'handover_verified', 'handover', v_handover.id,
    jsonb_build_object(
      'item_id', v_item.id,
      'claim_id', p_claim_id,
      'recipient_id', v_claim.claimant_id,
      'id_verified', true,
      'remarks', coalesce(p_remarks, '')
    )
  );

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (
    p_custodian_id, 'item_status_changed', 'item', v_item.id,
    jsonb_build_object('old_status', v_old_item, 'new_status', 'returned',
                       'handover_id', v_handover.id, 'claim_id', p_claim_id)
  );

  return jsonb_build_object(
    'status', 'VERIFIED',
    'handover', to_jsonb(v_handover),
    'claim', to_jsonb(v_claim),
    'item', to_jsonb(v_item)
  );
end;
$$;

-- 4e. Inventory status transitions with auto-rejection of waiting claims.
create or replace function public.update_inventory_status_atomically(
  p_item_id              uuid,
  p_new_status           public.item_status,
  p_actor_id             uuid,
  p_remarks              text,
  p_transfer_destination text
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_actor     uuid := auth.uid();
  v_role      public.user_role;
  v_item      public.items;
  v_old       public.item_status;
  v_rejected  int := 0;
begin
  if v_actor is not null and v_actor <> p_actor_id then
    raise exception 'unauthorized: actor does not match authenticated user';
  end if;

  select role into v_role from public.profiles where id = p_actor_id;
  if v_role is null or v_role not in ('custodian', 'admin') then
    raise exception 'unauthorized: staff role required';
  end if;

  select * into v_item from public.items where id = p_item_id for update;
  if not found then
    raise exception 'Item not found';
  end if;

  v_old := v_item.status;

  if v_old = p_new_status then
    raise exception 'Item is already in % status', p_new_status;
  end if;

  -- 'returned' is reserved for handover completion (canonical rule).
  if p_new_status = 'returned' then
    raise exception 'Item return must be recorded by completing its handover';
  end if;

  if not (
       (v_old = 'reported'   and p_new_status in ('in_custody', 'in_stock', 'disposed'))
    or (v_old = 'in_custody' and p_new_status in ('in_stock', 'claimed', 'disposed'))
    or (v_old = 'in_stock'   and p_new_status in ('in_custody', 'claimed', 'disposed', 'transferred'))
    or (v_old = 'claimed'    and p_new_status in ('in_stock', 'disposed'))
    or (v_old = 'returned'   and p_new_status = 'disposed')
    or (v_old = 'transferred' and p_new_status = 'disposed')
  ) then
    raise exception 'Invalid status transition from % to %', v_old, p_new_status;
  end if;

  if p_new_status = 'claimed' and not exists (
    select 1 from public.claims
    where item_id = p_item_id and claim_status = 'approved'
  ) then
    raise exception 'Item cannot be marked claimed without an approved claim';
  end if;

  if p_new_status in ('disposed', 'transferred') then
    with rejected as (
      update public.claims
         set claim_status = 'rejected',
             admin_remarks = 'Item was disposed or transferred before handover.',
             reviewed_at = now(),
             updated_at = now()
       where item_id = p_item_id
         and claim_status in ('pending', 'admin_review')
      returning id
    )
    select count(*) into v_rejected from rejected;

    update public.handovers set handover_status = 'void'
     where item_id = p_item_id and handover_status = 'pending';
  end if;

  update public.items
     set status = p_new_status,
         active_claim_id = case
           when p_new_status in ('disposed', 'transferred') then null
           when p_new_status = 'in_stock' then null
           else active_claim_id
         end,
         updated_at = now()
   where id = p_item_id
  returning * into v_item;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (
    p_actor_id, 'item_status_changed', 'item', p_item_id,
    jsonb_build_object(
      'old_status', v_old,
      'new_status', p_new_status,
      'remarks', coalesce(p_remarks, ''),
      'transfer_destination', p_transfer_destination,
      'auto_rejected_claims', v_rejected
    )
  );

  return jsonb_build_object(
    'item', to_jsonb(v_item),
    'auto_rejected_claims_count', v_rejected
  );
end;
$$;

-- 4f. Expire unused handover codes (fallback for projects without pg_cron).
create or replace function public.expire_stale_handovers(
  p_system_actor_id uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_handover_ids uuid[] := '{}';
  v_claim_ids    uuid[] := '{}';
  v_item_ids     uuid[] := '{}';
  v_h record;
begin
  if p_system_actor_id is not null and not exists (
    select 1 from public.profiles where id = p_system_actor_id
  ) then
    raise exception 'System actor profile not found';
  end if;

  for v_h in
    select h.id, h.claim_id, h.item_id, c.claim_status, c.id as claim_pk
    from public.handovers h
    join public.claims c on c.id = h.claim_id
    where h.handover_status = 'pending'
      and h.expires_at is not null
      and h.expires_at < now()
    for update of h
  loop
    update public.handovers set handover_status = 'void' where id = v_h.id;

    if v_h.claim_status = 'approved' then
      update public.claims
         set claim_status = 'expired', updated_at = now()
       where id = v_h.claim_id;

      update public.items
         set status = coalesce(pre_claim_status, 'in_stock'),
             pre_claim_status = null,
             active_claim_id = null,
             updated_at = now()
       where id = v_h.item_id
         and status = 'claimed';

      v_claim_ids := v_claim_ids || v_h.claim_id;
      v_item_ids  := v_item_ids || v_h.item_id;

      insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
      values (
        p_system_actor_id, 'claim_expired', 'claim', v_h.claim_id,
        jsonb_build_object('handover_id', v_h.id, 'item_id', v_h.item_id)
      );
    end if;

    insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
    values (
      p_system_actor_id, 'handover_voided', 'handover', v_h.id,
      jsonb_build_object('item_id', v_h.item_id, 'reason', 'expired_unused')
    );

    v_handover_ids := v_handover_ids || v_h.id;
  end loop;

  return jsonb_build_object(
    'expired_count', coalesce(array_length(v_handover_ids, 1), 0),
    'handover_ids', to_jsonb(v_handover_ids),
    'claim_ids', to_jsonb(v_claim_ids),
    'item_ids', to_jsonb(v_item_ids)
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. Privileges — least privilege, explicit callers only
-- ----------------------------------------------------------------------------
revoke execute on function public.approve_claim_atomically(uuid, uuid, text, text, timestamptz, int, boolean, int) from public, anon;
revoke execute on function public.resolve_admin_review_claim(uuid, uuid, text, text, text, timestamptz, int) from public, anon;
revoke execute on function public.issue_handover_otp_atomically(uuid, uuid, text, timestamptz, int) from public, anon;
revoke execute on function public.verify_handover_otp_atomically(uuid, uuid, text, boolean, text) from public, anon;
revoke execute on function public.update_inventory_status_atomically(uuid, public.item_status, uuid, text, text) from public, anon;
revoke execute on function public.expire_stale_handovers(uuid) from public, anon;

-- authenticated: in-app staff calls with their own JWT (auth.uid() is pinned).
-- service_role: the Express API, which has already authenticated the user and
-- passes that verified id as the actor parameter.
grant execute on function public.approve_claim_atomically(uuid, uuid, text, text, timestamptz, int, boolean, int) to authenticated, service_role;
grant execute on function public.resolve_admin_review_claim(uuid, uuid, text, text, text, timestamptz, int) to authenticated, service_role;
grant execute on function public.issue_handover_otp_atomically(uuid, uuid, text, timestamptz, int) to authenticated, service_role;
grant execute on function public.verify_handover_otp_atomically(uuid, uuid, text, boolean, text) to authenticated, service_role;
grant execute on function public.update_inventory_status_atomically(uuid, public.item_status, uuid, text, text) to authenticated, service_role;
grant execute on function public.expire_stale_handovers(uuid) to service_role;
