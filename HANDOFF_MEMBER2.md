# Member 2 Handoff — Items & Matching System

## 1. Public API Reference

### A. `src/utils/matchingAlgorithm.js`
- **Constants**:
  - `MATCH_WEIGHTS`: `{ titleDescription: 35, colour: 20, brand: 15, date: 15, location: 15 }` (total = `100`, unchanged)
  - `DEFAULT_MATCH_THRESHOLD`: `40`
  - `DEFAULT_MAX_DATE_DIFF_DAYS`: `45`
  - `TITLE_SIMILARITY_FLOOR`: `0.2` (below this a pair is vetoed — see §5)
- **Functions**:
  - `calculateMatchScore(itemA, itemB, options?)` → `{ totalScore, confidence, categoryMatched, isMatch, threshold, breakdown, matchedAttributes, vetoReason, reason }`
    - `category` must match (normalized via `normalizeCategory`); mismatch or missing returns `totalScore: 0`, `isMatch: false`, `vetoReason: null`.
    - `isMatch = vetoReason === null && totalScore >= threshold`. A veto forces `isMatch: false` but **leaves `totalScore`/`confidence` intact** so diagnostics stay meaningful.
    - `vetoReason` is `null` or a `"; "`-joined string of `colour mismatch` / `brand mismatch` / `title/description similarity below 0.2`.
  - `findMatchingCandidates(targetItem, candidateItems?, options?)` → ranked array of `{ candidate, item, ...scoreResult }` sorted by `totalScore` descending.
    - `options`: `{ threshold = 40, minScore = threshold, requireOppositeType = true, includeVetoed = false, limit, maxDateDiffDays = 45 }`
    - Entries with a `vetoReason` are skipped unless `includeVetoed: true`.
  - Helpers: `normalizeText`, `tokenize`, `normalizeCategory`, `extractItemAttributes`, `scoreTitleDescription`, `scoreColour`, `scoreBrand`, `scoreDateProximity`, `scoreLocation`.

### B. `src/services/itemService.js`
All async functions return `{ data, error }` (plus `count` on list queries). Never throws uncaught exceptions.
- **Constants**:
  - `ITEM_IMAGES_BUCKET`: `'item-images'`
  - `MAX_IMAGE_SIZE_BYTES`: `5 * 1024 * 1024` (5 MB)
  - `ALLOWED_IMAGE_MIME_TYPES`: `['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']`
  - `PUBLIC_COLUMNS`: `'id, type, category, title, description, color, brand, date_reported, location, image_url, reporter_id, status, tag_number, shelf_location, created_at'` (excludes `private_details`)
  - `ITEM_TYPES`: `{ LOST: 'LOST', FOUND: 'FOUND' }`
  - `ITEM_STATUSES`: `{ REPORTED: 'REPORTED', IN_CUSTODY: 'IN_CUSTODY', CLAIMED: 'CLAIMED', RETURNED: 'RETURNED', DISPOSED: 'DISPOSED' }` (strictly matches `schema.sql` CHECK constraint; `'MATCHED'` is rejected).
- **Reporting & CRUD**:
  - `reportLostItem(itemData, reporterIdOrOptions?)` → forces `type: 'LOST'`, uploads optional `imageFile`, rolls back storage object if DB insert fails.
  - `reportFoundItem(itemData, reporterIdOrOptions?)` → forces `type: 'FOUND'`, supports `private_details` and `imageFile`.
  - `createItem(itemData, reporterIdOrOptions?)`, `updateItem(id, updates, options?)`, `deleteItem(id, options?)`, `updatePrivateDetails(id, privateDetails)`.
- **Retrieval & Search**:
  - `getItemById(id)` → public columns + reporter profile (`profiles!reporter_id`).
  - `getItemPrivateDetails(itemId)` → `{ id, reporter_id, private_details }` (intended only for reporter/Custodian/Admin).
  - `getItems(filters?)`, `getLostItems(filters?)`, `getFoundItems(filters?)`, `searchItems(queryText, filters?)` → public columns only (`PUBLIC_COLUMNS`, never `private_details`).
  - `getMyItems(userId?, filters?)` → includes `private_details` for the reporter's own rows.
