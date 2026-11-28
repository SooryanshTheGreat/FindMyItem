# Ready-to-send messages — Member 2 boundary items

Copy each block as-is. Nothing here requires the recipient to read the rest of this
repo first.

---

## To: Member 1 (Database / Auth / Shared config)

Subject: `matches` table + RLS, `private_details` isolation, image bucket policy

Hi — Member 2 here. The items + matching code is written (services, algorithm,
UI). It degrades gracefully when the `matches` table is missing, but suggestions
are only *persisted* once these land. Four things, in priority order:

**1. Apply the `matches` DDL.** Please add to `supabase/schema.sql`:

```sql
CREATE TABLE IF NOT EXISTS public.matches (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    lost_item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
    found_item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
    score NUMERIC(5,2) NOT NULL CHECK (score >= 0 AND score <= 100),
    breakdown JSONB,
    status TEXT NOT NULL CHECK (status IN ('SUGGESTED','CONFIRMED','DISMISSED'))
        DEFAULT 'SUGGESTED',
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL,
    CONSTRAINT matches_lost_found_unique UNIQUE (lost_item_id, found_item_id),
    CONSTRAINT matches_distinct_items CHECK (lost_item_id <> found_item_id)
);

CREATE INDEX IF NOT EXISTS idx_matches_lost_item  ON public.matches(lost_item_id);
CREATE INDEX IF NOT EXISTS idx_matches_found_item ON public.matches(found_item_id);
```

Why each column: `score` is 0–100 to 2dp (the service writes the rounded
`totalScore`); `breakdown` is the per-attribute JSONB that the suggestions UI
renders as chips; `status` is exactly the three values `updateMatchStatus()`
accepts. **The UNIQUE(lost_item_id, found_item_id) is load-bearing** — the service
writes with `.upsert(rows, { onConflict: 'lost_item_id,found_item_id' })`, so
without it every "Refresh & Save Matches" appends duplicates (the service falls
back to a plain insert on error `42P10`, so you will see duplicates rather than a
hard failure).

**2. `matches` RLS.** Reporter-of-either-side plus staff may SELECT/INSERT/UPDATE:

```sql
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;

CREATE POLICY "matches_select_reporter_or_staff" ON public.matches FOR SELECT
USING (
  EXISTS (SELECT 1 FROM public.items i
          WHERE i.id IN (matches.lost_item_id, matches.found_item_id)
            AND i.reporter_id = auth.uid())
  OR EXISTS (SELECT 1 FROM public.profiles p
             WHERE p.id = auth.uid() AND p.role IN ('ADMIN','CUSTODIAN'))
);
-- same USING expression for INSERT (WITH CHECK) and UPDATE
```

Note `.upsert()` needs both INSERT and UPDATE permission on the table.

**3. `item-images` bucket policy must match the path the code writes.** The code
uploads to `<userId>/<folder>/<timestamp>-<uuid>.<ext>` — **user id is the first
segment**, folder is `lost` or `found`. So the policy must key off
`(storage.foldername(name))[1]`:

```sql
INSERT INTO storage.buckets (id, name, public) VALUES ('item-images','item-images',true)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "item_images_public_read" ON storage.objects FOR SELECT
USING (bucket_id = 'item-images');

CREATE POLICY "item_images_owner_insert" ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'item-images'
            AND (storage.foldername(name))[1] = auth.uid()::text);

CREATE POLICY "item_images_owner_delete" ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'item-images'
       AND (storage.foldername(name))[1] = auth.uid()::text);
```

If the policy instead uses `[2]` (or a `<folder>/<userId>/...` convention) every
upload fails with RLS `42501` even though the app is correct.

**4. `private_details` is currently NOT private — this one is a real defect, not a
preference.** `items` has `SELECT USING (true)`, so any anon client can run:

```
GET /rest/v1/items?select=id,title,private_details
```

and read every verification secret. My service excluding the column from
`PUBLIC_COLUMNS` / `MATCH_CANDIDATE_COLUMNS` is **not security**: it only stops
*my* code paths from asking. Row-level security is the only place that can fix
this. Please either (a) move the column to `item_private_details(item_id PK,
reporter_id, private_details)` with RLS limited to `reporter_id = auth.uid()` or
staff, or (b) expose public fields through a `public_items` view and revoke
column access on `items`. My UI already fetches private details through a
separate `getItemPrivateDetails()` call, so either shape drops in without changes
on my side — I only need to know which column/table to point at.

