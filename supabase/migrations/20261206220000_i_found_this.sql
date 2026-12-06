-- "I found this" linked found-report flow (reuses drop-off pipeline)
-- Idempotent migration: safe to run multiple times.

-- 1. Add nullable related_lost_item_id column to items
alter table public.items
  add column if not exists related_lost_item_id uuid references public.items(id) on delete set null;

create index if not exists items_related_lost_item_idx
  on public.items (related_lost_item_id)
  where related_lost_item_id is not null;

-- One active "I found this" report per user per lost item
create unique index if not exists items_one_active_found_per_lost_user_uidx
  on public.items (related_lost_item_id, created_by)
  where related_lost_item_id is not null
    and created_by is not null
    and status not in ('returned', 'disposed', 'transferred', 'removed')
    and is_dropoff_expired = false;

-- 2. Trigger: validate related_lost_item_id on insert
create or replace function public.trg_items_validate_related_lost_fn()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lost record;
begin
  if new.related_lost_item_id is null then
    return new;
  end if;

  if new.type <> 'found' then
    raise exception 'Only found reports can reference a lost item.';
  end if;

  select id, type, status, created_by
    into v_lost
    from public.items
   where id = new.related_lost_item_id;

  if not found then
    raise exception 'Referenced lost item not found.';
  end if;

  if v_lost.type <> 'lost' then
    raise exception 'Referenced item is not a lost report.';
  end if;

  if v_lost.status in ('returned', 'disposed', 'transferred', 'removed') then
    raise exception 'This lost report is already closed.';
  end if;

  if v_lost.created_by is not null and new.created_by is not null and v_lost.created_by = new.created_by then
    raise exception 'You cannot report finding your own lost item.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_items_validate_related_lost on public.items;
create trigger trg_items_validate_related_lost
  before insert on public.items
  for each row
  execute function public.trg_items_validate_related_lost_fn();

-- 3. Trigger: notify lost item owner without exposing finder details
create or replace function public.trg_items_notify_lost_owner_fn()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lost_owner uuid;
begin
  if new.type = 'found' and new.related_lost_item_id is not null then
    select created_by into v_lost_owner
      from public.items
     where id = new.related_lost_item_id;

    if v_lost_owner is not null then
      insert into public.notifications (user_id, type, title, message, item_id)
      values (
        v_lost_owner,
        'found_report_for_lost',
        'Possible match reported for your lost item',
        'Someone has reported finding an item that may be yours. It will be listed once it reaches the Security Office.',
        new.related_lost_item_id
      );
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_items_notify_lost_owner on public.items;
create trigger trg_items_notify_lost_owner
  after insert on public.items
  for each row
  execute function public.trg_items_notify_lost_owner_fn();

-- 4. Update receive_item_at_office to also notify the lost reporter with a claim link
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
  v_lost_owner uuid := null;
  v_lost_title text := null;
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
      'tag_number', v_tag_number,
      'related_lost_item_id', v_item.related_lost_item_id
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

  -- Notify lost item owner (without finder details) if this was reported via "I found this"
  if v_item.related_lost_item_id is not null then
    select created_by, title
      into v_lost_owner, v_lost_title
      from public.items
     where id = v_item.related_lost_item_id;

    if v_lost_owner is not null then
      insert into public.notifications (user_id, type, title, message, item_id)
      values (
        v_lost_owner,
        'linked_item_received',
        'Reported item received at Security Office',
        'An item reported as found for "' || left(coalesce(v_lost_title, 'your lost item'), 80) ||
          '" is now at the Security Office. Open /claim/' || v_item.id || ' to submit your claim.',
        v_item.id
      );
    end if;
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