- **Status Management**:
  - `updateItemStatus(id, newStatus, remarksOrOptions?)` → normalizes aliases (`open`/`pending` → `REPORTED`, `in_custody`, `claimed`, `returned`/`closed` → `RETURNED`, `disposed`/`archived` → `DISPOSED`), supports `strictTransition: true`, and records best-effort `audit_logs`.
- **Storage Helpers**:
  - `validateImageFile(file, options?)` → `{ valid, error }`
  - `uploadItemImage(file, options?)` → requires authenticated `userId` or active auth session; uploads to `<userId>/<folder>/<timestamp>-<uuid>.<ext>` and returns `{ data: { path, bucket, publicUrl, url }, error }`.
  - `deleteItemImage(pathOrUrl, options?)`, `replaceItemImage(newFile, previousPathOrUrl, options?)`, `extractStoragePath(pathOrUrl, bucket?)`.
- **Error Codes**:
  - Client/validation failures: `{ data: null, error: { message } }` (no `code`).
  - Supabase/PostgREST errors: `{ data: null, error: { message, code, details } }` (`42501` RLS, `PGRST116` not found, `23505` unique violation).

### C. `src/services/matchingService.js`
- **Constants**: `MATCH_STATUSES` (`SUGGESTED`, `CONFIRMED`, `DISMISSED`), `MATCH_CANDIDATE_COLUMNS` (`'id, type, category, title, description, color, brand, date_reported, location, status, image_url, created_at'`).
- **Functions**:
  - `findMatchesForItem(itemOrId, options?)` → queries only `MATCH_CANDIDATE_COLUMNS` for opposite-type items in `['REPORTED', 'IN_CUSTODY']` (excludes `CLAIMED` unless `includeClaimed: true`). Vetoed pairs are excluded: `includeVetoed` defaults to `includeAllCandidates`, i.e. off for `findMatchesForItem`/`generateMatchesForItem` and on for `getAllScoredCandidates`.
  - `generateMatchesForItem(itemOrId, options?)` → `findMatchesForItem(..., { persist: true })`.
  - `getAllScoredCandidates(itemOrId, options?)` → `minScore: 0`.
  - `saveSuggestedMatches(targetItem, matches, options?)` → upserts into `matches` with fallbacks (`42703`/`PGRST204` missing `breakdown` / `confidence_score`, `42P10` plain insert) and graceful non-fatal warnings on `42P01`, `PGRST205`, or `42501`.
  - `getSavedMatchesForItem(itemId, options?)` (with `PGRST200` join fallback), `updateMatchStatus(matchId, status)`, `scoreItemPair(itemA, itemB, options?)`.

---

## 2. Supabase `item-images` Bucket Setup

1. Create Storage bucket `item-images` with **Public bucket** enabled (for `getPublicUrl`), max file size `5 MB`, allowed MIME types `image/jpeg, image/png, image/webp, image/gif`.
2. Path convention written by `uploadItemImage`:
   `<userId>/<folder>/<timestamp>-<uuid>.<ext>` (e.g., `<auth-uid>/lost/1732810000-uuid.png`).
3. Apply the Storage RLS policies from Section 3 below (`(storage.foldername(name))[1] = auth.uid()::text`).

---

## 3. Requests to Other Members

### Requests to Member 1 (Database, Auth & Shared Config)

1. **Apply `matches` table & RLS SQL** (copy-paste into `supabase/schema.sql` / SQL Editor):

