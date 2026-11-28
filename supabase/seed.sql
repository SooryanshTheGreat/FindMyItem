-- ============================================================================
-- FindMyItem — demo seed data (Member 1)
-- ----------------------------------------------------------------------------
-- Run AFTER supabase/schema.sql. Safe to re-run (ON CONFLICT guards).
--
-- Demo accounts (password for ALL five: demo1234)
--   ava.member@findmyitem.demo   member     11111111-…
--   custodian@findmyitem.demo    custodian  22222222-…
--   admin@findmyitem.demo        admin      33333333-…
--   dev.student@findmyitem.demo  member     44444444-…
--   ezra.student@findmyitem.demo member     55555555-…
--
-- The handover code stored for the demo handover is: DEMO-4471
-- (its SHA-256 hex digest is stored, never the plain code).
-- ============================================================================

-- pgcrypto provides crypt()/gen_salt() for password hashing. Supabase keeps
-- extensions in the `extensions` schema, so we qualify the calls.
do $$
begin
  create extension if not exists pgcrypto with schema extensions;
exception
  when duplicate_object then null;
end $$;

-- ----------------------------------------------------------------------------
-- 1. DEMO USERS (auth.users)
-- ----------------------------------------------------------------------------
-- Fixed UUIDs make every cross-reference in this seed deterministic.
-- Note: schema.sql defines a trigger that auto-creates a profile row when an
-- auth user is inserted; that trigger WILL fire here too (as intended — it
-- proves auto-profile creation works). The next statement then reconciles
-- roles for the staff accounts.
insert into auth.users (
  id, email, encrypted_password, raw_user_meta_data, email_confirmed_at
) values
  ('11111111-1111-1111-1111-111111111111', 'ava.member@findmyitem.demo',
   extensions.crypt('demo1234', extensions.gen_salt('bf', 8)),
   '{"full_name": "Ava Member"}'::jsonb, now()),
  ('22222222-2222-2222-2222-222222222222', 'custodian@findmyitem.demo',
   extensions.crypt('demo1234', extensions.gen_salt('bf', 8)),
   '{"full_name": "Cleo Custodian"}'::jsonb, now()),
  ('33333333-3333-3333-3333-333333333333', 'admin@findmyitem.demo',
   extensions.crypt('demo1234', extensions.gen_salt('bf', 8)),
   '{"full_name": "Alex Admin"}'::jsonb, now()),
  ('44444444-4444-4444-4444-444444444444', 'dev.student@findmyitem.demo',
   extensions.crypt('demo1234', extensions.gen_salt('bf', 8)),
   '{"full_name": "Dev Student"}'::jsonb, now()),
  ('55555555-5555-5555-5555-555555555555', 'ezra.student@findmyitem.demo',
   extensions.crypt('demo1234', extensions.gen_salt('bf', 8)),
   '{"full_name": "Ezra Student"}'::jsonb, now())
on conflict (id) do nothing;

-- ----------------------------------------------------------------------------
-- 2. PROFILES (reconcile roles — trigger already created 'member' rows)
-- ----------------------------------------------------------------------------
insert into public.profiles (id, full_name, email, role) values
  ('11111111-1111-1111-1111-111111111111', 'Ava Member',    'ava.member@findmyitem.demo',   'member'),
  ('22222222-2222-2222-2222-222222222222', 'Cleo Custodian','custodian@findmyitem.demo',    'custodian'),
  ('33333333-3333-3333-3333-333333333333', 'Alex Admin',    'admin@findmyitem.demo',        'admin'),
  ('44444444-4444-4444-4444-444444444444', 'Dev Student',   'dev.student@findmyitem.demo',   'member'),
  ('55555555-5555-5555-5555-555555555555', 'Ezra Student',  'ezra.student@findmyitem.demo',  'member')
on conflict (id) do update
  set role      = excluded.role,
      full_name = excluded.full_name,
      email     = excluded.email;

