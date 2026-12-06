-- Remove photo-blur and admin-controlled photo-reveal objects cleanly and idempotently.
-- Found-item photos are ordinary public photos in `item-images`; ownership
-- protection rests on `hidden_details` (unreadable to anon/non-owners) and OTP handover.

-- 1. Restore approve_claim_atomically without any dependency on photo_reveals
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
      p_reviewer_id,
      'handover_created',
      'handover',
      v_handover.id,
      jsonb_build_object('claim_id', p_claim_id, 'item_id', v_item.id, 'expires_at', v_handover.expires_at)
    );
  end if;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (
    p_reviewer_id,
    'claim_decided',
    'claim',
    p_claim_id,
    jsonb_build_object(
      'decision',           'approved',
      'old_status',         v_old_claim,
      'new_status',         'approved',
      'item_id',            v_item.id,
      'answer_match_score', p_answer_match_score,
      'rejected_other',     v_rejected
    )
  );
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (
    p_reviewer_id,
    'item_status_changed',
    'item',
    v_item.id,
    jsonb_build_object('old_status', v_old_item, 'new_status', 'claimed', 'claim_id', p_claim_id)
  );

  return jsonb_build_object(
    'claim',              to_jsonb(v_claim),
    'item',               to_jsonb(v_item),
    'handover',           jsonb_build_object(
      'id',              v_handover.id,
      'item_id',         v_handover.item_id,
      'claim_id',        v_handover.claim_id,
      'custodian_id',    v_handover.custodian_id,
      'handover_status', v_handover.handover_status,
      'expires_at',      v_handover.expires_at,
      'created_at',      v_handover.created_at
    ),
    'rejected_competing', v_rejected
  );
end;
$$;

-- 2. Drop photo-reveal RPCs, helper, and table
drop function if exists public.reveal_photo_to_claimant(uuid, int);
drop function if exists public.respond_to_photo_reveal(uuid, boolean);
drop function if exists public.can_view_original_item_photo(uuid, uuid);
drop table if exists public.photo_reveals cascade;

-- 3. Remove unused photo_reveal audit event types if unreferenced in audit_logs
delete from public.audit_event_types a
where a.action in ('photo_revealed', 'photo_reveal_confirmed', 'photo_reveal_denied')
  and not exists (
    select 1 from public.audit_logs l
    where l.action = a.action and l.entity_type = a.entity_type
  );

-- 4. Keep items_public_view exposing public photo_url only (no hidden_details, no original_photo_path)
-- and still hiding Fixture Item rows or @test.local / @e2e.local reporters.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'items_public_view' and column_name = 'dropoff_ref'
  ) then
    execute $v$
      create or replace view public.items_public_view as
      select
        i.id, i.tag_number, i.type, i.category, i.title, i.description,
        i.color, i.brand, i.photo_url, i.date_lost_or_found, i.location,
        i.status, i.created_by, i.created_at, i.updated_at,
        i.reward_amount_inr, i.reward_note, i.reward_status
      from public.items i
      left join public.profiles p on p.id = i.created_by
      where i.title !~* '^Fixture Item'
        and coalesce(p.email, '') !~* '@(test|e2e)\.local$'
    $v$;
  end if;
end $$;

grant select on public.items_public_view to anon, authenticated;