```sql
-- Matches Table
CREATE TABLE IF NOT EXISTS matches (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    lost_item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    found_item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    score NUMERIC(5,2) NOT NULL CHECK (score >= 0 AND score <= 100),
    breakdown JSONB,
    status TEXT NOT NULL CHECK (status IN ('SUGGESTED', 'CONFIRMED', 'DISMISSED')) DEFAULT 'SUGGESTED',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    CONSTRAINT matches_lost_found_unique UNIQUE (lost_item_id, found_item_id),
    CONSTRAINT matches_distinct_items CHECK (lost_item_id <> found_item_id)
);

CREATE INDEX IF NOT EXISTS idx_matches_lost_item ON matches(lost_item_id);
CREATE INDEX IF NOT EXISTS idx_matches_found_item ON matches(found_item_id);

-- Matches RLS
ALTER TABLE matches ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Reporters and staff can view matches"
ON matches FOR SELECT
USING (
    EXISTS (
        SELECT 1 FROM items
        WHERE items.id IN (matches.lost_item_id, matches.found_item_id)
          AND items.reporter_id = auth.uid()
    )
    OR EXISTS (
        SELECT 1 FROM profiles
        WHERE profiles.id = auth.uid() AND profiles.role IN ('ADMIN', 'CUSTODIAN')
    )
);

CREATE POLICY "Reporters and staff can insert matches"
ON matches FOR INSERT
WITH CHECK (
    EXISTS (
        SELECT 1 FROM items
        WHERE items.id IN (matches.lost_item_id, matches.found_item_id)
          AND items.reporter_id = auth.uid()
    )
    OR EXISTS (
        SELECT 1 FROM profiles
        WHERE profiles.id = auth.uid() AND profiles.role IN ('ADMIN', 'CUSTODIAN')
    )
);

CREATE POLICY "Reporters and staff can update matches"
ON matches FOR UPDATE
USING (
    EXISTS (
        SELECT 1 FROM items
        WHERE items.id IN (matches.lost_item_id, matches.found_item_id)
          AND items.reporter_id = auth.uid()
    )
    OR EXISTS (
        SELECT 1 FROM profiles
        WHERE profiles.id = auth.uid() AND profiles.role IN ('ADMIN', 'CUSTODIAN')
    )
);

-- Storage RLS for `item-images` bucket
-- Matches uploadItemImage path convention: <userId>/<folder>/<timestamp>-<uuid>.<ext>
INSERT INTO storage.buckets (id, name, public)
VALUES ('item-images', 'item-images', true)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Public read for item-images"
ON storage.objects FOR SELECT
USING (bucket_id = 'item-images');

CREATE POLICY "Authenticated users upload to own folder in item-images"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
    bucket_id = 'item-images'
    AND (storage.foldername(name))[1] = auth.uid()::text
);

CREATE POLICY "Owners and staff update item-images"
ON storage.objects FOR UPDATE
TO authenticated
USING (
    bucket_id = 'item-images'
    AND (
        (storage.foldername(name))[1] = auth.uid()::text
        OR EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role IN ('ADMIN', 'CUSTODIAN'))
    )
);

CREATE POLICY "Owners and staff delete item-images"
ON storage.objects FOR DELETE
TO authenticated
USING (
    bucket_id = 'item-images'
    AND (
        (storage.foldername(name))[1] = auth.uid()::text
        OR EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role IN ('ADMIN', 'CUSTODIAN'))
    )
);
```

2. **Isolate `items.private_details` at the database level** — **OPEN, waiting on your table-vs-view decision; no code change on my side until you pick**:
   Currently `items` has `"Items are viewable by everyone" ON items FOR SELECT USING (true)`. Even though Member 2 now excludes `private_details` from `PUBLIC_COLUMNS` and `MATCH_CANDIDATE_COLUMNS`, an unauthenticated/member client calling Supabase directly can still `select('private_details')`. Move `private_details` to a separate `item_private_details` table (or expose public fields via a `public_items` view / `SECURITY DEFINER` RPC) with RLS restricted to `reporter_id = auth.uid()` and `ADMIN`/`CUSTODIAN`.
3. **Allow reporter `UPDATE`/`DELETE` on own `REPORTED` items** (optional if edit/delete UI is enabled): add `OR (auth.uid() = reporter_id AND status = 'REPORTED')` to `items` update policy.
4. **Fix `AuthContext.jsx` `role` Promise bug**: `src/contexts/AuthContext.jsx` sets `role: getRole()` where `getRole` is `async`, so `role` is a `Promise` instead of a string. Store `role` in `useState('MEMBER')` and resolve it in `useEffect`.
5. **Fix `src/utils/index.js` `useDebounce`**: `useDebounce` uses `React.useState` / `React.useEffect` without `import React from 'react'`.
6. **Shared UI components (`src/components/common/`)**:
   - `Button.jsx`: accept `type = 'button'` prop instead of hardcoding `type="button"`.
   - `Input.jsx`: separate wrapper `className` from `<input>` `className`.
   - `StatusBadge.jsx`: map uppercase `REPORTED` and `IN_CUSTODY` in `statusMap`.

