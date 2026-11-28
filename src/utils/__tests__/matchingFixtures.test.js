import { describe, it, expect } from 'vitest'
import {
  calculateMatchScore,
  findMatchingCandidates,
  DEFAULT_MATCH_THRESHOLD,
} from '../matchingAlgorithm.js'
import { ITEM_COLUMNS, ITEM_TYPES } from '../dbContract.js'

/**
 * Matching-quality fixture: realistic campus lost/found pairs.
 *
 * HOW THE SCORE IS BUILT (so the expectations below are auditable by hand):
 *   category must match exactly (normalized/singularized) or the score is 0.
 *   totalScore = 35*titleDescription + 20*colour + 15*brand + 15*date + 15*location
 *   isMatch    = totalScore >= 40 (DEFAULT_MATCH_THRESHOLD)
 *   date       = 1 - (daysApart / 45)^0.75, 0 beyond 45 days
 *   each sub-score is in [0,1]; missing/null attributes score 0.
 *
 * EXPECTATION RULE: `expected` is what a person running the lost-and-found desk
 * would want, written from the item descriptions only. `traced` is what the code
 * returns, worked out by hand from the formula above. All 18 pairs now agree: the
 * six that used to be false positives are blocked by the veto rules in
 * `matchingAlgorithm.js` (see HANDOFF_MEMBER2.md §5) and live in VETOED_PAIRS,
 * which additionally asserts each `vetoReason`.
 *
 * WHY THE VETO EXISTS:
 *   date + location alone is 30 points and colour is another 20, so two
 *   *unrelated* items in the same category, filed the same day from the same
 *   place, used to clear the 40 threshold even when their titles shared nothing
 *   (P11), and a contradicting colour or brand could never veto a match.
 *   Raising the threshold was not the fix — it would also reject P15 (40.47) and
 *   P12 (51), both correct matches. Instead `calculateMatchScore` now returns
 *   `vetoReason` and forces `isMatch: false`, leaving `totalScore` intact, when:
 *     (a) both items report a colour AND scoreColour === 0   (P02, P07, P09, P14)
 *     (b) both items report a brand AND scoreBrand === 0     (P02, P10, P11)
 *     (c) titleDescription.score < TITLE_SIMILARITY_FLOOR (0.2)
 *   Partial colour scores (navy/blue at 0.85) and an attribute missing on one
 *   side never veto; see the edge cases in matchingAlgorithm.test.js.
 */

const LOST = (attrs) => ({ [ITEM_COLUMNS.TYPE]: ITEM_TYPES.LOST, ...attrs })
const FOUND = (attrs) => ({ [ITEM_COLUMNS.TYPE]: ITEM_TYPES.FOUND, ...attrs })

/**
 * Pairs where my expectation and the code agree.
 * `traced` is the exact totalScore my hand-trace produces.
 */
