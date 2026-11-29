-- Allow any email domain + enforce one account per Student/Staff Registration ID
-- Also store optional reporter_student_id on items. Does not touch existing migrations or profiles grants.

-- 1. Remove organisation-only email domain restriction trigger
drop trigger if exists trg_enforce_allowed_signup_domain on auth.users;

-- 2. Enforce unique non-empty Student/Staff ID on profiles (one account per registration ID)
create unique index if not exists profiles_student_id_uidx
  on public.profiles (upper(trim(student_id)))
  where nullif(trim(student_id), '') is not null;

-- 3. Update handle_new_user() to persist student_id and reject duplicate registration IDs clearly
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student_id text;
begin
  v_student_id := nullif(trim(coalesce(new.raw_user_meta_data ->> 'student_id', '')), '');

  if v_student_id is not null and exists (
    select 1 from public.profiles
    where upper(trim(student_id)) = upper(v_student_id)
  ) then
    raise exception 'An account with this Student / Staff ID is already registered.';
  end if;

  insert into public.profiles (id, full_name, email, student_id, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    coalesce(new.email, ''),
    v_student_id,
    'member'
  );
  return new;
end;
$$;

-- 4. Public availability check RPC for friendly signup feedback (never leaks PII)
create or replace function public.check_registration_id_available(p_student_id text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sid text := nullif(trim(coalesce(p_student_id, '')), '');
begin
  if v_sid is null then
    return false;
  end if;
  return not exists (
    select 1 from public.profiles
    where upper(trim(student_id)) = upper(v_sid)
  );
end;
$$;

revoke execute on function public.check_registration_id_available(text) from public;
grant execute on function public.check_registration_id_available(text) to anon, authenticated, service_role;

-- 5. Store Student/Staff ID on lost/found item reports
alter table public.items
  add column if not exists reporter_student_id text;
