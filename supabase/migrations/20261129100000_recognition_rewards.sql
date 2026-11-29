-- Recognition & Rewards System (idempotent migration)
-- Do not modify existing migrations or weaken RLS/role protection.

-- 1. Profile opt-in flag for public leaderboard display name (no changes to profiles GRANTs)
alter table public.profiles
  add column if not exists leaderboard_opt_in boolean not null default false;

-- 2. Voluntary reward pledge columns on items (platform never holds/moves money)
alter table public.items
  add column if not exists reward_amount_inr int;

alter table public.items
  add column if not exists reward_note text;

alter table public.items
  add column if not exists reward_status text not null default 'none';

alter table public.items
  add column if not exists reward_given_at timestamptz;

alter table public.items
  add column if not exists reward_confirmed_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'items_reward_amount_inr_check' and conrelid = 'public.items'::regclass
  ) then
    alter table public.items
      add constraint items_reward_amount_inr_check
      check (reward_amount_inr is null or (reward_amount_inr >= 0 and reward_amount_inr <= 5000));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'items_reward_status_check' and conrelid = 'public.items'::regclass
  ) then
    alter table public.items
      add constraint items_reward_status_check
      check (reward_status in ('none', 'offered', 'given', 'confirmed'));
  end if;
end $$;

-- 3. Immutable points_events ledger (written only by SECURITY DEFINER trigger/RPC)
create table if not exists public.points_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  item_id uuid references public.items(id) on delete set null,
  handover_id uuid references public.handovers(id) on delete set null,
  points int not null,
  reason text not null check (reason in ('handover_verified', 'admin_revoked')),
  note text,
  revoked_by uuid references public.profiles(id) on delete set null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists points_events_user_created_idx
  on public.points_events (user_id, created_at desc);

create unique index if not exists points_events_handover_award_uidx
  on public.points_events (handover_id)
  where reason = 'handover_verified' and handover_id is not null;

alter table public.points_events enable row level security;

revoke all on table public.points_events from public, anon, authenticated;
grant select on table public.points_events to authenticated;
grant all on table public.points_events to service_role;

drop policy if exists "points_events_select_own" on public.points_events;
create policy "points_events_select_own"
  on public.points_events for select to authenticated
  using (auth.uid() = user_id or public.is_admin());

-- 4. Award points ONLY on handover_verified for FOUND items (never self-claims, daily cap 500 pts)
create or replace function public.award_points_on_handover_verified()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item_type public.item_type;
  v_finder_id uuid;
  v_claimant_id uuid;
  v_today_points int;
  v_award int := 100;
begin
  if new.handover_status <> 'completed' then
    return new;
  end if;

  if tg_op = 'UPDATE' and old.handover_status = 'completed' then
    return new;
  end if;

  select i.type, i.created_by, c.claimant_id
    into v_item_type, v_finder_id, v_claimant_id
  from public.items i
  left join public.claims c on c.id = new.claim_id
  where i.id = new.item_id;

  -- Only award to the finder of a FOUND item, never to the claimant or for own item
  if v_item_type <> 'found' or v_finder_id is null or v_finder_id = v_claimant_id then
    return new;
  end if;

  -- Daily cap: max 500 points per UTC day per user
  select coalesce(sum(points), 0)
    into v_today_points
  from public.points_events
  where user_id = v_finder_id
    and reason = 'handover_verified'
    and created_at >= date_trunc('day', now() at time zone 'utc');

  if v_today_points >= 500 then
    return new;
  end if;

  v_award := least(100, 500 - v_today_points);

  insert into public.points_events (user_id, item_id, handover_id, points, reason, note)
  values (v_finder_id, new.item_id, new.id, v_award, 'handover_verified', 'Verified handover return')
  on conflict do nothing;

  return new;
end;
$$;

drop trigger if exists handovers_award_points_trg on public.handovers;
create trigger handovers_award_points_trg
  after update on public.handovers
  for each row
  execute function public.award_points_on_handover_verified();