const AGREED_PAIRS = [
  {
    id: 'P01',
    label: 'obvious match: same Sony headphones, same day, same library floor',
    lost: LOST({
      category: 'Electronics',
      title: 'Black Sony WH-1000XM5 Headphones',
      description: 'Noise cancelling over-ear headphones with black hard case',
      color: 'Black',
      brand: 'Sony',
      date_lost_or_found: '2026-11-10',
      location: 'Main Library 2nd Floor',
    }),
    found: FOUND({
      category: 'Electronics',
      title: 'Sony WH-1000XM5 headphones',
      description: 'Found black over-ear noise cancelling headphones in a case',
      color: 'black',
      brand: 'Sony',
      date_lost_or_found: '2026-11-10',
      location: 'Main Library 2nd floor',
    }),
    expected: 'MATCH',
    traced: 100,
    reasoning:
      'Every attribute agrees and the locations differ only in case. This is the canary: if it ever stops scoring ~100 the weights are broken.',
  },
  {
    id: 'P03',
    label: 'typo in the found report ("Macbok Air")',
    lost: LOST({
      category: 'Electronics',
      title: 'Silver MacBook Air M2 Laptop',
      description: '13 inch silver laptop with a blue sticker on the lid',
      color: 'Silver',
      brand: 'Apple',
      date_lost_or_found: '2026-11-05',
      location: 'Computer Science Block Room 204',
    }),
    found: FOUND({
      category: 'Electronics',
      title: 'Macbok Air laptop silver',
      description: '13 inch silver laptop with blue sticker on lid',
      color: 'Silver',
      brand: 'Apple',
      date_lost_or_found: '2026-11-06',
      location: 'CS Block Room 204',
    }),
    expected: 'MATCH',
    traced: 95.12,
    reasoning:
      'One transposed letter in a 15-character word; Levenshtein similarity stays above the 0.8 typo threshold. "CS" expands to "computer science", so the locations are equal. One day apart barely dents the date score (0.9424).',
  },
  {
    id: 'P04',
    label: 'brand spelling variant ("Hydroflask" vs "Hydro Flask") + abbreviation',
    lost: LOST({
      category: 'Bottles',
      title: 'Blue Hydro Flask 32oz Water Bottle',
      description: 'Blue insulated steel bottle with dent on the base',
      color: 'Blue',
      brand: 'Hydro Flask',
      date_lost_or_found: '2026-11-14',
      location: 'Main Lib 2nd Floor',
    }),
    found: FOUND({
      category: 'Bottles',
      title: 'Hydro Flask water bottle 32oz',
      description: 'Insulated steel bottle, blue, dent on base',
      color: 'Blue',
      brand: 'Hydroflask',
      date_lost_or_found: '2026-11-14',
      location: 'Main Library 2nd Floor',
    }),
    expected: 'MATCH',
    traced: 98.57,
    reasoning:
      '`hydroflask` is an explicit brand alias for `hydro flask`, and `lib` expands to `library`. The only lost point is the title wording difference.',
  },
  {
    id: 'P05',
    label: 'date gap of 40 days should not kill an otherwise exact match',
    lost: LOST({
      category: 'Electronics',
      title: 'Nintendo Switch with grey joy-cons',
      description: 'Grey console, small scratch on screen',
      color: 'Gray',
      brand: 'Nintendo',
      date_lost_or_found: '2026-09-20',
      location: 'Science Building',
    }),
    found: FOUND({
      category: 'Electronics',
      title: 'Nintendo Switch grey joy-cons',
      description: 'Grey console, scratch on screen',
      color: 'grey',
      brand: 'Nintendo',
      date_lost_or_found: '2026-10-30',
      location: 'Science Building',
    }),
    expected: 'MATCH',
    traced: 85.14,
    reasoning:
      'At 40 days the date component has decayed to 0.0845 (1.27 weighted points), which is the intended shape: lost-then-handed-in-later is normal. Because the other four attributes agree, the match survives comfortably.',
  },
  {
    id: 'P06',
    label: 'generic item: "black backpack" vs "black bag"',
    lost: LOST({
      category: 'Bags',
      title: 'Black backpack',
      description: 'Black bag',
      color: 'Black',
      brand: null,
      date_lost_or_found: '2026-11-18',
      location: null,
    }),
    found: FOUND({
      category: 'Bags',
      title: 'Black bag',
      description: 'black backpack',
      color: 'Black',
      brand: null,
      date_lost_or_found: '2026-11-19',
      location: null,
    }),
    expected: 'MATCH',
    traced: 61.27,
    reasoning:
      'No brand and no location, so only 55 points are reachable; title (27.13), colour (20) and date (14.14) still clear 40. Thin evidence, but this is exactly the record pair the desk should be told about — it is a suggestion, not a confirmation.',
  },
  {
    id: 'P08',
    label: 'cross-category: identical text filed under Bottles vs Accessories',
    lost: LOST({
      category: 'Bottles',
      title: 'Blue Nike water bottle',
      description: 'Blue squeeze bottle with Nike logo',
      color: 'Blue',
      brand: 'Nike',
      date_lost_or_found: '2026-11-11',
      location: 'Quad',
    }),
    found: FOUND({
      category: 'Accessories',
      title: 'Blue Nike water bottle',
      description: 'Blue squeeze bottle with Nike logo',
      color: 'Blue',
      brand: 'Nike',
      date_lost_or_found: '2026-11-11',
      location: 'Quadrangle',
    }),
    expected: 'NO MATCH',
    traced: 0,
    reasoning:
      'The mandatory category gate. Word-for-word identical reports still score 0 because one reporter picked Bottles and the other Accessories — the price of the "category is mandatory" design. Worth knowing: a mis-filed report is invisible to matching, so the UI must let a custodian recategorise.',
  },
  {
    id: 'P12',
    label: 'ID card: category casing differs ("ID Cards" vs "ID cards")',
    lost: LOST({
      category: 'ID Cards',
      title: 'Student ID card',
      description: 'Student ID card, name partially visible',
      color: null,
      brand: null,
      date_lost_or_found: '2026-11-13',
      location: 'Cafeteria',
    }),
    found: FOUND({
      category: 'ID cards',
      title: 'ID card found near cafeteria',
      description: 'Found a student ID card on the floor',
      color: null,
      brand: null,
      date_lost_or_found: '2026-11-13',
      location: 'Cafeteria',
    }),
    expected: 'MATCH',
    traced: 51,
    reasoning:
      'Category normalization is case-insensitive. With no colour/brand there are only 65 reachable points; title 21 + date 15 + location 15 = 51 clears the bar with little room to spare.',
  },
  {
    id: 'P13',
    label: 'one side gives no brand, the other gives JanSport',
    lost: LOST({
      category: 'Bags',
      title: 'Grey JanSport backpack',
      description: 'Grey backpack with laptop sleeve',
      color: 'Grey',
      brand: 'JanSport',
      date_lost_or_found: '2026-11-16',
      location: 'Engineering Building',
    }),
    found: FOUND({
      category: 'Bags',
      title: 'Grey backpack',
      description: 'Grey backpack, laptop sleeve inside',
      color: 'Gray',
      brand: null,
      date_lost_or_found: '2026-11-17',
      location: 'Engr Bldg',
    }),
    expected: 'MATCH',
    traced: 77.14,
    reasoning:
      'A missing brand scores 0 but must not veto — the finder often cannot see the label. `grey`/`gray` are the same colour, `Engr Bldg` expands to `engineering building`.',
  },
  {
    id: 'P15',
    label: 'textbook found 50 days later, beyond the 45-day date horizon',
    lost: LOST({
      category: 'Books',
      title: 'Calculus Early Transcendentals 8th edition',
      description: 'Hardcover textbook, name written inside',
      color: null,
      brand: null,
      date_lost_or_found: '2026-10-01',
      location: 'Main Library',
    }),
    found: FOUND({
      category: 'Books',
      title: 'Calculus textbook 8th edition',
      description: 'Hardcover maths textbook with a name inside',
      color: null,
      brand: null,
      date_lost_or_found: '2026-11-20',
      location: 'Main Library',
    }),
    expected: 'MATCH',
    traced: 40.47,
    reasoning:
      'Past 45 days the date score is exactly 0, so this is title (25.47) + location (15) only. It squeaks over 40 on its title alone plus location — the fragility worth flagging: this same pair at a different building would NOT match.',
  },
  {
    id: 'P16',
    label: 'colour synonym: "navy" vs "blue" should match, not veto',
    lost: LOST({
      category: 'Clothing',
      title: 'Navy blue hoodie',
      description: 'Navy hoodie, size M, small hole in pocket',
      color: 'Navy',
      brand: null,
      date_lost_or_found: '2026-11-21',
      location: 'Gym',
    }),
    found: FOUND({
      category: 'Clothing',
      title: 'Blue hoodie',
      description: 'Blue hoodie, medium, hole in the pocket',
      color: 'Blue',
      brand: null,
      date_lost_or_found: '2026-11-22',
      location: 'Gymnasium',
    }),
    expected: 'MATCH',
    traced: 74.09,
    reasoning:
      '`navy` maps into the blue family and scores 0.85, not 0 — which is why the proposed "colour veto" must trigger on scoreColour === 0 only, never on a partial score.',
  },
  {
    id: 'P17',
    label: 'identical umbrella descriptions, admin building abbreviation',
    lost: LOST({
      category: 'Accessories',
      title: 'Black umbrella',
      description: 'Compact black folding umbrella',
      color: 'Black',
      brand: null,
      date_lost_or_found: '2026-11-04',
      location: 'Admin Building',
    }),
    found: FOUND({
      category: 'Accessories',
      title: 'Black umbrella',
      description: 'Black folding umbrella, wooden handle',
      color: 'Black',
      brand: null,
      date_lost_or_found: '2026-11-04',
      location: 'Administration Building',
    }),
    expected: 'MATCH',
    traced: 82.08,
    reasoning:
      'Genuinely ambiguous object (thousands of black umbrellas), but the same day, same building and matching descriptions make this the best available suggestion. A desk would still ask the claimer for the handle detail.',
  },
  {
    id: 'P18',
    label: 'colour family: "cream" vs "white" insulated bottle',
    lost: LOST({
      category: 'Bottles',
      title: 'Insulated bottle',
      description: 'Insulated bottle',
      color: 'Cream',
      brand: null,
      date_lost_or_found: '2026-11-23',
      location: 'Cafeteria',
    }),
    found: FOUND({
      category: 'Bottles',
      title: 'Insulated flask',
      description: 'Insulated flask',
      color: 'White',
      brand: null,
      date_lost_or_found: '2026-11-23',
      location: 'Cafeteria',
    }),
    expected: 'MATCH',
    traced: 64.5,
    reasoning:
      '`cream` maps to the white family (0.85). Two near-synonyms for the same generic object on the same day in the same place — a reasonable suggestion, and the weakest of the "should match" set that does not depend on an exact title.',
  },
]