**5. `AuthContext` `role` is a Promise.** `src/contexts/AuthContext.jsx:96` sets
`role: getRole()` where `getRole` is `async`, so every consumer receives a
Promise (and a fresh one on every provider render, which re-triggers dependent
effects and re-queries `profiles`). My pages defensively resolve it, but please
move it to state:

```jsx
const [role, setRole] = useState('MEMBER')
useEffect(() => { let live = true
  getRole().then(r => { if (live) setRole(r) })
  return () => { live = false }
}, [user?.id])
// value: { user, loading, signIn, signUp, signOut, role }
```

Once that lands, the `resolveUserRole()` shims in my two pages can be deleted.

Thanks — ping me when the table exists and I will run the persistence smoke test
end to end.

---

## To: Member 3 (Claims / Verification / Inventory)

Subject: Claim route contract from the matches UI

Hi — Member 2 here, the contract your claim page needs to satisfy so suggestions
link into it correctly.

**URL shape** (what `SuggestedMatchesList` navigates to, and what
`ItemDetailPage`'s "Claim This Item" uses):

```
/claim/:foundItemId?lostItemId=<lostItemUuid>&score=<0-100 integer>
```

- `:foundItemId` is **always the FOUND item's UUID** — never the lost one. Both
  entry points resolve the pair and put the found side in the path.
- `lostItemId` is present only when the claimant's lost report is known (i.e. the
  match was reached from a lost report or from the matches page). It is omitted
  when the user found the item in the list and claims it cold.
- `score` is `Math.round(totalScore)` — an integer 0–100. Treat it as a hint for
  display/pre-fill only; re-validate server-side, do not trust it.
- There is deliberately **no `matchId` in the URL.** Read the params with
  `useSearchParams()` (`searchParams.get('lostItemId')`, `.get('score')`).
- Claim is only offered by the suggestions UI while the FOUND item is `REPORTED` or
  `IN_CUSTODY`. Please reject a claim for `CLAIMED` / `RETURNED` / `DISPOSED` server
  side too — the button being hidden is not enforcement.

**Match lookup.** Because the URL carries no match id, look the row up by the
pair, not by id:

```js
supabase.from('matches')
  .select('*')
  .eq('lost_item_id', lostItemId)
  .eq('found_item_id', foundItemId)
  .maybeSingle()      // not .single(): the row may not exist for a cold claim
```

(`matches` has `UNIQUE(lost_item_id, found_item_id)`, so `maybeSingle()` is safe
and returns `null` rather than throwing when the pair was never persisted.)

**Who calls `updateMatchStatus`, and when.** Only Member 3's claim flow should
call it — `src/services/matchingService.js` exports it but never invokes it
itself. The intended moments:

- claim **submitted/accepted** against a pair that has a `matches` row →
  `updateMatchStatus(matchId, 'CONFIRMED')`
- claim **rejected**, or staff decide it is a different item →
  `updateMatchStatus(matchId, 'DISMISSED')`

The service normalises status and rejects anything outside
`SUGGESTED | CONFIRMED | DISMISSED`. It returns `{ data, error }` and never
throws, so you can `await` it safely in an event handler. Do **not** call it on
page load.

