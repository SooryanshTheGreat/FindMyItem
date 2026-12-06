-- Photo privacy (private found-item originals + baked blurred thumbnails)
-- and Admin-controlled Photo Reveal workflow (idempotent migration).
-- Do NOT edit existing migrations or weaken RLS / profiles.role protection.

-- 1. Private storage bucket for found-item original photos
insert into storage.buckets (id, name, public)
values ('found-item-originals', 'found-item-originals', false)
on conflict (id) do update
set public = false;

-- Storage RLS: authenticated users can upload originals only into their own <uid>/ folder.
-- No public/member SELECT policy on found-item-originals: originals are served ONLY via
-- 60-second signed URLs generated server-side after authorization checks.
drop policy if exists "found_originals_insert_own" on storage.objects;
create policy "found_originals_insert_own"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'found-item-originals'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "found_originals_delete_own" on storage.objects;
create policy "found_originals_delete_own"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'found-item-originals'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- 2. Private original_photo_path on items (never exposed in items_public_view)
alter table public.items
  add column if not exists original_photo_path text;

-- Legacy cleanup for existing found items whose photo_url pointed to a public unblurred photo:
-- Clear public photo_url when original_photo_path is unset so unblurred found photos are not leaked.
-- (Shows safe placeholder until re-uploaded with a baked blurred thumbnail.)
update public.items
set original_photo_path = coalesce(original_photo_path, photo_url),
    photo_url = null
where type = 'found'
  and photo_url is not null
  and original_photo_path is null;

-- Keep items_public_view exposing ONLY photo_url (blurred thumb for found, public for lost)
-- and hide leftover test fixtures or @test.local / @e2e.local reporters from public feeds.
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

-- 3. Register new audit event types in audit_event_types allowlist
insert into public.audit_event_types (action, entity_type, description)
values
  ('photo_revealed',         'claim', 'staff revealed found item photo to claimant'),
  ('photo_reveal_confirmed', 'claim', 'claimant confirmed revealed photo'),
  ('photo_reveal_denied',    'claim', 'claimant denied revealed photo')
on conflict (action, entity_type) do nothing;

-- 4. photo_reveals table (text + check constraints, no new enum types)
create table if not exists public.photo_reveals (
  id                uuid primary key default gen_random_uuid(),
  claim_id          uuid not null references public.claims(id) on delete cascade,
  item_id           uuid not null references public.items(id) on delete cascade,
  claimant_id       uuid not null references public.profiles(id) on delete cascade,
  revealed_by       uuid not null references public.profiles(id) on delete restrict,
  revealed_at       timestamptz not null default now(),
  expires_at        timestamptz not null default (now() + interval '24 hours'),
  claimant_response text not null default 'pending'
    check (claimant_response in ('pending', 'confirmed', 'denied')),
  responded_at      timestamptz
);

create index if not exists photo_reveals_claim_idx
  on public.photo_reveals (claim_id, revealed_at desc);

create unique index if not exists photo_reveals_one_active_per_claim_uidx
  on public.photo_reveals (claim_id)
  where claimant_response = 'pending';

alter table public.photo_reveals enable row level security;

revoke all on table public.photo_reveals from public, anon, authenticated;
grant select on table public.photo_reveals to authenticated;
grant all on table public.photo_reveals to service_role;

drop policy if exists "photo_reveals_select_claimant_or_staff" on public.photo_reveals;
create policy "photo_reveals_select_claimant_or_staff"
  on public.photo_reveals for select to authenticated
  using (auth.uid() = claimant_id or public.is_staff());

