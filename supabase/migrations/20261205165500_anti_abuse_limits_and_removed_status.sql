-- ============================================================================
-- Anti-abuse limits, field validation, duplicate guard, and 'removed' status
-- Idempotent migration (safe to run multiple times via npm run db:migrate).
-- ============================================================================

-- 1. Add 'removed' to item_status enum for spam/fake moderation.
alter type public.item_status add value if not exists 'removed';

-- 2. Trigger function enforcing item submission validation & rate limits.
--    Exempt: service_role, postgres/seed scripts (auth.uid() is null), and
--    staff profiles (admin / custodian).
create or replace function public.enforce_item_submission_limits()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_uid      uuid := auth.uid();
  v_user_id       uuid := coalesce(auth.uid(), new.created_by);
  v_role          public.user_role;
  v_title         text := btrim(coalesce(new.title, ''));
  v_desc          text := btrim(coalesce(new.description, ''));
  v_cat           text := btrim(coalesce(new.category, ''));
  v_loc           text := btrim(coalesce(new.location, ''));
  v_hour_count    int := 0;
  v_oldest_hour   timestamptz;
  v_day_count     int := 0;
  v_oldest_day    timestamptz;
  v_open_lost     int := 0;
  v_dup_exists    boolean := false;
  v_wait_mins     int;
  v_wait_hours    int;
begin
  -- Exempt service_role, direct postgres seed/test sessions (auth.uid() is null),
  -- or explicit bypass setting.
  if current_user = 'service_role'
     or v_auth_uid is null
     or current_setting('app.bypass_limits', true) = 'on' then
    return new;
  end if;

  select role into v_role
    from public.profiles
   where id = v_user_id;

  if v_role in ('admin', 'custodian') then
    return new;
  end if;

  -- Field validation
  if length(v_title) < 3 or length(v_title) > 120 then
    raise exception 'Title must be between 3 and 120 characters. In a hurry? Visit the campus desk.';
  end if;

  if v_title ~* '(https?://|www\.|[a-z0-9-]+\.(com|org|net|edu|in|io)(/|\s|$))' then
    raise exception 'Links and URLs are not allowed in the item title. In a hurry? Visit the campus desk.';
  end if;

  if length(v_desc) < 10 or length(v_desc) > 2000 then
    raise exception 'Description must be between 10 and 2000 characters. In a hurry? Visit the campus desk.';
  end if;

  if lower(v_cat) not in (
    'electronics', 'bags', 'id cards', 'keys', 'bottles',
    'books', 'wallets', 'clothing', 'accessories', 'other'
  ) then
    raise exception 'Please select a valid item category. In a hurry? Visit the campus desk.';
  end if;

  if length(v_loc) < 2 or length(v_loc) > 120 then
    raise exception 'Location must be between 2 and 120 characters. In a hurry? Visit the campus desk.';
  end if;

  if new.date_lost_or_found is not null
     and new.date_lost_or_found::date > greatest(current_date, (now() at time zone 'Asia/Kolkata')::date) then
    raise exception 'Date lost or found cannot be in the future. In a hurry? Visit the campus desk.';
  end if;

  -- Duplicate guard: same user + title + category + location within 24 hours
  select exists (
    select 1
      from public.items
     where created_by = v_user_id
       and created_at >= now() - interval '24 hours'
       and status::text <> 'removed'
       and lower(btrim(title)) = lower(v_title)
       and lower(btrim(category)) = lower(v_cat)
       and lower(btrim(coalesce(location, ''))) = lower(v_loc)
  ) into v_dup_exists;

  if v_dup_exists then
    raise exception 'Duplicate report: you already submitted this item at the same location within the last 24 hours. Please check My Reports or try again tomorrow. In a hurry? Visit the campus desk.';
  end if;

  -- Max 5 reports (lost + found) per hour
  select count(*), min(created_at)
    into v_hour_count, v_oldest_hour
    from public.items
   where created_by = v_user_id
     and created_at >= now() - interval '1 hour';

  if v_hour_count >= 5 then
    v_wait_mins := greatest(1, ceil(extract(epoch from (v_oldest_hour + interval '1 hour' - now())) / 60.0)::int);
    raise exception 'You have reached the limit of 5 reports per hour. Please try again in % minute(s). In a hurry? Visit the campus desk.', v_wait_mins;
  end if;

  -- Max 15 reports (lost + found) per 24 hours
  select count(*), min(created_at)
    into v_day_count, v_oldest_day
    from public.items
   where created_by = v_user_id
     and created_at >= now() - interval '24 hours';

  if v_day_count >= 15 then
    v_wait_hours := greatest(1, ceil(extract(epoch from (v_oldest_day + interval '24 hours' - now())) / 3600.0)::int);
    raise exception 'You have reached the limit of 15 reports per 24 hours. Please try again in % hour(s). In a hurry? Visit the campus desk.', v_wait_hours;
  end if;

  -- Max 10 open LOST reports per user
  if new.type = 'lost' then
    select count(*)
      into v_open_lost
      from public.items
     where created_by = v_user_id
       and type = 'lost'
       and status::text not in ('returned', 'disposed', 'transferred', 'removed');

    if v_open_lost >= 10 then
      raise exception 'You already have 10 open lost reports. Please close an existing report before submitting another. In a hurry? Visit the campus desk.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_item_submission_limits on public.items;
