-- ============================================================================
-- Custodians / Staff Reporting On Behalf of Students (Proxy Reporters)
-- Idempotent migration (safe to run multiple times via npm run db:migrate).
-- ============================================================================

-- 1. Registration ID format & masking helpers
create or replace function public.is_valid_registration_id(p_student_id text)
returns boolean
language sql
immutable
as $$
  select nullif(btrim(coalesce(p_student_id, '')), '') ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,30}[A-Za-z0-9]$';
$$;

create or replace function public.mask_student_id(p_student_id text)
returns text
language plpgsql
immutable
as $$
declare
  v_sid text := btrim(coalesce(p_student_id, ''));
begin
  if v_sid = '' then
    return '••••';
  elsif length(v_sid) >= 6 then
    return left(v_sid, 4) || '••' || right(v_sid, 2);
  elsif length(v_sid) >= 3 then
    return left(v_sid, 1) || '••' || right(v_sid, 1);
  else
    return '••••';
  end if;
end;
$$;

-- 2. proxy_reporters table (staff & service_role only via RPCs; no direct access)
create table if not exists public.proxy_reporters (
  id uuid primary key default gen_random_uuid(),
  student_id text not null
    check (btrim(student_id) ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,30}[A-Za-z0-9]$'),
  full_name text not null
    check (length(btrim(full_name)) >= 2 and length(btrim(full_name)) <= 120),
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  linked_profile_id uuid references public.profiles(id) on delete set null,
  linked_at timestamptz
);

create unique index if not exists proxy_reporters_student_id_uidx
  on public.proxy_reporters (upper(btrim(student_id)));

create index if not exists proxy_reporters_linked_profile_idx
  on public.proxy_reporters (linked_profile_id)
  where linked_profile_id is not null;

alter table public.proxy_reporters enable row level security;
revoke all on table public.proxy_reporters from public, anon, authenticated;
grant all on table public.proxy_reporters to service_role;

-- 3. items columns + consistency CHECK constraint
alter table public.items
  add column if not exists logged_by_staff_id uuid references public.profiles(id) on delete set null;

alter table public.items
  add column if not exists proxy_reporter_id uuid references public.proxy_reporters(id) on delete set null;

create index if not exists items_logged_by_staff_idx
  on public.items (logged_by_staff_id, created_at desc)
  where logged_by_staff_id is not null;

create index if not exists items_proxy_reporter_idx
  on public.items (proxy_reporter_id)
  where proxy_reporter_id is not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'items_proxy_reporter_consistency_chk'
      and conrelid = 'public.items'::regclass
  ) then
    alter table public.items
      add constraint items_proxy_reporter_consistency_chk
      check (
        (logged_by_staff_id is null and proxy_reporter_id is null)
        or (
          logged_by_staff_id is not null
          and (proxy_reporter_id is not null or created_by <> logged_by_staff_id)
        )
      );
  end if;
end $$;

-- 4. points_events: allow awarding to a proxy_reporter_id (exactly one owner set)
alter table public.points_events
  alter column user_id drop not null;

alter table public.points_events
  add column if not exists proxy_reporter_id uuid references public.proxy_reporters(id) on delete cascade;

create index if not exists points_events_proxy_created_idx
  on public.points_events (proxy_reporter_id, created_at desc)
  where proxy_reporter_id is not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'points_events_owner_xor_chk'
      and conrelid = 'public.points_events'::regclass
  ) then
    alter table public.points_events
      add constraint points_events_owner_xor_chk
      check ((user_id is not null) <> (proxy_reporter_id is not null));
  end if;
end $$;

-- 5. notifications table (for on-behalf notifications & user alerts)
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null,
  title text not null,
  message text not null,
  item_id uuid references public.items(id) on delete set null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists notifications_user_created_idx
  on public.notifications (user_id, created_at desc);

alter table public.notifications enable row level security;
revoke all on table public.notifications from public, anon, authenticated;
grant select, update on table public.notifications to authenticated;
grant all on table public.notifications to service_role;