### Requests to Member 3 (Claims, Verification & Inventory)

1. **Wire `/claim/:itemId` page in `src/App.jsx`**: Currently `/claim/:itemId` renders `<Placeholder title="Submit Claim" />`.
2. **Claim route contract**:
   - `:itemId` is always the **FOUND** item's UUID (passed by `SuggestedMatchesList` and `ItemDetailPage`).
   - Query params optionally passed from `SuggestedMatchesList`: `?lostItemId=<lostItemUuid>&score=<0-100>`.
   - Please read `lostItemId` and `score` via `useSearchParams()` to pre-fill or link the claimant's lost report, and call `updateMatchStatus(matchId, 'CONFIRMED')` (from `src/services/matchingService.js`) when a claim linked to a suggested match is approved or submitted.

### Requests to the App.jsx owner

1. **Wire the five pages** (nothing imports them, which is why `npm run build` never compiles them):

```jsx
import BrowseItemsPanel from './components/items/BrowseItemsPanel'
import ReportItemForm from './components/items/ReportItemForm'
import ItemDetailPage from './pages/items/ItemDetailPage'
import ItemMatchesPage from './pages/items/ItemMatchesPage'

<Route path="/browse" element={<BrowseItemsPanel />} />
<Route path="/item/:id" element={<ItemDetailPage />} />
<Route path="/report/lost" element={<ReportItemForm mode="LOST" />} />
<Route path="/report/found" element={<ReportItemForm mode="FOUND" />} />
<Route path="/matches/:itemId" element={<ItemMatchesPage />} />
```

2. **`/matches/:itemId` is a hard requirement.** App.jsx currently defines `/matches` with no param, but `ItemDetailPage` navigates to `/matches/${item.id}`, so "View Matches" hits the 404 placeholder. It must be `/matches/:itemId` rendering `ItemMatchesPage`.

3. **Browse spelling is settled:** I changed my four `/items` navigations to `/browse` (the route App.jsx already has). No action needed there.

4. **`/report-lost` vs `/report/lost`:** in this checkout the nav links and routes both use `-`, so there is nothing to reconcile yet — but if you wire `/report/lost` as above, update the two nav links (App.jsx:29-30) in the same commit or they will 404.

---

## 4. Manual Smoke-Test Checklist

- [ ] Sign in as a Member account (`AuthContext` provides `user.id`).
- [ ] Open `/report/lost`, attach a `> 5 MB` file or `.pdf` → verify inline error + `sonner` toast blocks upload.
- [ ] Attach a valid `.png`/`.jpg` photo and submit → verify storage object path `<uid>/lost/...`, `items` row `status = 'REPORTED'`, and `SuggestedMatchesList` displays ranked Found candidates.
- [ ] Open `/items` (`BrowseItemsPanel`), search & filter → verify debounced search, `StatusBadge` styling, and pagination work cleanly.
- [ ] Open `/item/<id>` as non-reporter vs reporter → verify `View Matches` button and `private_details` only appear when authorized.
- [ ] Open `/matches/<itemId>` as non-reporter Member → verify **Access Denied** renders; open as reporter/Admin → verify ranked matches render and **Claim** routes to `/claim/<foundItemId>?lostItemId=<lostId>&score=<n>`.

---

## 5. Matching quality risks (from the 18-pair fixture)

`src/utils/__tests__/matchingFixtures.test.js` holds 18 realistic campus pairs with
the outcome a desk worker would want, the score the code actually returns, and the
reasoning for both. **All 18 now agree.** Run it with:

```
npx vitest run src/utils/__tests__/matchingFixtures.test.js
```

Twelve pairs are ordinary agreements (`AGREED_PAIRS`). The six below were false
positives and are now in `VETOED_PAIRS`, which additionally asserts each
`vetoReason`:

| Pair | Score (unchanged) | Veto that now blocks it |
| --- | --- | --- |
| P02 different speakers, same category/day/place | 40.56 | colour mismatch; brand mismatch |
| P07 keyrings, blue vs red lanyard | 50.55 | colour mismatch |
| P09 Hydro Flask, red vs black | 72.85 | colour mismatch |
| P10 AirPods Pro vs Galaxy Buds | 65.97 | brand mismatch |
| P11 iPhone vs Casio calculator | 57.25 | brand mismatch |
| P14 brown vs black wallet | 54.25 | colour mismatch |

**The rules (all three, in `calculateMatchScore`).** `isMatch` is now
`vetoReason === null && totalScore >= threshold`:

1. both items report a *comparable* colour (present, and not a placeholder such as
   `N/A` / `unknown` / `unbranded`) and `scoreColour === 0` → **colour mismatch**
2. both items report a comparable brand and `scoreBrand === 0` → **brand mismatch**
3. `titleDescription.score < TITLE_SIMILARITY_FLOOR` (`0.2`) → **title/description
   similarity below 0.2**

`totalScore` and `confidence` are **not** zeroed. That is deliberate: a vetoed pair
is still fully scored so `getAllScoredCandidates` shows how close it came. The
result gains `vetoReason: string | null` (multiple reasons joined with `"; "`) and
`reason` reads `Not a match: colour mismatch (score 72.85%, threshold 40%)`.

Why not simply raise the threshold: it would also reject P15 (40.47) and P12 (51),
both correct matches, while still letting P09 (72.85) and P11 (57.25) through.

**Where vetoed pairs are dropped.** `findMatchingCandidates` skips entries with a
`vetoReason` unless `includeVetoed: true`. `findMatchesForItem` (and therefore
`generateMatchesForItem`) sets `includeVetoed = includeAllCandidates`, so it is
**off by default** and on only for `getAllScoredCandidates`, the diagnostics path.
Persistence writes only `isMatch === true` rows, so a vetoed pair cannot reach the
`matches` table.

**Deliberately not vetoed** (each has a test in `matchingAlgorithm.test.js`): one
side's colour missing · one side's brand missing · a placeholder (`unbranded`) on
one side · `"Apple"` vs `"iPhone"` (alias → score 1) · `"navy"` vs `"blue"` (0.85,
same family, not a conflict) · a typo inside the colour word of the title
(`"Blue"` vs `"Bue"`, title score 0.75, match survives).

**Note on P11.** Its title similarity is 0.2071, which is *above* the 0.2 floor, so
the title rule does not fire for it — P11 is caught by the brand rule (Apple vs
Casio). The floor is a backstop for pairs with no identifying words at all, not a
substitute for rules 1-2. An earlier draft of this document claimed the floor
caught P11; that was wrong.

**Two pre-existing tests were adjusted** because the veto changes their fixtures:
the threshold-clamping test now pairs `"Bottle"` with `"Bottles"` (its old
`"Flask"` partner tripped the title floor, and that test is about clamping, not
titles), and the ranking test passes `includeVetoed: true` (it asserts ordering of a
vetoed candidate).

---

## 6. Live Supabase smoke-test plan

Manual, in order. Each step names the expected result and what it depends on.
This supersedes the older checklist in §4.

Markers: **[M1]** = needs Member 1's tables/policies · **[APP]** = needs App.jsx
wired · **[M3]** = needs Member 3's claim route.

1. **[APP]** Sign in as a Member, open `/report/lost`. Expected: form renders with
   no console errors; submitting without a title shows the inline field error and
   no network request.
2. **[APP][M1]** On `/report/lost`, attach a 6 MB `.png` → expected: toast +
   inline "exceeds maximum allowed size of 5 MB", file never leaves the browser.
   Attach a `.pdf` → expected: "Unsupported image format".
3. **[APP][M1]** Attach a valid ~1 MB `.jpg`, submit. Expected: success toast, and
   in Storage → `item-images` an object at `<auth-uid>/lost/<epoch>-<uuid>.jpg`.
   If the object path is right but the upload failed with `42501`, the bucket
   policy is keyed off the wrong folder segment (see §3, request 1).