create trigger trg_enforce_item_submission_limits
  before insert on public.items
  for each row
  execute function public.enforce_item_submission_limits();

revoke all on function public.enforce_item_submission_limits() from public, anon, authenticated;

-- 3. Trigger function enforcing max 3 simultaneous active claims (PENDING or ADMIN_REVIEW).
--    Exempt: admin/custodian profiles and explicit app.bypass_limits='on'.
create or replace function public.enforce_claim_submission_limits()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role         public.user_role;
  v_active_count int := 0;
begin
  if current_setting('app.bypass_limits', true) = 'on' then
    return new;
  end if;

  select role into v_role
    from public.profiles
   where id = new.claimant_id;

  if v_role in ('admin', 'custodian') then
    return new;
  end if;

  if new.claim_status::text in ('pending', 'admin_review') then
    select count(*)
      into v_active_count
      from public.claims
     where claimant_id = new.claimant_id
       and claim_status::text in ('pending', 'admin_review');

    if v_active_count >= 3 then
      raise exception 'You already have 3 active claims awaiting review. Please wait until an existing claim is decided before submitting another. In a hurry? Visit the campus desk.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_claim_submission_limits on public.claims;
create trigger trg_enforce_claim_submission_limits
  before insert on public.claims
  for each row
  execute function public.enforce_claim_submission_limits();

revoke all on function public.enforce_claim_submission_limits() from public, anon, authenticated;

-- 4. Update update_inventory_status_atomically to allow transitioning active items
--    to 'removed' (spam/fake moderation) with required remarks and audit row.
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

  if p_new_status = 'returned' then
    raise exception 'Item return must be recorded by completing its handover';
  end if;

  if p_new_status::text = 'removed' and length(btrim(coalesce(p_remarks, ''))) = 0 then
    raise exception 'A reason is required when removing an item as spam or fake';
  end if;

  if not (
       (v_old = 'reported'    and p_new_status::text in ('in_custody', 'in_stock', 'disposed', 'removed'))
    or (v_old = 'in_custody'  and p_new_status::text in ('in_stock', 'claimed', 'disposed', 'removed'))
    or (v_old = 'in_stock'    and p_new_status::text in ('in_custody', 'claimed', 'disposed', 'transferred', 'removed'))
    or (v_old = 'claimed'     and p_new_status::text in ('in_stock', 'disposed', 'removed'))
    or (v_old = 'returned'    and p_new_status::text = 'disposed')
    or (v_old = 'transferred' and p_new_status::text = 'disposed')
  ) then
    raise exception 'Invalid status transition from % to %', v_old, p_new_status;
  end if;

  if p_new_status = 'claimed' and not exists (
    select 1 from public.claims
    where item_id = p_item_id and claim_status = 'approved'
  ) then
    raise exception 'Item cannot be marked claimed without an approved claim';
  end if;

  if p_new_status::text in ('disposed', 'transferred', 'removed') then
    with rejected as (
      update public.claims
         set claim_status = 'rejected',
             admin_remarks = case
               when p_new_status::text = 'removed' then 'Item removed by staff: ' || btrim(coalesce(p_remarks, 'spam/fake'))
               else 'Item was disposed or transferred before handover.'
             end,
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
           when p_new_status::text in ('disposed', 'transferred', 'removed', 'in_stock') then null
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
      'auto_rejected_claims', v_rejected,
      'spam_removed', (p_new_status::text = 'removed')
    )
  );

  return jsonb_build_object(
    'item', to_jsonb(v_item),
    'auto_rejected_claims_count', v_rejected
  );
end;
$$;

revoke execute on function public.update_inventory_status_atomically(uuid, public.item_status, uuid, text, text) from public, anon;
grant execute on function public.update_inventory_status_atomically(uuid, public.item_status, uuid, text, text) to authenticated, service_role;
