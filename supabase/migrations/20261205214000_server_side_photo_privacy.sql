-- ============================================================================
-- Server-side found-item photo privacy, private originals bucket, and reveal rule
-- Idempotent migration.
-- ============================================================================

alter table public.items
  add column if not exists original_photo_path text;

-- Ensure private originals bucket & public previews bucket exist.
insert into storage.buckets (id, name, public)
values
  ('found-item-originals', 'found-item-originals', false),
  ('found-item-previews', 'found-item-previews', true),
  ('item-images', 'item-images', true)
on conflict (id) do update
  set public = excluded.public;

-- Storage RLS: previews and lost item-images are publicly readable;
-- found-item-originals has NO client read/write policy (service_role only).
drop policy if exists "found_previews_public_read" on storage.objects;
create policy "found_previews_public_read"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'found-item-previews');

drop policy if exists "found_originals_no_public_read" on storage.objects;
drop policy if exists "found_originals_read" on storage.objects;
drop policy if exists "found_originals_select" on storage.objects;

-- Reveal rule: true ONLY for reporter, ADMIN/CUSTODIAN, or a claimant with
-- an APPROVED or COMPLETED claim for that item. PENDING must NOT reveal.
create or replace function public.can_view_original_item_photo(
  p_item_id uuid,
  p_user_id uuid default auth.uid()
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.items i
     where i.id = p_item_id
       and p_user_id is not null
       and (
         i.created_by = p_user_id
         or exists (
           select 1
             from public.profiles p
            where p.id = p_user_id
              and p.role in ('admin', 'custodian')
         )
         or exists (
           select 1
             from public.claims c
            where c.item_id = i.id
              and c.claimant_id = p_user_id
              and c.claim_status in ('approved', 'completed')
         )
       )
  );
$$;

revoke all on function public.can_view_original_item_photo(uuid, uuid) from public, anon;
grant execute on function public.can_view_original_item_photo(uuid, uuid) to authenticated, service_role;