4. **[M1]** Confirm the new row: `type=LOST`, `status=REPORTED`,
   `date_reported` = the date picked (not "now"), `image_url` = a public URL that
   loads in a private window.
5. **[APP][M1]** Report a matching FOUND item on `/report/found` (same category,
   colour, brand, day, nearby location, `private_details` filled in). Expected:
   success toast then "Found N potential match(es)"; the suggestion card shows a
   plausible score with per-attribute chips summing to it.
6. **[M1]** Check `matches`: one row with the LOST id in `lost_item_id`, the FOUND
   id in `found_item_id`, `score` matching the UI's rounded value, `breakdown` a
   JSONB object with the five attributes, `status=SUGGESTED`. Press "Refresh &
   Save Matches" on `/matches/<id>` twice → expected: still one row (upsert), not
   two. Two rows means the UNIQUE constraint is missing.
7. **[APP][M1]** Open `/browse`, type "hydro" and wait ~400 ms. Expected: one
   request, grid filters to bottles; no refetch per keystroke. Set type=FOUND,
   category=Bottles, a colour, and a date range → expected: all facets AND
   together; "Reset Filters" restores everything and page 1.
8. **[M1]** As a **non-owner** Member, open `/item/<foundId>`. Expected: no
   "Private Verification Details" block. Then, with the **anon** key, bypass the
   app entirely:
   `GET /rest/v1/items?select=id,title,private_details&limit=3`
   Expected after the fix: `private_details` is null/absent or the column is not
   exposed. **Right now this returns the real secret** — that is the defect in §3,
   request 2, and step 8 is the regression test for it.
9. **[APP][M1]** `/item/<lostId>` as its reporter → "View Matches" is present;
   as a different Member → absent, and opening `/matches/<lostId>` directly shows
   "Access Denied" (not an empty list).
10. **[APP][M1]** From a suggestion, click Claim. Expected URL:
    `/claim/<foundItemId>?lostItemId=<lostItemId>&score=<int>`, no `matchId`.
    Claim is only offered while the FOUND item is `REPORTED` or `IN_CUSTODY` — on a
    `CLAIMED`/`RETURNED`/`DISPOSED` item only Inspect remains.
    Repeat starting from a **FOUND** item's matches page: the candidate is LOST,
    so the path must still be the found id and `lostItemId` must be the candidate
    — this is the regression fixed in `SuggestedMatchesList`.
11. **[M3]** On the claim page, the `lostItemId`/`score` params pre-fill the form;
    accepting the claim writes `matches.status='CONFIRMED'` for that pair and
    rejecting writes `'DISMISSED'`.
12. **[M1]** Image rollback: as a signed-in user, submit an item whose insert must
    fail (temporarily revoke INSERT on `items`, or send a duplicate `tag_number`).
    Expected: error toast, no `items` row, and **no orphan object** in
    `item-images/<uid>/lost/`.
13. **[M1]** Matches fallbacks, all three:
    a. rename/withhold the `matches` table → `/matches/<id>` still lists
    suggestions with a warning, no crash and no error toast (graceful `42P01`);
    b. drop `breakdown`, retry → still persists (retry without the column);
    c. drop the UNIQUE constraint → writes succeed via plain insert (duplicates
    expected, per §3).
14. **Veto sanity, no DB needed.** Report the six pattern pairs from §5 (different
    colour, different brand, unrelated same-category item). Expected: none of them
    appear as suggestions. If one does, the relevant veto is not firing — check the
    caller is not passing `includeVetoed: true`.

Not covered by any of the above: rendering was never exercised in a real browser.
The jsdom/RTL component test does run (see §7), but no page was opened against
Supabase, so treat every UI expectation here as "what the code should do", not
"what I observed".

## 7. Contract migration checklist

Everything contract-shaped now lives in **`src/utils/dbContract.js`**
(`CONTRACT_VERSION = 'legacy-schema-sql'`). No other file in my scope hard-codes
a table name, column name or enum value; they import from there (or through the
re-exports in `itemService.js` / `matchingService.js`).

