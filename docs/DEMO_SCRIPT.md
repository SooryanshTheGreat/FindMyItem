# 3-Minute Demo Script

**This script describes the optional, opt-in demo mode (`VITE_DEMO_MODE=true`).** By default, FindMyItem runs against a real Supabase project and Express backend; demo mode is **off** unless explicitly enabled. When `VITE_DEMO_MODE=true`, everything is served from an in-memory store seeded with 12 campus items
(6 LOST, 6 FOUND) and the matching runs through the **real**
`src/utils/matchingAlgorithm.js` — the same weights and vetoes the live app uses.
A page reload resets the store to the seed, so the demo can be re-run instantly.

Demo mode turns on automatically when `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`
are absent (there is no `.env` in this repo, so it is already on). The signed-in user
is a fake member, **Demo Student**, without any auth screen. The amber `DEMO MODE`
badge in the navbar is the "this is not production" flag — point at it first.

Run it: `npm run dev`, then open `/browse`.

---

## 0:00 — `/browse`: the inventory

*Do:* open `/browse`. Point at the badge, then the grid.

**Say:** "Twelve real-looking campus reports — six lost, six found — and the amber
badge tells you it's sample data, not the production database."

Note the cards: type, category, status, `brand · colour · location`, and a relative
date. Two seeded typos/abbreviations are deliberate (`Main Lib ground flr`) to show
search still works on messy input.

## 0:20 — Search and filter

*Do:* type `sony` in the search box. Then set **Type → Lost**.

**Say:** "Search hits title, description, brand and location. `sony` narrows twelve
items to two — the lost headphones and the one a custodian found — and the type
filter composes on top, so we're down to the one report the owner filed."

*(Expected: 2 items after `sony`, 1 after adding Lost.)*

## 0:45 — `/report-found`: validation, then a real report

*Do:* open `/report-found` and press **Submit Report & Find Matches** with the form
unchanged.

**Say:** "Server-side-shaped validation, in the form: it refuses an empty title
before any request goes out."

*Do:* fill in — Title `Black Sony headphones`, Category **Electronics**, Colour
`black`, Brand `Sony`, Location `Main Library`; date is already today. Submit.

**Say:** "Reporting a found item is the whole product: this is the moment we either
reunite someone with their stuff or make them file a second report."

## 1:15 — The suggestion

*Do:* point at the match card that appears under the form.

**Say:** "**77% confidence** against the lost Sony headphones, with the breakdown on
screen — colour 20/20, brand 15/15, location 12.75/15, date 11.04/15, title 18.23/35.
That's not a black box; a desk worker can see *why* it's suggesting this pair."

## 1:40 — `/matches/demo-lost-001`: the owner's view

*Do:* open `/matches/demo-lost-001`.

**Say:** "Same pair from the owner's side, and it scores higher — **87%** — because
the saved found report says `Main Library 2nd Floor` and the lost one says the same
thing. Colour, brand and location are all perfect matches; Inspect and Claim are
right there."

## 2:05 — The veto: Nike vs Adidas

*Do:* open `/matches/demo-lost-005` (Grey Nike Running Shoes).

**Say:** "'No suggested matches yet' — and that's the important result. The found
report is grey running shoes, size 9, same gym, same week: every weak signal says
match. The **brand** differs, so it's vetoed. A false positive here wastes a
custodian's time and gets someone's hopes up."

## 2:25 — Access Denied

*Do:* open `/matches/demo-lost-004`.

**Say:** "Someone else's report. Same URL pattern, and the app refuses — matching
data is reporter-and-staff only, not a public index of who lost what."

## 2:45 — Close

**Say:** "Twelve items, one algorithm shared by the demo and the live app, three
vetoes that stop plausible-but-wrong pairs, and ownership enforced on the matches
page. That's the items and matching system — ready for Member 1's schema and
Member 3's claim flow."

---

## If someone asks

| Question | Answer |
| --- | --- |
| Is the matching faked? | No. It's `matchingAlgorithm.js`, the same module the Supabase path uses; only the storage is in memory. |
| Where's the database? | Not in this demo — `src/demo/demoStore.js` implements the same service functions in memory. Flip env vars to use Supabase; see "Switching to Supabase" in `HANDOFF_MEMBER2.md`. |
| Why did the JBL speaker show Access Denied instead of matches? | That report belongs to the other seeded user. The demo member owns lost items 001, 002, 003, 005 and 006 — the JBL near-miss pair is checked by `src/demo/__tests__/demoStore.test.js` instead. |
| Does a reload wipe it? | Yes. Re-seed by refreshing; nothing persists by design. |

## Known cosmetics (don't narrate these)

- Status chips print the raw enum on browse cards and item pages (`in_custody`,
  `reported`) instead of title case. It's in the shared `StatusBadge`, outside this
  member's files.
- React Router v7 future-flag warnings appear in the console on every route. Harmless.
- "Claim This Item" leads to a placeholder page — claims are Member 3's route.