-- ----------------------------------------------------------------------------
-- 3. ITEMS (demo inventory)
-- ----------------------------------------------------------------------------
insert into public.items (
  id, tag_number, type, category, title, description, color, brand,
  date_lost_or_found, location, hidden_details, shelf_location, status, created_by
) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', null, 'lost', 'Electronics',
   'Black iPhone 12',
   'Lost around the main library reading tables. Black case, small dent on corner.',
   'black', 'Apple', '2026-11-20', 'Main Library, 2nd floor',
   '', null, 'reported',
   '44444444-4444-4444-4444-444444444444'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'LNF-0001', 'found', 'Electronics',
   'Black iPhone 12 (deposited at LNF desk)',
   'Found on a library table, handed to the Lost-and-Found desk and shelved.',
   'black', 'Apple', '2026-11-21', 'Main Library, 2nd floor',
   'Serial 8842, blue screen protector, ID photo on lock screen', 'Shelf A2', 'in_custody',
   '11111111-1111-1111-1111-111111111111'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', null, 'lost', 'Bags',
   'Grey backpack with red zipper pull',
   'Grey backpack, one red zipper pull, water bottle inside. Lost between lecture halls.',
   'grey', '', '2026-11-18', 'Lecture Hall B corridor',
   '', null, 'reported',
   '55555555-5555-5555-5555-555555555555'),
  -- Sprint 11: status is 'claimed' so the demo handover is completable —
  -- mark_handover_verified() only returns an item from 'claimed', and it is
  -- the only path to 'returned'. The seeded claim below is 'approved' to
  -- match (an item may not be claimed without an approved claim).
  ('dddddddd-dddd-dddd-dddd-dddddddddddd', 'LNF-0002', 'found', 'Electronics',
   'Silver laptop charger (Dell)',
   'Silver Dell laptop charger with slightly frayed cable, found at the cafeteria.',
   'silver', 'Dell', '2026-11-25', 'Cafeteria',
   'Model DP10, frayed cable, sticker on plug side', null, 'claimed',
   '55555555-5555-5555-5555-555555555555')
on conflict (id) do nothing;

-- ----------------------------------------------------------------------------
-- 4. MATCHES (demo weighted match: lost aaaa <-> found bbbb)
-- ----------------------------------------------------------------------------
insert into public.matches (
  id, lost_item_id, found_item_id, confidence_score, match_status
) values
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
   'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
   'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
   87.50, 'confirmed')
on conflict (id) do nothing;

-- ----------------------------------------------------------------------------
-- 5. CLAIMS
--    * ffff… is APPROVED: it backs the demo handover (code DEMO-4471), which
--      can now only be completed for an approved claim on a 'claimed' item.
--    * 7777… is PENDING on the SAME item: it keeps the approve/reject demo
--      available and demonstrates the one-approved-claim-per-item rule
--      (approving it must fail with 'Another claim for this item is already
--      approved').
-- Each insert below fires claims_audit_submitted, which writes the
-- 'claim_submitted' audit row (see section 7).
-- ----------------------------------------------------------------------------
insert into public.claims (
  id, item_id, claimant_id, claim_status, verification_notes
) values
  ('ffffffff-ffff-ffff-ffff-ffffffffffff',
   'dddddddd-dddd-dddd-dddd-dddddddddddd',
   '44444444-4444-4444-4444-444444444444',
   'approved',
   'Charger matches mine — I can verify the cable wear and the sticker.'),
  ('77777777-7777-7777-7777-777777777777',
   'dddddddd-dddd-dddd-dddd-dddddddddddd',
   '11111111-1111-1111-1111-111111111111',
   'pending',
   'I think this charger is mine — mine has the same sticker on the plug side.')
on conflict (id) do nothing;

-- ----------------------------------------------------------------------------
-- 6. HANDOVERS (demo pending handover; code DEMO-4471, stored as SHA-256 hex)
--    expires_at is set explicitly: verification rejects a NULL expiry, so a
--    seeded code without one could never be completed. 30 days keeps the
--    demo usable.
-- ----------------------------------------------------------------------------
insert into public.handovers (
  id, item_id, claim_id, custodian_id, handover_code_hash, handover_status,
  handed_over_at, expires_at
) values
  ('99999999-9999-9999-9999-999999999999',
   'dddddddd-dddd-dddd-dddd-dddddddddddd',
   'ffffffff-ffff-ffff-ffff-ffffffffffff',
   '22222222-2222-2222-2222-222222222222',
   encode(sha256(convert_to('DEMO-4471', 'UTF8')), 'hex'),
   'pending', null, now() + interval '30 days')
on conflict (id) do nothing;

-- ----------------------------------------------------------------------------
-- 7. AUDIT LOGS (demo history)
--    The 'claim_submitted' rows are NOT seeded here: the claims_audit_submitted
--    trigger writes one per claim inserted in section 5, in the same
--    transaction. Adding them here as well would duplicate the events.
-- ----------------------------------------------------------------------------
insert into public.audit_logs (
  id, actor_id, action, entity_type, entity_id, details
) values
  ('00000000-0000-0000-0000-000000000111',
   '33333333-3333-3333-3333-333333333333', 'role_changed', 'profile',
   '22222222-2222-2222-2222-222222222222', '{"role": "custodian"}'::jsonb),
  ('00000000-0000-0000-0000-000000000121',
   '22222222-2222-2222-2222-222222222222', 'item_received_in_custody', 'item',
   'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
   '{"tag_number": "LNF-0001", "shelf_location": "Shelf A2"}'::jsonb)
on conflict (id) do nothing;
