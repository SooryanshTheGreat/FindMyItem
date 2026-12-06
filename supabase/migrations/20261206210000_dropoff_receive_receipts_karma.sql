-- Office Drop-Off State, Custodian Receive, Receipts, and Two-Stage Karma (+100 receipt, +100 handover)
-- Idempotent migration: safe to run multiple times.

-- 1. Extend items table with drop-off & office receipt columns
alter table public.items
  add column if not exists dropoff_ref text,
  add column if not exists dropoff_deadline timestamptz,
  add column if not exists received_at timestamptz,
  add column if not exists received_by uuid references public.profiles(id) on delete set null,
  add column if not exists receipt_id text,
  add column if not exists condition_notes text,
  add column if not exists dropoff_reminder_sent_at timestamptz,
  add column if not exists is_dropoff_expired boolean not null default false,
  add column if not exists last_dropoff_note text;

create unique index if not exists items_dropoff_ref_uidx
  on public.items (dropoff_ref)
  where dropoff_ref is not null;

create unique index if not exists items_receipt_id_uidx
  on public.items (receipt_id)
  where receipt_id is not null;

create index if not exists items_dropoff_queue_idx
  on public.items (type, status, is_dropoff_expired, dropoff_deadline)
  where type = 'found' and status = 'reported';

-- 2. Receipt sequence for FMI-<YEAR>-<6-digit>
create sequence if not exists public.receipt_seq start 1;

-- 3. Register new audit event types
insert into public.audit_event_types (action, entity_type, description)
values
  ('ITEM_RECEIVED_AT_OFFICE', 'item', 'Custodian received a found item at the office and issued a receipt ID'),
  ('DROPOFF_NOT_ARRIVED', 'item', 'Custodian noted that an expected drop-off has not arrived yet'),
  ('DROPOFF_REMINDER_SENT', 'item', '24-hour drop-off deadline reminder sent to finder')
on conflict (action, entity_type) do nothing;

-- 4. Update points_events reason constraint & unique index for office_receipt
alter table public.points_events
  drop constraint if exists points_events_reason_check;

alter table public.points_events
  add constraint points_events_reason_check
  check (reason in ('office_receipt', 'handover_verified', 'admin_revoked'));

create unique index if not exists points_events_office_receipt_uidx
  on public.points_events (item_id)
  where reason = 'office_receipt' and item_id is not null;

-- 5. Helper to generate short non-sequential dropoff reference code (e.g. DR-7K2M9Q)
create or replace function public.generate_unique_dropoff_ref()
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_chars constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
  v_i int;
  v_bytes bytea;
  v_attempts int := 0;
begin
  loop
    v_attempts := v_attempts + 1;
    v_bytes := extensions.gen_random_bytes(6);
    v_code := 'DR-';
    for v_i in 0..5 loop
      v_code := v_code || substr(v_chars, (get_byte(v_bytes, v_i) % length(v_chars)) + 1, 1);
    end loop;

    exit when not exists (
      select 1 from public.items where dropoff_ref = v_code
    );

    if v_attempts >= 25 then
      raise exception 'Could not generate unique dropoff reference code';
    end if;
  end loop;

  return v_code;
end;
$$;

revoke all on function public.generate_unique_dropoff_ref() from public, anon, authenticated;

-- 6. Trigger: default dropoff_ref and dropoff_deadline for FOUND items
create or replace function public.trg_items_dropoff_defaults_fn()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.type = 'found' then
    if new.status is null then
      new.status := 'reported';
    end if;
    if new.dropoff_deadline is null then
      new.dropoff_deadline := coalesce(new.created_at, now()) + interval '3 days';
    end if;
    if new.dropoff_ref is null or btrim(new.dropoff_ref) = '' then
      new.dropoff_ref := public.generate_unique_dropoff_ref();
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_items_dropoff_defaults on public.items;
create trigger trg_items_dropoff_defaults
  before insert on public.items
  for each row
  execute function public.trg_items_dropoff_defaults_fn();

-- 7. Trigger: notify finder on new awaiting-dropoff FOUND report
create or replace function public.trg_items_dropoff_notify_fn()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.type = 'found'
     and new.status = 'reported'
     and new.created_by is not null
     and new.received_at is null
     and new.dropoff_ref is not null then
    insert into public.notifications (user_id, type, title, message, item_id)
    values (
      new.created_by,
      'dropoff_guidance',
      'Drop-off Reference: ' || new.dropoff_ref,
      'Please take "' || left(coalesce(new.title, 'your found item'), 80) ||
        '" to the Security Office by ' ||
        to_char(coalesce(new.dropoff_deadline, now() + interval '3 days') at time zone 'UTC', 'YYYY-MM-DD') ||
        '. Reference: ' || new.dropoff_ref || '. Keep the item safe until you hand it over.',
      new.id
    );
  end if;
  return new;
end;
$$;