**Status: the finalized contract is NOT in this repo yet.** Step 0 found no
`created_by`, no `claim_status`, no RPCs, no `matches` DDL and no storage policies
(remote has only `origin/main`, one commit). Every value below is therefore the
**legacy `schema.sql`** value. Do not change any of them until Member 1's contract
is pasted in.

When the contract arrives, these are the only edits:

| # | Where | Now (legacy) | Change to |
|---|---|---|---|
| 1 | `CONTRACT_VERSION` | `'legacy-schema-sql'` | the new revision label, e.g. `'sprint03-final'` |
| 2 | `ITEM_COLUMNS.OWNER` (and `ITEM_OWNER_COLUMN`, `ITEM_OWNER_EMBED` derive from it) | `'reporter_id'` | `'created_by'` |
| 3 | `CLAIM_COLUMNS.STATUS` | `'status'` | `'claim_status'` |
| 4 | `ITEM_TYPES` | `LOST:'LOST'`, `FOUND:'FOUND'` | lowercase `'lost'`, `'found'` |
| 5 | `ITEM_STATUSES` | `'REPORTED'…'DISPOSED'` | lowercase `'reported'…'disposed'` |
| 6 | `CLAIM_STATUSES` | `PENDING/APPROVED/REJECTED` | lowercase, **plus `CANCELLED`** (legacy schema has no cancelled state) |
| 7 | `MATCH_STATUSES` | `'SUGGESTED'…` | lowercase, per Member 1 (table is still unconfirmed) |
| 8 | `ROLES` | `'MEMBER','CUSTODIAN','ADMIN'` | lowercase **if** Member 1 confirms roles are lowercased when comparing a string role on the client |
| 9 | `TABLES.MATCHES` + `MATCH_COLUMNS` | `'matches'`, `score`/`breakdown` | the real DDL: table name, `score` vs `confidence_score`, whether `breakdown` exists |
| 10 | `STORAGE_BUCKETS.ITEM_IMAGES` | `'item-images'` | confirmed bucket name / visibility |
| 11 | RPC names | none — no RPC constants exist yet | add `RPCS = { AUDIT_LOG, APPROVE_CLAIM, REJECT_CLAIM, CREATE_HANDOVER, VERIFY_HANDOVER }` once names are published |

Follow-up edits that the value change does **not** cover (they need the shape, not
just the names):

- `matchingService.js` — delete the three `TODO(dbContract)` fallbacks
  (`breakdown` retry, `confidence_score` retry, plain-insert-on-`42P10`) once the
  real `matches` DDL and unique key are known; also delete the `PGRST200`
  relationship fallback in `getSavedMatchesForItem`.
- `itemService.js` — replace the best-effort direct `audit_logs` insert (marked
  `TODO(dbContract)`) with Member 1's audit RPC. **Do not** just switch the table
  name: `audit_logs` has SELECT-only RLS in `schema.sql`.
- `itemService.js` — `STATUS_ALIASES` (open/pending/closed/archived…) is an
  input-only convenience map; keep it, but its targets follow `ITEM_STATUSES`
  automatically.
- `normalizeEnum()` in `dbContract.js` already accepts mixed case, spaces, hyphens
  and underscores, so lowercase inputs keep working after the switch.
- Tests assert through the constants (`ITEM_TYPES.LOST`, `[ITEM_COLUMNS.STATUS]`,
  `MATCH_COLUMNS.*`), so they migrate with the values. Any test that still spells a
  literal is a bug in the test.

---

## 8. Switching to Supabase

The app currently runs in **demo mode** on sample data. This is the checklist for
pointing it at a real project.

### 8.1 Env vars (`.env.local`, untracked)

```
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon public key>
VITE_DEMO_MODE=false
```

**The trap:** `src/demo/demoMode.js` turns demo mode on when *either* Supabase var is
missing. A typo, a stale shell, or an env file in the wrong directory therefore leaves
the app happily showing sample data while you believe you're testing the database.
Set `VITE_DEMO_MODE=false` explicitly — then a missing/blank key fails loudly instead
of silently serving demo items. Demo mode is also forced off under Vitest
(`MODE === 'test'`), which is why the 74 mocked Supabase tests are unaffected either way.