-- 5. Authorization helper: who may view the sharp original photo for an item
create or replace function public.can_view_original_item_photo(
  p_item_id uuid,
  p_user_id uuid default auth.uid()
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.items;
  v_role public.user_role;
begin
  select * into v_item from public.items where id = p_item_id;
  if not found then
    return false;
  end if;

  if v_item.type = 'lost' then
    return true;
  end if;

  if p_user_id is null then
    return false;
  end if;

  if v_item.created_by = p_user_id then
    return true;
  end if;

  select role into v_role from public.profiles where id = p_user_id;
  if v_role in ('admin', 'custodian') then
    return true;
  end if;

  -- Only a claimant whose claim is APPROVED or later (never PENDING) may view the sharp original.
  return exists (
    select 1
    from public.claims c
    where c.item_id = p_item_id
      and c.claimant_id = p_user_id
      and c.claim_status in ('approved', 'completed')
      and not exists (
        select 1
        from public.photo_reveals pr
        where pr.claim_id = c.id
          and pr.claimant_response = 'denied'
      )
  );
end;
$$;

-- 6. RPC: reveal_photo_to_claimant(claim_id, match_score)
-- Threshold constant: 50
create or replace function public.reveal_photo_to_claimant(
  p_claim_id uuid,
  p_match_score int default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c_min_score constant int := 50;
  v_actor uuid := auth.uid();
  v_role public.user_role;
  v_claim public.claims;
  v_item public.items;
  v_score int;
  v_reveal public.photo_reveals;
begin
  if v_actor is null then
    raise exception 'unauthorized: authentication required';
  end if;

  select role into v_role from public.profiles where id = v_actor;
  if v_role is null or v_role not in ('admin', 'custodian') then
    raise exception 'unauthorized: only admin or custodian may reveal photos';
  end if;

  select * into v_claim from public.claims where id = p_claim_id for update;
  if not found then
    raise exception 'Claim not found';
  end if;

  if v_claim.claim_status <> 'pending' then
    raise exception 'Photo reveal is only allowed while claim is pending (current: %)', v_claim.claim_status;
  end if;

  if v_claim.claimant_id = v_actor then
    raise exception 'unauthorized: cannot reveal a photo for your own claim';
  end if;

  select * into v_item from public.items where id = v_claim.item_id;
  if not found or v_item.type <> 'found' then
    raise exception 'Photo reveal applies only to found items';
  end if;

  v_score := coalesce(p_match_score, 0);
  if v_score < c_min_score then
    raise exception 'Ownership answer score (%s) is below the %s threshold required for photo reveal', v_score, c_min_score;
  end if;

  -- Expire/close any stale pending reveal before checking active reveal
  if exists (
    select 1 from public.photo_reveals
    where claim_id = p_claim_id
      and claimant_response = 'pending'
      and expires_at > now()
  ) then
    raise exception 'An active photo reveal already exists for this claim';
  end if;

  update public.photo_reveals
  set claimant_response = 'denied',
      responded_at = coalesce(responded_at, now())
  where claim_id = p_claim_id
    and claimant_response = 'pending'
    and expires_at <= now();

  insert into public.photo_reveals (claim_id, item_id, claimant_id, revealed_by)
  values (p_claim_id, v_claim.item_id, v_claim.claimant_id, v_actor)
  returning * into v_reveal;

  -- Never log photo path or signed URL
  perform public.record_audit(
    'photo_revealed',
    'claim',
    p_claim_id,
    jsonb_build_object(
      'item_id', v_claim.item_id,
      'reveal_id', v_reveal.id,
      'expires_at', v_reveal.expires_at,
      'match_score', v_score
    )
  );

  return to_jsonb(v_reveal);
end;
$$;

-- 7. RPC: respond_to_photo_reveal(claim_id, confirmed)
create or replace function public.respond_to_photo_reveal(
  p_claim_id uuid,
  p_confirmed boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_reveal public.photo_reveals;
  v_next_status text;
begin
  if v_actor is null then
    raise exception 'unauthorized: authentication required';
  end if;

  select * into v_reveal
  from public.photo_reveals
  where claim_id = p_claim_id
    and claimant_response = 'pending'
  order by revealed_at desc
  limit 1
  for update;

  if not found then
    raise exception 'No active photo reveal found for this claim';
  end if;

  if v_reveal.claimant_id <> v_actor then
    raise exception 'unauthorized: only the claimant may respond to this photo reveal';
  end if;

  if v_reveal.revealed_by = v_actor then
    raise exception 'unauthorized: claimant cannot reveal and confirm their own claim';
  end if;

  if v_reveal.expires_at <= now() then
    raise exception 'This photo reveal has expired';
  end if;

  v_next_status := case when coalesce(p_confirmed, false) then 'confirmed' else 'denied' end;

  update public.photo_reveals
  set claimant_response = v_next_status,
      responded_at = now()
  where id = v_reveal.id
  returning * into v_reveal;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (
    v_actor,
    case when coalesce(p_confirmed, false) then 'photo_reveal_confirmed' else 'photo_reveal_denied' end,
    'claim',
    p_claim_id,
    jsonb_build_object(
      'item_id', v_reveal.item_id,
      'reveal_id', v_reveal.id,
      'response', v_next_status
    )
  );

  return to_jsonb(v_reveal);
end;
$$;

-- 8. Update approve_claim_atomically to refuse claims with an unconfirmed photo reveal
-- (If no reveal was ever used, preserve existing behavior so existing flows/tests still work.)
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

  if exists (select 1 from public.photo_reveals where claim_id = p_claim_id)
     and not exists (
       select 1 from public.photo_reveals
       where claim_id = p_claim_id and claimant_response = 'confirmed'
     ) then
    raise exception 'Cannot approve claim until the claimant confirms the revealed photo';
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

revoke execute on function public.can_view_original_item_photo(uuid, uuid) from public, anon;
revoke execute on function public.reveal_photo_to_claimant(uuid, int) from public, anon;
revoke execute on function public.respond_to_photo_reveal(uuid, boolean) from public, anon;

grant execute on function public.can_view_original_item_photo(uuid, uuid) to authenticated, service_role;
grant execute on function public.reveal_photo_to_claimant(uuid, int) to authenticated, service_role;
grant execute on function public.respond_to_photo_reveal(uuid, boolean) to authenticated, service_role;