-- 5. Admin-only points revocation RPC
create or replace function public.revoke_points_event(
  p_event_id uuid,
  p_reason text default 'Revoked by administrator'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target public.points_events;
  v_rev_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only administrators may revoke points';
  end if;

  select * into v_target from public.points_events where id = p_event_id for update;
  if not found then
    raise exception 'Points event not found';
  end if;

  if v_target.reason <> 'handover_verified' or v_target.revoked_at is not null then
    raise exception 'Points event is already revoked or cannot be revoked';
  end if;

  update public.points_events
  set revoked_by = auth.uid(),
      revoked_at = now()
  where id = p_event_id;

  insert into public.points_events (user_id, item_id, handover_id, points, reason, note, revoked_by, revoked_at)
  values (
    v_target.user_id,
    v_target.item_id,
    v_target.handover_id,
    -abs(v_target.points),
    'admin_revoked',
    coalesce(nullif(trim(p_reason), ''), 'Revoked by administrator'),
    auth.uid(),
    now()
  )
  returning id into v_rev_id;

  perform public.record_audit(
    'points_revoked',
    'points_event',
    p_event_id,
    jsonb_build_object('user_id', v_target.user_id, 'points', -abs(v_target.points), 'reason', p_reason)
  );

  return jsonb_build_object('revoked_event_id', p_event_id, 'compensating_event_id', v_rev_id);
end;
$$;

-- 6. Leaderboard RPC (all-time or month; respects leaderboard_opt_in, defaults to initials)
create or replace function public.get_finder_leaderboard(p_period text default 'all')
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
  if lower(coalesce(p_period, 'all')) = 'month' then
    v_since := date_trunc('month', now() at time zone 'utc');
  else
    v_since := '-infinity'::timestamptz;
  end if;

  return query
  with agg as (
    select
      pe.user_id,
      coalesce(sum(pe.points), 0)::bigint as net_points,
      count(*) filter (where pe.reason = 'handover_verified' and pe.revoked_at is null)::bigint as valid_returns
    from public.points_events pe
    where pe.created_at >= v_since
    group by pe.user_id
    having coalesce(sum(pe.points), 0) > 0
  ),
  all_returns as (
    select
      pe.user_id,
      count(*) filter (where pe.reason = 'handover_verified' and pe.revoked_at is null)::bigint as total_returns
    from public.points_events pe
    group by pe.user_id
  )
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
  from agg a
  join public.profiles p on p.id = a.user_id
  left join all_returns ar on ar.user_id = a.user_id
  order by a.net_points desc, a.valid_returns desc, p.id asc
  limit 50;
end;
$$;

-- 7. Opt-in toggle RPC (does not alter profiles GRANTs)
create or replace function public.set_leaderboard_opt_in(p_opt_in boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  update public.profiles
  set leaderboard_opt_in = coalesce(p_opt_in, false)
  where id = auth.uid();

  return coalesce(p_opt_in, false);
end;
$$;

-- 8. Voluntary reward status transition RPC (owner marks given, finder confirms; never self-reward)
create or replace function public.update_reward_handover_status(
  p_item_id uuid,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.items;
  v_claimant_id uuid;
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select * into v_item from public.items where id = p_item_id for update;
  if not found then
    raise exception 'Item not found';
  end if;

  if v_item.status <> 'returned' then
    raise exception 'Reward handover can only be updated after verified handover (item status must be returned)';
  end if;

  select c.claimant_id into v_claimant_id
  from public.handovers h
  join public.claims c on c.id = h.claim_id
  where h.item_id = p_item_id and h.handover_status = 'completed'
  order by h.handed_over_at desc nulls last
  limit 1;

  if p_action = 'mark_given' then
    if v_uid = v_item.created_by and v_item.type = 'found' then
      raise exception 'Finder cannot mark their own reward as given';
    end if;
    if v_uid <> coalesce(v_claimant_id, v_item.created_by) then
      raise exception 'Only the verified owner/claimant may mark the reward as given';
    end if;
    if v_item.reward_status <> 'offered' then
      raise exception 'No offered reward is pending';
    end if;

    update public.items
    set reward_status = 'given',
        reward_given_at = now()
    where id = p_item_id;

    return jsonb_build_object('item_id', p_item_id, 'reward_status', 'given');
  elsif p_action = 'confirm_received' then
    if v_item.type <> 'found' or v_uid <> v_item.created_by then
      raise exception 'Only the item finder may confirm reward receipt';
    end if;
    if v_uid = v_claimant_id then
      raise exception 'Reward cannot be claimed by the item claimant';
    end if;
    if v_item.reward_status <> 'given' then
      raise exception 'Owner must mark the reward as given first';
    end if;

    update public.items
    set reward_status = 'confirmed',
        reward_confirmed_at = now()
    where id = p_item_id;

    return jsonb_build_object('item_id', p_item_id, 'reward_status', 'confirmed');
  else
    raise exception 'Unsupported reward action: %', p_action;
  end if;
end;
$$;

revoke execute on function public.revoke_points_event(uuid, text) from public, anon;
revoke execute on function public.get_finder_leaderboard(text) from public;
revoke execute on function public.set_leaderboard_opt_in(boolean) from public, anon;
revoke execute on function public.update_reward_handover_status(uuid, text) from public, anon;

grant execute on function public.revoke_points_event(uuid, text) to authenticated, service_role;
grant execute on function public.get_finder_leaderboard(text) to anon, authenticated, service_role;
grant execute on function public.set_leaderboard_opt_in(boolean) to authenticated;
grant execute on function public.update_reward_handover_status(uuid, text) to authenticated;