drop policy if exists "notifications_select_own" on public.notifications;
create policy "notifications_select_own"
  on public.notifications for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "notifications_update_own" on public.notifications;
create policy "notifications_update_own"
  on public.notifications for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 6. Staff lookup rate-limit log table (service_role only)
create table if not exists public.staff_lookup_logs (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists staff_lookup_logs_staff_created_idx
  on public.staff_lookup_logs (staff_id, created_at desc);

alter table public.staff_lookup_logs enable row level security;
revoke all on table public.staff_lookup_logs from public, anon, authenticated;
grant all on table public.staff_lookup_logs to service_role;

-- 7. Register new audit event types
insert into public.audit_event_types (action, entity_type, description)
select v.action, v.entity_type, v.description
from (values
  ('ITEM_REPORTED_ON_BEHALF', 'item', 'staff logged an item report on behalf of a student/member'),
  ('PROXY_REPORTER_LINKED', 'proxy_reporter', 'unlinked proxy_reporters record linked to newly registered profile')
) as v(action, entity_type, description)
where not exists (
  select 1 from public.audit_event_types a where a.action = v.action
);

-- 8. Update award_points_on_handover_verified() so proxy reporters receive karma
--    and staff never earn karma from an on-behalf report they logged.
create or replace function public.award_points_on_handover_verified()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item_type public.item_type;
  v_created_by uuid;
  v_logged_by_staff uuid;
  v_proxy_id uuid;
  v_linked_profile_id uuid;
  v_claimant_id uuid;
  v_effective_user uuid;
  v_today_points int;
  v_award int := 100;
begin
  if new.handover_status <> 'completed' then
    return new;
  end if;

  if tg_op = 'UPDATE' and old.handover_status = 'completed' then
    return new;
  end if;

  select i.type, i.created_by, i.logged_by_staff_id, i.proxy_reporter_id, pr.linked_profile_id, c.claimant_id
    into v_item_type, v_created_by, v_logged_by_staff, v_proxy_id, v_linked_profile_id, v_claimant_id
  from public.items i
  left join public.proxy_reporters pr on pr.id = i.proxy_reporter_id
  left join public.claims c on c.id = new.claim_id
  where i.id = new.item_id;

  if v_item_type <> 'found' then
    return new;
  end if;

  -- Unlinked proxy reporter: award directly to proxy_reporter_id (never to staff)
  if v_proxy_id is not null and v_linked_profile_id is null then
    select coalesce(sum(points), 0)
      into v_today_points
    from public.points_events
    where proxy_reporter_id = v_proxy_id
      and reason = 'handover_verified'
      and created_at >= date_trunc('day', now() at time zone 'utc');

    if v_today_points >= 500 then
      return new;
    end if;

    v_award := least(100, 500 - v_today_points);

    insert into public.points_events (user_id, proxy_reporter_id, item_id, handover_id, points, reason, note)
    values (null, v_proxy_id, new.item_id, new.id, v_award, 'handover_verified', 'Verified handover return (proxy)')
    on conflict do nothing;

    return new;
  end if;

  v_effective_user := coalesce(v_linked_profile_id, v_created_by);

  if v_effective_user is null or v_effective_user = v_claimant_id then
    return new;
  end if;

  -- Staff never earn karma from an on-behalf report they logged
  if v_logged_by_staff is not null and v_effective_user = v_logged_by_staff then
    return new;
  end if;

  select coalesce(sum(points), 0)
    into v_today_points
  from public.points_events
  where user_id = v_effective_user
    and reason = 'handover_verified'
    and created_at >= date_trunc('day', now() at time zone 'utc');

  if v_today_points >= 500 then
    return new;
  end if;

  v_award := least(100, 500 - v_today_points);

  insert into public.points_events (user_id, proxy_reporter_id, item_id, handover_id, points, reason, note)
  values (v_effective_user, null, new.item_id, new.id, v_award, 'handover_verified', 'Verified handover return')
  on conflict do nothing;

  return new;
end;
$$;

-- 9. Update get_finder_leaderboard(p_period) to include unlinked proxy_reporters
create or replace function public.get_finder_leaderboard(p_period text default 'month')
returns table (
  user_id uuid,
  display_name text,
  initials text,
  points bigint,
  returns_count bigint,
  badges text[]
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_since timestamptz;
begin
  v_since := case lower(coalesce(p_period, 'month'))
    when 'week' then date_trunc('week', now() at time zone 'utc')
    when 'all' then '1970-01-01 00:00:00+00'::timestamptz
    else date_trunc('month', now() at time zone 'utc')
  end;

  return query
  with user_agg as (
    select
      pe.user_id,
      coalesce(sum(pe.points), 0)::bigint as net_points,
      count(*) filter (where pe.reason = 'handover_verified' and pe.revoked_at is null)::bigint as valid_returns
    from public.points_events pe
    where pe.user_id is not null
      and pe.created_at >= v_since
    group by pe.user_id
    having coalesce(sum(pe.points), 0) > 0
  ),
  user_all_returns as (
    select
      pe.user_id,
      count(*) filter (where pe.reason = 'handover_verified' and pe.revoked_at is null)::bigint as total_returns
    from public.points_events pe
    where pe.user_id is not null
    group by pe.user_id
  ),
  proxy_agg as (
    select
      pe.proxy_reporter_id,
      coalesce(sum(pe.points), 0)::bigint as net_points,
      count(*) filter (where pe.reason = 'handover_verified' and pe.revoked_at is null)::bigint as valid_returns
    from public.points_events pe
    where pe.proxy_reporter_id is not null
      and pe.created_at >= v_since
    group by pe.proxy_reporter_id
    having coalesce(sum(pe.points), 0) > 0
  ),
  proxy_all_returns as (
    select
      pe.proxy_reporter_id,
      count(*) filter (where pe.reason = 'handover_verified' and pe.revoked_at is null)::bigint as total_returns
    from public.points_events pe
    where pe.proxy_reporter_id is not null
    group by pe.proxy_reporter_id
  ),
  combined as (
    select
      p.id as user_id,
      case
        when p.leaderboard_opt_in and nullif(trim(p.full_name), '') is not null
          then trim(p.full_name)
        else upper(
          left(coalesce(nullif(split_part(trim(p.full_name), ' ', 1), ''), 'F'), 1) ||
          coalesce(nullif(left(split_part(trim(p.full_name), ' ', 2), 1), ''), '')
        )
      end as display_name,
      upper(
        left(coalesce(nullif(split_part(trim(p.full_name), ' ', 1), ''), 'F'), 1) ||
        coalesce(nullif(left(split_part(trim(p.full_name), ' ', 2), 1), ''), '')
      ) as initials,
      a.net_points as points,
      a.valid_returns as returns_count,
      array_remove(array[
        case when coalesce(ar.total_returns, 0) >= 1 then 'First Return' end,
        case when coalesce(ar.total_returns, 0) >= 5 then '5 Returns' end,
        case when coalesce(ar.total_returns, 0) >= 10 then 'Campus Hero' end
      ], null) as badges
    from user_agg a
    join public.profiles p on p.id = a.user_id
    left join user_all_returns ar on ar.user_id = a.user_id

    union all

    select
      pr.id as user_id,
      trim(pr.full_name) || ' (' || public.mask_student_id(pr.student_id) || ')' as display_name,
      upper(
        left(coalesce(nullif(split_part(trim(pr.full_name), ' ', 1), ''), 'F'), 1) ||
        coalesce(nullif(left(split_part(trim(pr.full_name), ' ', 2), 1), ''), '')
      ) as initials,
      pa.net_points as points,
      pa.valid_returns as returns_count,
      array_remove(array[
        case when coalesce(par.total_returns, 0) >= 1 then 'First Return' end,
        case when coalesce(par.total_returns, 0) >= 5 then '5 Returns' end,
        case when coalesce(par.total_returns, 0) >= 10 then 'Campus Hero' end
      ], null) as badges
    from proxy_agg pa
    join public.proxy_reporters pr on pr.id = pa.proxy_reporter_id
    left join proxy_all_returns par on par.proxy_reporter_id = pa.proxy_reporter_id
    where pr.linked_profile_id is null
  )
  select *
  from combined
  order by points desc, returns_count desc, user_id asc
  limit 50;
end;
$$;

-- 10. Staff-only RPC: lookup_student_for_report (service_role only)
create or replace function public.lookup_student_for_report(
  p_student_id text,
  p_staff_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff_id uuid := coalesce(p_staff_id, auth.uid());
  v_role public.user_role;
  v_sid text := btrim(coalesce(p_student_id, ''));
  v_recent_count int := 0;
  v_prof_name text;
  v_proxy_name text;
begin
  if v_staff_id is null then
    raise exception 'Staff authentication required.';
  end if;

  select role into v_role from public.profiles where id = v_staff_id;
  if v_role not in ('custodian', 'admin') then
    raise exception 'Only custodians and administrators may look up students.';
  end if;

  select count(*)
    into v_recent_count
  from public.staff_lookup_logs
  where staff_id = v_staff_id
    and created_at >= now() - interval '10 minutes';

  if v_recent_count >= 30 then
    raise exception 'Lookup rate limit reached (30 per 10 minutes). Please wait a few minutes.';
  end if;

  insert into public.staff_lookup_logs (staff_id) values (v_staff_id);

  if not public.is_valid_registration_id(v_sid) then
    raise exception 'Invalid Student / Staff ID format.';
  end if;

  select full_name
    into v_prof_name
  from public.profiles
  where upper(btrim(student_id)) = upper(v_sid)
  limit 1;

  if found then
    return jsonb_build_object(
      'found_account', true,
      'full_name', coalesce(nullif(btrim(v_prof_name), ''), 'Campus Member')
    );
  end if;

  select full_name
    into v_proxy_name
  from public.proxy_reporters
  where upper(btrim(student_id)) = upper(v_sid)
    and linked_profile_id is null
  limit 1;

  return jsonb_build_object(
    'found_account', false,
    'full_name', v_proxy_name
  );
end;
$$;

revoke all on function public.lookup_student_for_report(text, uuid) from public, anon, authenticated;
grant execute on function public.lookup_student_for_report(text, uuid) to service_role;

-- 11. Staff-only RPC: create_item_on_behalf (service_role only)
create or replace function public.create_item_on_behalf(
  p_staff_id uuid,
  p_student_id text,
  p_full_name text default null,
  p_type text default 'found',
  p_category text default 'Other',
  p_title text default '',
  p_description text default '',
  p_color text default '',
  p_brand text default '',
  p_date_lost_or_found date default current_date,
  p_location text default '',
  p_hidden_details text default '',
  p_photo_url text default null,
  p_reward_amount_inr int default null,
  p_reward_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
  v_sid text := btrim(coalesce(p_student_id, ''));
  v_name text := btrim(coalesce(p_full_name, ''));
  v_type text := lower(btrim(coalesce(p_type, '')));
  v_title text := btrim(coalesce(p_title, ''));
  v_desc text := btrim(coalesce(p_description, ''));
  v_cat text := btrim(coalesce(p_category, ''));
  v_loc text := btrim(coalesce(p_location, ''));
  v_day_count int := 0;
  v_prof public.profiles;
  v_proxy public.proxy_reporters;
  v_account_existed boolean := false;
  v_created_by uuid;
  v_proxy_id uuid := null;
  v_reporter_name text;
  v_item public.items;
begin
  if p_staff_id is null then
    raise exception 'Staff authentication required.';
  end if;

  select role into v_role from public.profiles where id = p_staff_id;
  if v_role not in ('custodian', 'admin') then
    raise exception 'Only custodians and administrators may report items on behalf of others.';
  end if;

  select count(*)
    into v_day_count
  from public.items
  where logged_by_staff_id = p_staff_id
    and created_at >= now() - interval '24 hours';

  if v_day_count >= 60 then
    raise exception 'Daily on-behalf reporting limit reached (60 per day). Please try again tomorrow.';
  end if;

  if not public.is_valid_registration_id(v_sid) then
    raise exception 'Invalid Student / Staff ID format. Use 4-32 letters, numbers, hyphens, or underscores.';
  end if;

  if v_type not in ('lost', 'found') then
    raise exception 'Item type must be lost or found.';
  end if;

  if length(v_title) < 3 or length(v_title) > 120 then
    raise exception 'Title must be between 3 and 120 characters.';
  end if;

  if v_title ~* '(https?://|www\.|[a-z0-9-]+\.(com|org|net|edu|in|io)(/|\s|$))' then
    raise exception 'Links and URLs are not allowed in the item title.';
  end if;

  if length(v_desc) < 10 or length(v_desc) > 2000 then
    raise exception 'Description must be between 10 and 2000 characters.';
  end if;

  if lower(v_cat) not in (
    'electronics', 'bags', 'id cards', 'keys', 'bottles',
    'books', 'wallets', 'clothing', 'accessories', 'other'
  ) then
    raise exception 'Please select a valid item category.';
  end if;

  if length(v_loc) < 2 or length(v_loc) > 120 then
    raise exception 'Location must be between 2 and 120 characters.';
  end if;

  if p_date_lost_or_found is not null
     and p_date_lost_or_found > greatest(current_date, (now() at time zone 'Asia/Kolkata')::date) then
    raise exception 'Date lost or found cannot be in the future.';
  end if;

  select * into v_prof
  from public.profiles
  where upper(btrim(student_id)) = upper(v_sid)
  limit 1;

  if found then
    if v_prof.id = p_staff_id then
      raise exception 'Use the regular self-report mode when reporting an item for yourself.';
    end if;
    v_account_existed := true;
    v_created_by := v_prof.id;
    v_proxy_id := null;
    v_reporter_name := coalesce(nullif(btrim(v_prof.full_name), ''), 'Campus Member');
  else
    if length(v_name) < 2 or length(v_name) > 120 then
      raise exception 'Full name (2-120 characters) is required when no account exists for this ID.';
    end if;

    insert into public.proxy_reporters (student_id, full_name, created_by)
    values (v_sid, v_name, p_staff_id)
    on conflict ((upper(btrim(student_id))))
    do update set
      full_name = coalesce(nullif(btrim(excluded.full_name), ''), public.proxy_reporters.full_name)
    returning * into v_proxy;

    v_account_existed := false;
    v_created_by := p_staff_id;
    v_proxy_id := v_proxy.id;
    v_reporter_name := v_proxy.full_name;
  end if;

  insert into public.items (
    type,
    category,
    title,
    description,
    color,
    brand,
    photo_url,
    date_lost_or_found,
    location,
    hidden_details,
    status,
    created_by,
    custodian_id,
    reporter_student_id,
    logged_by_staff_id,
    proxy_reporter_id,
    reward_amount_inr,
    reward_note,
    reward_status
  )
  values (
    v_type::public.item_type,
    v_cat,
    v_title,
    v_desc,
    btrim(coalesce(p_color, '')),
    btrim(coalesce(p_brand, '')),
    nullif(btrim(coalesce(p_photo_url, '')), ''),
    coalesce(p_date_lost_or_found, current_date),
    v_loc,
    btrim(coalesce(p_hidden_details, '')),
    case when v_type = 'found' then 'in_custody'::public.item_status else 'reported'::public.item_status end,
    v_created_by,
    case when v_type = 'found' then p_staff_id else null end,
    v_sid,
    p_staff_id,
    v_proxy_id,
    case when v_type = 'lost' then p_reward_amount_inr else null end,
    case when v_type = 'lost' then nullif(btrim(coalesce(p_reward_note, '')), '') else null end,
    case when v_type = 'lost' and coalesce(p_reward_amount_inr, 0) > 0 then 'offered' else 'none' end
  )
  returning * into v_item;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (
    p_staff_id,
    'ITEM_REPORTED_ON_BEHALF',
    'item',
    v_item.id,
    jsonb_build_object(
      'staff_id', p_staff_id,
      'student_id', v_sid,
      'item_id', v_item.id,
      'account_existed', v_account_existed,
      'proxy_reporter_id', v_proxy_id
    )
  );

  if v_account_existed then
    insert into public.notifications (user_id, type, title, message, item_id)
    values (
      v_created_by,
      'item_reported_on_behalf',
      'Staff reported an item on your behalf',
      'Staff reported an item on your behalf: ' || v_title,
      v_item.id
    );
  end if;

  return jsonb_build_object(
    'item', to_jsonb(v_item),
    'account_existed', v_account_existed,
    'proxy_reporter_id', v_proxy_id,
    'reporter_name', v_reporter_name
  );
end;
$$;

revoke all on function public.create_item_on_behalf(
  uuid, text, text, text, text, text, text, text, text, date, text, text, text, int, text
) from public, anon, authenticated;
grant execute on function public.create_item_on_behalf(
  uuid, text, text, text, text, text, text, text, text, date, text, text, text, int, text
) to service_role;

-- 12. Idempotent proxy linking RPC + profile trigger
create or replace function public.link_proxy_reporter_to_profile(
  p_profile_id uuid,
  p_student_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sid text := nullif(btrim(coalesce(p_student_id, '')), '');
  v_proxy public.proxy_reporters;
  v_items_moved int := 0;
  v_points_moved int := 0;
begin
  if p_profile_id is null or v_sid is null then
    return jsonb_build_object('linked', false, 'reason', 'missing_params');
  end if;

  select * into v_proxy
  from public.proxy_reporters
  where upper(btrim(student_id)) = upper(v_sid)
  for update;

  if not found then
    return jsonb_build_object('linked', false, 'reason', 'no_proxy');
  end if;

  if v_proxy.linked_profile_id is not null then
    return jsonb_build_object('linked', false, 'already_linked', true, 'proxy_reporter_id', v_proxy.id);
  end if;

  update public.proxy_reporters
  set linked_profile_id = p_profile_id,
      linked_at = now()
  where id = v_proxy.id
    and linked_profile_id is null;

  update public.items
  set created_by = p_profile_id
  where proxy_reporter_id = v_proxy.id
    and created_by <> p_profile_id;
  get diagnostics v_items_moved = row_count;

  update public.points_events
  set user_id = p_profile_id,
      proxy_reporter_id = null
  where proxy_reporter_id = v_proxy.id;
  get diagnostics v_points_moved = row_count;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, details)
  values (
    p_profile_id,
    'PROXY_REPORTER_LINKED',
    'proxy_reporter',
    v_proxy.id,
    jsonb_build_object(
      'proxy_reporter_id', v_proxy.id,
      'profile_id', p_profile_id,
      'student_id', v_proxy.student_id,
      'items_moved', v_items_moved,
      'points_moved', v_points_moved
    )
  );

  return jsonb_build_object(
    'linked', true,
    'proxy_reporter_id', v_proxy.id,
    'items_moved', v_items_moved,
    'points_moved', v_points_moved
  );
end;
$$;

revoke all on function public.link_proxy_reporter_to_profile(uuid, text) from public, anon, authenticated;
grant execute on function public.link_proxy_reporter_to_profile(uuid, text) to service_role;

create or replace function public.trg_link_proxy_reporter_on_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if nullif(btrim(coalesce(new.student_id, '')), '') is not null then
    perform public.link_proxy_reporter_to_profile(new.id, new.student_id);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_link_proxy_reporter on public.profiles;
create trigger trg_profiles_link_proxy_reporter
  after insert or update of student_id on public.profiles
  for each row
  execute function public.trg_link_proxy_reporter_on_profile();