/**
 * Pairs a person would call NO MATCH. They score above the threshold (the score is
 * deliberately left intact) but a veto rule forces `isMatch: false`, so
 * `findMatchesForItem` / `generateMatchesForItem` never suggest them.
 * `vetoedBy` lists the substrings `vetoReason` must contain.
 */
const VETOED_PAIRS = [
  {
    id: 'P02',
    label: 'two different speakers: same category, day and place, different colour AND brand',
    lost: LOST({
      category: 'Electronics',
      title: 'Black JBL Flip 5 Bluetooth Speaker',
      description: 'Black portable bluetooth speaker',
      color: 'Black',
      brand: 'JBL',
      date_lost_or_found: '2026-11-12',
      location: 'Cafeteria',
    }),
    found: FOUND({
      category: 'Electronics',
      title: 'White Sony SRS-XB13 Speaker',
      description: 'Small white portable bluetooth speaker',
      color: 'White',
      brand: 'Sony',
      date_lost_or_found: '2026-11-12',
      location: 'Cafeteria',
    }),
    expected: 'NO MATCH',
    traced: 40.56,
    vetoedBy: ['colour mismatch', 'brand mismatch'],
    reasoning:
      'Both the colour and the brand contradict, yet date (15) + location (15) + 10.56 of generic "speaker" title overlap lands at 40.56 — 0.56 over the line. This is the clearest evidence that the threshold is being set by context, not by the item.',
  },
  {
    id: 'P07',
    label: 'two different keyrings, colour is the only discriminator',
    lost: LOST({
      category: 'Keys',
      title: 'Set of keys with blue lanyard',
      description: 'Three keys on a blue campus lanyard',
      color: 'Blue',
      brand: null,
      date_lost_or_found: '2026-11-08',
      location: 'Gym',
    }),
    found: FOUND({
      category: 'Keys',
      title: 'Keys with red lanyard',
      description: 'Three keys on a red lanyard',
      color: 'Red',
      brand: null,
      date_lost_or_found: '2026-11-08',
      location: 'Gymnasium',
    }),
    expected: 'NO MATCH',
    traced: 50.55,
    vetoedBy: ['colour mismatch'],
    reasoning:
      'The lanyard colour is the only thing a person can tell these apart by, and it scores 0. Title similarity is high because both say "keys"/"lanyard", so 50.55. A colour disagreement must be able to veto when it is the discriminating attribute.',
  },
  {
    id: 'P09',
    label: 'same bottle, same brand, different colour',
    lost: LOST({
      category: 'Bottles',
      title: 'Red Hydro Flask 32oz',
      description: 'Red insulated bottle',
      color: 'Red',
      brand: 'Hydro Flask',
      date_lost_or_found: '2026-11-15',
      location: 'Cafeteria',
    }),
    found: FOUND({
      category: 'Bottles',
      title: 'Black Hydro Flask 32oz',
      description: 'Black insulated bottle',
      color: 'Black',
      brand: 'Hydro Flask',
      date_lost_or_found: '2026-11-15',
      location: 'Cafeteria',
    }),
    expected: 'NO MATCH',
    traced: 72.85,
    vetoedBy: ['colour mismatch'],
    reasoning:
      'The colour is the single difference and it is worth only 20 points, so losing it costs less than the 65 points the agreeing attributes contribute. 72.85 reads as "strong match" for two bottles that cannot be the same bottle.',
  },
  {
    id: 'P10',
    label: 'different brand, same product class, same colour/date/place',
    lost: LOST({
      category: 'Electronics',
      title: 'Apple AirPods Pro 2',
      description: 'White wireless earbuds in white case',
      color: 'White',
      brand: 'Apple',
      date_lost_or_found: '2026-11-09',
      location: 'Auditorium',
    }),
    found: FOUND({
      category: 'Electronics',
      title: 'Samsung Galaxy Buds 2',
      description: 'White wireless earbuds in white case',
      color: 'White',
      brand: 'Samsung',
      date_lost_or_found: '2026-11-09',
      location: 'Auditorium',
    }),
    expected: 'NO MATCH',
    traced: 65.97,
    vetoedBy: ['brand mismatch'],
    reasoning:
      'Contradictory brands, but brand is 15 points and the description is near-identical, so colour (20) + date (15) + location (15) + 15.97 title carries it. In a lost-and-found desk this is the worst false positive class: it tells a stranger their earbuds were found.',
  },
  {
    id: 'P11',
    label: 'unrelated electronics: iPhone vs calculator, same day and place',
    lost: LOST({
      category: 'Electronics',
      title: 'Black iPhone 13',
      description: 'Black phone with cracked screen protector',
      color: 'Black',
      brand: 'Apple',
      date_lost_or_found: '2026-11-07',
      location: 'Main Library',
    }),
    found: FOUND({
      category: 'Electronics',
      title: 'Black Casio scientific calculator',
      description: 'Black calculator, model fx-991',
      color: 'Black',
      brand: 'Casio',
      date_lost_or_found: '2026-11-07',
      location: 'Main Library',
    }),
    expected: 'NO MATCH',
    traced: 57.25,
    vetoedBy: ['brand mismatch'],
    reasoning:
      'Titles share essentially nothing (0.2071 => 7.25 points), yet 57.25. This pair proves the structural problem: same category + same colour + same day + same place = 50 points before any wording is considered. No threshold fixes this without also killing P15.',
  },
  {
    id: 'P14',
    label: 'two different wallets, colour contradicts',
    lost: LOST({
      category: 'Wallets',
      title: 'Brown leather wallet',
      description: 'Brown bifold wallet with student card inside',
      color: 'Brown',
      brand: null,
      date_lost_or_found: '2026-11-02',
      location: 'Library',
    }),
    found: FOUND({
      category: 'Wallets',
      title: 'Black leather wallet',
      description: 'Black bifold wallet with a bank card inside',
      color: 'Black',
      brand: null,
      date_lost_or_found: '2026-11-02',
      location: 'Library',
    }),
    expected: 'NO MATCH',
    traced: 54.25,
    vetoedBy: ['colour mismatch'],
    reasoning:
      'Same shape ("leather wallet", "bifold", "card inside") but opposite colours. Title 24.25 + date 15 + location 15. For wallets, colour plus contents are the identifying evidence; the algorithm scores the generic nouns and ignores the contradiction.',
  },
]