One more: `/claim/:itemId` in `src/App.jsx` is still a `<Placeholder />`, so
today the URL lands on "under construction" — that route needs wiring on your
side (or App.jsx's owner).

---

## To: Owner of `src/components/common/`

Subject: one-line import path fix in four components (+ three more of the same class)

Hi — four common components import `cn` from one directory too high, so they only
work if the file is resolved from `src/components/`, not `src/components/common/`.
The fix is identical in each: change **line 2** from `'../utils'` to `'../../utils'`.

- `src/components/common/Button.jsx:2`
- `src/components/common/Card.jsx:2`
- `src/components/common/Input.jsx:2`
- `src/components/common/StatusBadge.jsx:2`

**Four more files need fixed in the same pass.** These are the same class of bug,
found by reading the render paths (they are not mine, so I have not touched them):

1. `src/components/common/Modal.jsx:2` — `'../utils'` → `'../../utils'`.
2. `src/components/common/Table.jsx` — calls `cn(...)` at line 13 but **never
   imports it**; add `import { cn } from '../../utils'` as line 2. Any table render
   throws `ReferenceError: cn is not defined` today.
3. `src/components/layout/Sidebar.jsx:3` — `'../utils'` → `'../../utils'`.
4. `src/components/common/Notification.jsx:2` — `import { useToast } from
   '@sonner/react'`; that package does not exist. `sonner` exports `toast` and
   `Toaster`, and there is no `useToast` hook. Either rewrite the helpers on top of
   `toast.success/error/warning/info` or delete the file — nothing imports it yet,
   which is why the build has not broken.

One API request while you are in `Button.jsx`: it hard-codes `type="button"` and
does not spread `...rest`, so it can never be a submit button. That made
`ReportItemForm`'s submit silently do nothing (I worked around it with a native
`<button type="submit">`). Accepting `type = 'button'` and spreading the rest onto
the element would let form components use it again.

---

## To: Owner of `src/utils/index.js`

Subject: `useDebounce` references React without importing it

`useDebounce` (line ~13) calls `React.useState` and `React.useEffect`, but the
module never imports React — the file starts at the `cn` export with no imports.
Under the current JSX/Vite setup this only works if a global `React` happens to
exist; in a plain Node/vitest import it throws `ReferenceError: React is not
defined`.

Fix: add `import React from 'react'` as line 1 (or `import { useEffect, useState }
from 'react'` and use those directly). Nothing else in the file needs changing —
`cn`, `formatDate` and `truncateText` are fine.

Small follow-up in the same file: `formatDate` returns `"0 minutes ago"` for any
*future* timestamp (the `diffMs < 60000` branch catches negatives). Match cards
can show a future `date_reported` if a date-only value is uploaded, so clamping
`diffMs` at 0 or returning "just now" would be safer.

---

## To: Owner of `src/App.jsx`

Subject: final route wiring for the items/matching pages (+ two path mismatches)

The five pages are ready but nothing imports them, which is why `npm run build`
never type-checks/compiles them. Please wire these — the last block replaces the
placeholders:

```jsx
import BrowseItemsPanel from './components/items/BrowseItemsPanel'
import ReportItemForm from './components/items/ReportItemForm'
import SuggestedMatchesList from './components/items/SuggestedMatchesList'
import ItemDetailPage from './pages/items/ItemDetailPage'
import ItemMatchesPage from './pages/items/ItemMatchesPage'

// inside <Routes>
<Route path="/browse" element={<BrowseItemsPanel />} />
<Route path="/item/:id" element={<ItemDetailPage />} />
<Route path="/report/lost" element={<ReportItemForm mode="LOST" />} />
<Route path="/report/found" element={<ReportItemForm mode="FOUND" />} />
<Route path="/matches/:itemId" element={<ItemMatchesPage />} />
// /claim/:itemId stays with Member 3
```

Two mismatches that make links 404 once these are live — please align on one
spelling each:

1. **Browse — already settled on my side.** I changed the four `/items`
   navigations in `ItemDetailPage.jsx` and `ItemMatchesPage.jsx` to `/browse`, the
   route `App.jsx` already has. No action needed unless you prefer `/items`.
2. **Matches — this one needs you.** `App.jsx` defines `/matches` (no param), but
   `ItemDetailPage` navigates to `` `/matches/${item.id}` `` — so "View Matches"
   hits the 404 placeholder. The route must be `/matches/:itemId` rendering
   `ItemMatchesPage`.

On `/report-lost` vs `/report/lost`: in **this checkout** both the nav links and
the routes use `-` (`/report-lost`, `/report-found`, App.jsx:29–30 and 51–52), so
I could not find a live `/report/lost` link to point at. If a sidebar config or
another branch uses the `/report/...` form, that is the pair to reconcile — my
components do not link to the report pages at all, so they are neutral. The two
mismatches above are the ones I can actually see failing.
