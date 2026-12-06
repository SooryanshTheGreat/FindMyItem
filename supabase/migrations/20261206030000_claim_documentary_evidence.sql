-- Migration: Add documentary evidence support to claims and create private storage bucket
-- Created at: 2026-12-06 03:00:00

-- 1. Add documentary evidence columns to public.claims
alter table public.claims
  add column if not exists documentary_evidence_url       text,
  add column if not exists documentary_evidence_filename  text,
  add column if not exists documentary_evidence_size      bigint,
  add column if not exists documentary_evidence_mime_type text;

-- 2. Create private storage bucket for claim evidence
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'claim-evidence',
  'claim-evidence',
  false,
  5242880, -- 5 MB
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

-- 3. Storage RLS Policies for 'claim-evidence' bucket

-- Allow authenticated users to upload their own evidence
drop policy if exists "claimants_can_upload_evidence" on storage.objects;
create policy "claimants_can_upload_evidence"
  on storage.objects for insert
  with check (
    bucket_id = 'claim-evidence' and
    (storage.foldername(name))[1] = auth.uid()::text
  );

-- Allow claimants to read their own evidence
drop policy if exists "claimants_can_read_own_evidence" on storage.objects;
create policy "claimants_can_read_own_evidence"
  on storage.objects for select
  using (
    bucket_id = 'claim-evidence' and
    (storage.foldername(name))[1] = auth.uid()::text
  );

-- Allow staff (custodian/admin) to read evidence for any claim
-- Note: storage.objects does not have a direct link to claims table,
-- but the folder structure is owner_id/filename.
-- Staff role check is done via the profiles table.
drop policy if exists "staff_can_read_all_evidence" on storage.objects;
create policy "staff_can_read_all_evidence"
  on storage.objects for select
  using (
    bucket_id = 'claim-evidence' and
    exists (
      select 1 from public.profiles
      where id = auth.uid() and role in ('admin', 'custodian')
    )
  );

-- Allow claimants to delete/replace their own evidence
drop policy if exists "claimants_can_delete_own_evidence" on storage.objects;
create policy "claimants_can_delete_own_evidence"
  on storage.objects for delete
  using (
    bucket_id = 'claim-evidence' and
    (storage.foldername(name))[1] = auth.uid()::text
  );