const EXPECTED_PAIR_COUNT = 18

describe('matching quality fixtures (campus lost/found)', () => {
  it(`covers ${EXPECTED_PAIR_COUNT} pairs: 12 plain agreements and 6 vetoed`, () => {
    expect(AGREED_PAIRS.length).toBe(12)
    expect(VETOED_PAIRS.length).toBe(6)
    expect(AGREED_PAIRS.length + VETOED_PAIRS.length).toBe(EXPECTED_PAIR_COUNT)
    const ids = new Set([...AGREED_PAIRS, ...VETOED_PAIRS].map((p) => p.id))
    expect(ids.size).toBe(EXPECTED_PAIR_COUNT)
  })

  describe('expectation and code agree', () => {
    for (const pair of AGREED_PAIRS) {
      it(`${pair.id} — ${pair.label} → ${pair.expected}`, () => {
        const result = calculateMatchScore(pair.lost, pair.found)

        // P08 is the cross-category pair: a NO MATCH here is the category gate,
        // so `categoryMatched` follows the expectation rather than always true.
        expect(result.categoryMatched).toBe(pair.expected === 'MATCH')
        expect(result.totalScore).toBeCloseTo(pair.traced, 2)
        expect(result.isMatch).toBe(pair.expected === 'MATCH')
        expect(result.threshold).toBe(DEFAULT_MATCH_THRESHOLD)
        // Only a category mismatch (P08) is a non-match without a veto.
        expect(result.vetoReason).toBeNull()
      })
    }
  })

  describe('vetoed pairs (false positives before the veto rules)', () => {
    for (const pair of VETOED_PAIRS) {
      it(`${pair.id} — ${pair.label} → ${pair.expected} [${pair.vetoedBy.join(' + ')}]`, () => {
        const result = calculateMatchScore(pair.lost, pair.found)

        // The category still matches and the score is NOT zeroed, so the
        // diagnostics path can still show how close the pair came.
        expect(result.categoryMatched).toBe(true)
        expect(result.totalScore).toBeCloseTo(pair.traced, 2)
        expect(result.confidence).toBeCloseTo(pair.traced / 100, 4)
        expect(result.isMatch).toBe(false)
        expect(typeof result.vetoReason).toBe('string')
        for (const reason of pair.vetoedBy) {
          expect(result.vetoReason).toContain(reason)
        }
        expect(result.reason).toContain('Not a match')
      })
    }

    it('are excluded from suggestions but kept for the diagnostics path', () => {
      const pair = VETOED_PAIRS.find((p) => p.id === 'P09')
      const target = { ...pair.lost, id: 'lost-9' }
      const candidates = [{ ...pair.found, id: 'found-9' }]

      expect(findMatchingCandidates(target, candidates)).toHaveLength(0)

      const diagnostics = findMatchingCandidates(target, candidates, {
        minScore: 0,
        includeVetoed: true,
      })
      expect(diagnostics).toHaveLength(1)
      expect(diagnostics[0].totalScore).toBeCloseTo(72.85, 2)
      expect(diagnostics[0].vetoReason).toContain('colour mismatch')
    })
  })

  describe('candidate filtering', () => {
    it('never suggests an item of the same type, and skips the target itself', () => {
      const target = LOST({
        id: 'lost-1',
        category: 'Bags',
        title: 'Black backpack',
        color: 'Black',
        date_lost_or_found: '2026-11-18',
      })
      const candidates = [
        { id: 'lost-1', [ITEM_COLUMNS.TYPE]: ITEM_TYPES.LOST, category: 'Bags', title: 'Black backpack', color: 'Black' },
        { id: 'lost-2', [ITEM_COLUMNS.TYPE]: ITEM_TYPES.LOST, category: 'Bags', title: 'Black backpack', color: 'Black' },
        { id: 'found-1', [ITEM_COLUMNS.TYPE]: ITEM_TYPES.FOUND, category: 'Bags', title: 'Black backpack', color: 'Black' },
      ]

      const ranked = findMatchingCandidates(target, candidates)
      expect(ranked.map((entry) => entry.candidate.id)).toEqual(['found-1'])
    })
  })
})