drop trigger if exists trg_items_dropoff_notify on public.items;
create trigger trg_items_dropoff_notify
  after insert on public.items
  for each row
  execute function public.trg_items_dropoff_notify_fn();

-- 8. Trigger: enforce DB-level guard so awaiting-dropoff (or non-office) FOUND items cannot be claimed
create or replace function public.trg_claims_require_received_item_fn()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item record;
begin
  select id, type, status, is_dropoff_expired
    into v_item
    from public.items
   where id = new.item_id;

  if not found then
    raise exception 'Item not found';
  end if;

  if v_item.type <> 'found' then
    raise exception 'Only found items can be claimed';
  end if;

  if v_item.status = 'reported' then
    raise exception 'Item is awaiting drop-off at the office and cannot be claimed yet.';
  end if;

  if v_item.status not in ('in_stock', 'in_custody') then
    raise exception 'Item is not available for claims in its current status (%).', v_item.status;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_claims_require_received_item on public.claims;
create trigger trg_claims_require_received_item
  before insert on public.claims
  for each row
  execute function public.trg_claims_require_received_item_fn();

-- 9. SECURITY DEFINER RPC: receive_item_at_office (service_role only)
create or replace function public.receive_item_at_office(
  p_item_id uuid,
  p_staff_id uuid,
  p_shelf_location text,
  p_tag_number text default null,
  p_condition_notes text default null,
  p_photo_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff_role text;
  v_item public.items%rowtype;
  v_finder_role text;
  v_receipt_id text;
  v_tag_number text;
  v_shelf text;
  v_notes text;
  v_photo text;
  v_points_awarded int := 0;
  v_award_target_user uuid := null;
  v_award_target_proxy uuid := null;
begin
  if p_item_id is null or p_staff_id is null then
    raise exception 'Item ID and staff ID are required.';
  end if;

  select upper(role::text) into v_staff_role
    from public.profiles
   where id = p_staff_id;

  if v_staff_role is null or v_staff_role not in ('CUSTODIAN', 'ADMIN') then
    raise exception 'Only custodians or admins can receive items at the office.';
  end if;

  select * into v_item
    from public.items
   where id = p_item_id
   for update;

  if not found then
    raise exception 'Item not found.';
  end if;

  if v_item.type <> 'found' then
    raise exception 'Only found items can be received at the office.';
  end if;

  -- Idempotency: if already received, return existing receipt and award nothing again
  if v_item.receipt_id is not null and v_item.received_at is not null then
    return jsonb_build_object(
      'already_received', true,
      'receipt_id', v_item.receipt_id,
      'points_awarded', 0,
      'item', row_to_json(v_item)::jsonb
    );
  end if;

  -- Staff cannot receive an item they reported themselves (on-behalf proxy items have proxy_reporter_id set)
  if v_item.created_by is not null and v_item.created_by = p_staff_id and v_item.proxy_reporter_id is null then
    raise exception 'Staff members cannot receive an item they reported themselves.';
  end if;

  v_shelf := nullif(btrim(coalesce(p_shelf_location, '')), '');
  if v_shelf is null then
    raise exception 'Shelf location is required.';
  end if;

  v_notes := nullif(btrim(coalesce(p_condition_notes, '')), '');
  v_photo := nullif(btrim(coalesce(p_photo_url, '')), '');

  v_receipt_id := 'FMI-' || to_char(now() at time zone 'UTC', 'YYYY') || '-' ||
    lpad(nextval('public.receipt_seq')::text, 6, '0');

  v_tag_number := nullif(btrim(coalesce(p_tag_number, '')), '');
  if v_tag_number is null then
    v_tag_number := v_item.tag_number;
  end if;
  if v_tag_number is null then
    v_tag_number := 'TAG-' || replace(v_receipt_id, 'FMI-', '');
  end if;

  update public.items
     set status = 'in_stock',
         custodian_id = p_staff_id,
         shelf_location = v_shelf,
         tag_number = v_tag_number,
         condition_notes = coalesce(v_notes, condition_notes),
         photo_url = coalesce(v_photo, photo_url),
         received_at = now(),
         received_by = p_staff_id,
         receipt_id = v_receipt_id,
         is_dropoff_expired = false,
         updated_at = now()
   where id = v_item.id
   returning * into v_item;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (
    p_staff_id,
    'ITEM_RECEIVED_AT_OFFICE',
    'item',
    v_item.id,
    jsonb_build_object(
      'receipt_id', v_receipt_id,
      'dropoff_ref', v_item.dropoff_ref,
      'shelf_location', v_shelf,
      'tag_number', v_tag_number
    )
  );

  -- Award +100 'office_receipt' karma to the real finder or proxy reporter (never staff)
  if v_item.proxy_reporter_id is not null then
    select linked_profile_id into v_award_target_user
      from public.proxy_reporters
     where id = v_item.proxy_reporter_id;

    if v_award_target_user is not null then
      select upper(role::text) into v_finder_role
        from public.profiles
       where id = v_award_target_user;
      if v_finder_role in ('CUSTODIAN', 'ADMIN') then
        v_award_target_user := null;
      end if;
    else
      v_award_target_proxy := v_item.proxy_reporter_id;
    end if;
  elsif v_item.created_by is not null then
    select upper(role::text) into v_finder_role
      from public.profiles
     where id = v_item.created_by;

    if v_finder_role is distinct from 'CUSTODIAN' and v_finder_role is distinct from 'ADMIN' then
      v_award_target_user := v_item.created_by;
    end if;
  end if;

  if v_award_target_user is not null or v_award_target_proxy is not null then
    insert into public.points_events (
      user_id,
      proxy_reporter_id,
      item_id,
      handover_id,
      points,
      reason,
      note
    )
    values (
      v_award_target_user,
      v_award_target_proxy,
      v_item.id,
      null,
      100,
      'office_receipt',
      '100 for delivering to the desk'
    )
    on conflict (item_id) where reason = 'office_receipt' and item_id is not null do nothing;

    if found then
      v_points_awarded := 100;
    end if;
  end if;

  if v_item.created_by is not null then
    insert into public.notifications (user_id, type, title, message, item_id)
    values (
      v_item.created_by,
      'office_receipt',
      'Item received at office (' || v_receipt_id || ')',
      'Your found item "' || left(coalesce(v_item.title, 'item'), 80) ||
        '" was received at the Security Office (Receipt ' || v_receipt_id || '). ' ||
        case
          when v_points_awarded > 0 then 'Karma breakdown: 100 for delivering to the desk, 100 when the owner collected.'
          else 'Thank you for handing it in.'
        end,
      v_item.id
    );
  end if;

  return jsonb_build_object(
    'already_received', false,
    'receipt_id', v_receipt_id,
    'points_awarded', v_points_awarded,
    'item', row_to_json(v_item)::jsonb
  );
end;
$$;

revoke all on function public.receive_item_at_office(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.receive_item_at_office(uuid, uuid, text, text, text, text) to service_role;

-- 10. SECURITY DEFINER RPC: mark_expired_and_send_dropoff_reminders (service_role only)
create or replace function public.mark_expired_and_send_dropoff_reminders()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expired_count int := 0;
  v_reminder_count int := 0;
  v_rec record;
begin
  update public.items
     set is_dropoff_expired = true,
         updated_at = now()
   where type = 'found'
     and status = 'reported'
     and received_at is null
     and is_dropoff_expired = false
     and created_at < now() - interval '14 days';
  get diagnostics v_expired_count = row_count;

  for v_rec in
    select id, created_by, title, dropoff_ref, dropoff_deadline
      from public.items
     where type = 'found'
       and status = 'reported'
       and received_at is null
       and is_dropoff_expired = false
       and dropoff_reminder_sent_at is null
       and dropoff_deadline is not null
       and dropoff_deadline <= now() + interval '24 hours'
       and created_by is not null
  loop
    insert into public.notifications (user_id, type, title, message, item_id)
    values (
      v_rec.created_by,
      'dropoff_reminder',
      'Reminder: Drop off "' || left(coalesce(v_rec.title, 'found item'), 60) || '"',
      'Your drop-off deadline is approaching (' ||
        to_char(v_rec.dropoff_deadline at time zone 'UTC', 'YYYY-MM-DD HH24:MI') ||
        ' UTC). Please bring the item to the Security Office with reference ' ||
        coalesce(v_rec.dropoff_ref, '') || '.',
      v_rec.id
    );

    insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
    values (
      null,
      'DROPOFF_REMINDER_SENT',
      'item',
      v_rec.id,
      jsonb_build_object('dropoff_ref', v_rec.dropoff_ref)
    );

    update public.items
       set dropoff_reminder_sent_at = now()
     where id = v_rec.id;

    v_reminder_count := v_reminder_count + 1;
  end loop;

  return jsonb_build_object(
    'expired_count', v_expired_count,
    'reminder_count', v_reminder_count
  );
end;
$$;

revoke all on function public.mark_expired_and_send_dropoff_reminders() from public, anon, authenticated;
grant execute on function public.mark_expired_and_send_dropoff_reminders() to service_role;

-- 11. Backfill dropoff_ref / dropoff_deadline on any existing reported found items
do $$
declare
  v_rec record;
begin
  for v_rec in
    select id, created_at
      from public.items
     where type = 'found'
       and status = 'reported'
       and dropoff_ref is null
  loop
    update public.items
       set dropoff_ref = public.generate_unique_dropoff_ref(),
           dropoff_deadline = coalesce(dropoff_deadline, v_rec.created_at + interval '3 days')
     where id = v_rec.id;
  end loop;
end;
$$;
