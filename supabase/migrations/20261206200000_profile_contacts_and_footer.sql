-- ============================================================================
-- Profile Contacts (Phone Numbers), Validation, RLS & Audit Event Types
-- Idempotent migration (safe to run multiple times via npm run db:migrate).
-- ============================================================================

-- 1. Normalise Indian mobile numbers (+91 optional, 10 digits starting 6-9 -> +91XXXXXXXXXX)
create or replace function public.normalize_indian_mobile(p_phone text)
returns text
language plpgsql
immutable
as $$
declare
  v_clean text;
begin
  v_clean := regexp_replace(btrim(coalesce(p_phone, '')), '[\s\-()]', '', 'g');
  if v_clean ~ '^(\+91)?[6-9][0-9]{9}$' then
    if left(v_clean, 3) = '+91' then
      return v_clean;
    end if;
    return '+91' || v_clean;
  end if;
  return null;
end;
$$;

revoke all on function public.normalize_indian_mobile(text) from public, anon;
grant execute on function public.normalize_indian_mobile(text) to authenticated, service_role;

-- 2. profile_contacts table (strictly private: user owns row; staff reads via server route only)
create table if not exists public.profile_contacts (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  phone text not null check (phone ~ '^\+91[6-9][0-9]{9}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.trg_profile_contacts_normalize()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_norm text;
begin
  v_norm := public.normalize_indian_mobile(new.phone);
  if v_norm is null then
    raise exception 'Invalid Indian mobile number. Enter 10 digits starting with 6-9 (optional +91).';
  end if;
  new.phone := v_norm;
  if tg_op = 'UPDATE' then
    new.updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profile_contacts_normalize_biu on public.profile_contacts;
create trigger trg_profile_contacts_normalize_biu
  before insert or update on public.profile_contacts
  for each row
  execute function public.trg_profile_contacts_normalize();

alter table public.profile_contacts enable row level security;
revoke all on table public.profile_contacts from public, anon, authenticated;
grant select, insert, update on table public.profile_contacts to authenticated;
grant all on table public.profile_contacts to service_role;

drop policy if exists "profile_contacts_select_own" on public.profile_contacts;
create policy "profile_contacts_select_own"
  on public.profile_contacts for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "profile_contacts_insert_own" on public.profile_contacts;
create policy "profile_contacts_insert_own"
  on public.profile_contacts for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "profile_contacts_update_own" on public.profile_contacts;
create policy "profile_contacts_update_own"
  on public.profile_contacts for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 3. Update handle_new_user() to validate & store phone from user_metadata atomically
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student_id text;
  v_raw_phone text;
  v_norm_phone text;
begin
  v_student_id := nullif(trim(coalesce(new.raw_user_meta_data ->> 'student_id', '')), '');
  v_raw_phone := nullif(trim(coalesce(new.raw_user_meta_data ->> 'phone', '')), '');

  if v_student_id is not null and exists (
    select 1 from public.profiles
    where upper(trim(student_id)) = upper(v_student_id)
  ) then
    raise exception 'An account with this Student / Staff ID is already registered.';
  end if;

  if v_raw_phone is not null then
    v_norm_phone := public.normalize_indian_mobile(v_raw_phone);
    if v_norm_phone is null then
      raise exception 'Invalid Indian mobile number. Enter 10 digits starting with 6-9 (optional +91).';
    end if;
  end if;

  insert into public.profiles (id, full_name, email, student_id, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    coalesce(new.email, ''),
    v_student_id,
    'member'
  );

  if v_norm_phone is not null then
    insert into public.profile_contacts (user_id, phone)
    values (new.id, v_norm_phone)
    on conflict (user_id) do update set phone = excluded.phone, updated_at = now();
  end if;

  return new;
end;
$$;

-- 4. Require a phone number in profile_contacts on authenticated self-reports
create or replace function public.trg_require_phone_on_self_report()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_user = 'service_role'
     or auth.uid() is null
     or new.logged_by_staff_id is not null
     or current_setting('app.bypass_limits', true) = 'on' then
    return new;
  end if;

  if not exists (select 1 from public.profile_contacts where user_id = auth.uid()) then
    raise exception 'PHONE_REQUIRED: Please add your phone number before reporting an item.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_items_require_phone on public.items;
create trigger trg_items_require_phone
  before insert on public.items
  for each row
  execute function public.trg_require_phone_on_self_report();

-- 5. Register new audit event types (never store raw phone numbers in audit details)
insert into public.audit_event_types (action, entity_type, description)
select v.action, v.entity_type, v.description
from (values
  ('PHONE_VIEWED', 'profile', 'staff viewed a user phone number via contact route'),
  ('PHONE_CHANGED', 'profile', 'user added or updated their own phone number')
) as v(action, entity_type, description)
where not exists (
  select 1 from public.audit_event_types a where a.action = v.action
);