`src/lib/supabase.jsx` falls back to `http://localhost:54321` / `demo-anon-key` when the
vars are absent so that `createClient()` doesn't throw at import time. Those placeholders
are inert in demo mode and are **not** a working configuration — with
`VITE_DEMO_MODE=false` and no real keys, requests will fail against nothing.

Once the vars are real, `src/main.jsx` mounts `<AuthProvider>` instead of rendering the
app bare, so the normal Supabase session (and `AuthContext`) is used again.

### 8.2 What must exist before flipping the switch

1. **Tables**: `profiles`, `items`, `claims`, `handovers`, `audit_logs` (all in
   `supabase/schema.sql`), plus **`matches`** — no DDL for it exists in this repo;
   the SQL is in §3, request 1. Without it, suggestions still display but never persist
   (`42P01` is handled as a non-fatal warning).
2. **`item-images` bucket**: public, 5 MB limit, `image/jpeg|png|webp|gif`, plus the
   four `storage.objects` policies in §3 — they key off
   `(storage.foldername(name))[1] = auth.uid()::text`, matching
   `uploadItemImage`'s `<uid>/<folder>/<timestamp>-<uuid>.<ext>` paths.
3. **Policies**: public `SELECT` on `items`; `INSERT` with
   `auth.uid() = reporter_id`; staff `UPDATE`; the `claims`/`audit_logs` policies in
   `schema.sql`. The `items.private_details` leak (§3, request 2) is still open — that
   is Member 1's table-vs-view decision, not covered by the client column lists.
4. **Accounts**: at least one member with a `profiles` row (`id` = auth uid), and a
   Custodian/Admin if you want to see status transitions or another user's matches page.
5. **Seed** (optional): a lost item and a found item in the same category with the same
   colour and brand a day apart, so `/matches/:itemId` has something to rank.

### 8.3 Contract edits in `src/utils/dbContract.js`

Only if the final schema differs — every call site reads these constants, so nothing
else changes. Line numbers are for the current file.

| Line | Now | Change to | Trigger |
| --- | --- | --- | --- |
| 16 | `CONTRACT_VERSION = 'legacy-schema-sql'` | the new revision label | always |
| 52 | `ITEM_COLUMNS.OWNER: 'reporter_id'` | `'created_by'` | owner column renamed |
| 130-133 | `ITEM_TYPES` → `'LOST'`, `'FOUND'` | `'lost'`, `'found'` | lowercase enums |
| 135-141 | `ITEM_STATUSES` → `'REPORTED'` … `'DISPOSED'` | lowercase values | lowercase enums |
| 147-151 | `CLAIM_STATUSES` | lowercase values, plus `CANCELLED` if the server has it | lowercase enums |
| 159-163 | `ROLES` | lowercase **only if** a string role is compared client-side | lowercase roles |
| 77 | `CLAIM_COLUMNS.STATUS: 'status'` | `'claim_status'` | claim status column renamed |

Lines **64-70** (`ITEM_OWNER_COLUMN`, `ITEM_OWNER_EMBED`) and the `PUBLIC_COLUMNS` /
`MATCH_CANDIDATE_COLUMNS` strings are derived or imported — they follow the edit above
and must not be hand-edited.

**Lowercasing is not a value-only edit.** The constant *keys* are what the app
references (`ITEM_TYPES.FOUND`, `ITEM_STATUSES.IN_CUSTODY`, `ROLES.MEMBER`), so keep the
keys and change only the values and every call site keeps working —
`normalizeEnum()` already accepts mixed case, so padding, spacing and casing differences
still line up. Changing the keys breaks `src/demo/*`, `BrowseItemsPanel`, `ReportItemForm`,
`SuggestedMatchesList` and their tests.

**Leave the demo seed alone.** `src/demo/demoData.js` and `demoStore.js` are pinned to
today's `schema.sql` values (`reporter_id`, uppercase enums) on purpose and are only
reachable when Supabase is *off*. Do not lowercase them to match a new contract.

