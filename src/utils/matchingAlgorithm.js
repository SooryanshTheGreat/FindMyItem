/**
 * Weighted Matching Algorithm for Find My Item
 *
 * Calculates similarity confidence scores (0-100) between a lost item and a
 * found item using the mandatory category condition and fixed attribute weights:
 *  - Category: Mandatory exact match (case-insensitive / normalized)
 *  - Title / Description: 35%
 *  - Colour: 20%
 *  - Brand: 15%
 *  - Date: 15%
 *  - Location: 15%
 */

import { ITEM_COLUMNS, ITEM_TYPES, normalizeEnum } from './dbContract.js'

/**
 * Attribute weights totaling 100 points.
 */
export const MATCH_WEIGHTS = Object.freeze({
  titleDescription: 35,
  colour: 20,
  brand: 15,
  date: 15,
  location: 15,
})

/**
 * Default minimum confidence score (0-100) required to consider two items a match.
 */
export const DEFAULT_MATCH_THRESHOLD = 40

/**
 * Default maximum number of days between lost and found dates before date
 * proximity decays to 0.
 */
export const DEFAULT_MAX_DATE_DIFF_DAYS = 45

/**
 * Minimum title/description similarity (0-1) required for a pair to be a match.
 * Below this the two records share no identifying wording, so any score they
 * reach comes only from category + colour + date + location.
 */
export const TITLE_SIMILARITY_FLOOR = 0.2

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'of', 'for', 'to',
  'with', 'without', 'by', 'from', 'near', 'around', 'is', 'was', 'are', 'were',
  'my', 'i', 'me', 'it', 'its', 'this', 'that', 'these', 'those', 'lost', 'found',
  'item', 'thing', 'stuff',
])

const GENERIC_UNKNOWN_VALUES = new Set([
  'unknown', 'na', 'n/a', 'none', 'nil', 'null', 'unbranded', 'generic',
  'no brand', 'not sure', 'other', 'unspecified',
])

/**
 * True when an attribute carries real, comparable information: present and not a
 * placeholder like "N/A", "unknown" or "unbranded".
 *
 * The veto rules use this so that a placeholder never counts as an explicit
 * disagreement, and a blank side never vetoes (the finder often cannot tell).
 *
 * @param {string|null|undefined} value
 * @returns {boolean}
 */
function hasComparableValue(value) {
  const normalized = normalizeText(value)
  if (!normalized) return false
  return !GENERIC_UNKNOWN_VALUES.has(normalized)
}

const COLOUR_SYNONYMS = {
  grey: 'gray',
  charcoal: 'gray',
  slate: 'gray',
  silver: 'gray',
  ash: 'gray',
  navy: 'blue',
  cobalt: 'blue',
  azure: 'blue',
  sky: 'blue',
  royal: 'blue',
  crimson: 'red',
  maroon: 'red',
  burgundy: 'red',
  scarlet: 'red',
  ruby: 'red',
  lime: 'green',
  olive: 'green',
  emerald: 'green',
  mint: 'green',
  sage: 'green',
  forest: 'green',
  beige: 'brown',
  tan: 'brown',
  khaki: 'brown',
  chocolate: 'brown',
  espresso: 'brown',
  gold: 'yellow',
  amber: 'yellow',
  mustard: 'yellow',
  cream: 'white',
  ivory: 'white',
  offwhite: 'white',
  violet: 'purple',
  lavender: 'purple',
  lilac: 'purple',
  magenta: 'pink',
  rose: 'pink',
  coral: 'orange',
  peach: 'orange',
  teal: 'cyan',
  turquoise: 'cyan',
  aqua: 'cyan',
  clear: 'transparent',
  transparent: 'transparent',
  multi: 'multicolor',
  multicolour: 'multicolor',
  multicolored: 'multicolor',
  patterned: 'multicolor',
}

const COLOUR_MODIFIERS = new Set([
  'dark', 'light', 'bright', 'pale', 'deep', 'matte', 'glossy', 'metallic',
  'pastel', 'neon', 'dull', 'faded', 'space', 'midnight',
])

const EXACT_COLOUR_ALIASES = {
  grey: 'gray',
  'space gray': 'gray',
  'space grey': 'gray',
  midnight: 'black',
  starlight: 'silver',
  offwhite: 'cream',
  'off white': 'cream',
  multicolour: 'multicolor',
  transparent: 'clear',
}

const BRAND_ALIASES = {
  hp: 'hewlett packard',
  'hewlett-packard': 'hewlett packard',
  iphone: 'apple',
  ipad: 'apple',
  macbook: 'apple',
  airpods: 'apple',
  applewatch: 'apple',
  'apple watch': 'apple',
  galaxy: 'samsung',
  thinkpad: 'lenovo',
  hydroflask: 'hydro flask',
  rayban: 'ray ban',
  'ray-ban': 'ray ban',
  jbl: 'jbl',
  mi: 'xiaomi',
  redmi: 'xiaomi',
  oneplus: 'one plus',
  'one+': 'one plus',
}

const LOCATION_ABBREVIATIONS = {
  lib: 'library',
  caf: 'cafeteria',
  cafe: 'cafeteria',
  canteen: 'cafeteria',
  aud: 'auditorium',
  sci: 'science',
  eng: 'engineering',
  engr: 'engineering',
  cs: 'computer science',
  cse: 'computer science',
  bldg: 'building',
  blk: 'block',
  fl: 'floor',
  flr: 'floor',
  rm: 'room',
  gym: 'gymnasium',
  dept: 'department',
  admin: 'administration',
  acad: 'academic',
  lab: 'laboratory',
  pkg: 'parking',
  lot: 'parking',
  quad: 'quadrangle',
  dorm: 'dormitory',
  hostel: 'dormitory',
  st: 'street',
  rd: 'road',
  ave: 'avenue',
}

const CATEGORY_ALIASES = {
  electronic: 'electronics',
  electronics: 'electronics',
  gadget: 'electronics',
  gadgets: 'electronics',
  accessory: 'accessories',
  accessories: 'accessories',
  bag: 'bags',
  bags: 'bags',
  backpack: 'bags',
  backpacks: 'bags',
  document: 'documents',
  documents: 'documents',
  id: 'id cards',
  ids: 'id cards',
  'id card': 'id cards',
  'id cards': 'id cards',
  key: 'keys',
  keys: 'keys',
  cloth: 'clothing',
  clothes: 'clothing',
  clothing: 'clothing',
  apparel: 'clothing',
  book: 'books',
  books: 'books',
  wallet: 'wallets',
  wallets: 'wallets',
  bottle: 'bottles',
  bottles: 'bottles',
  jewellery: 'jewelry',
  jewelry: 'jewelry',
}

/**
 * Clamp a number between min and max.
 * @param {number} value
 * @param {number} [min=0]
 * @param {number} [max=1]
 * @returns {number}
 */
function clamp(value, min = 0, max = 1) {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

/**
 * Round a floating point score cleanly.
 * @param {number} value
 * @param {number} [decimals=2]
 * @returns {number}
 */
function roundScore(value, decimals = 2) {
  const factor = 10 ** decimals
  return Math.round((value + Number.EPSILON) * factor) / factor
}

/**
 * Normalize raw text into lowercase alphanumeric tokens separated by single spaces.
 * @param {string|null|undefined} text
 * @returns {string}
 */
export function normalizeText(text) {
  if (text === null || text === undefined) return ''
  return String(text)
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

/**
 * Tokenize normalized text, optionally removing common stopwords.
 * Falls back to raw tokens if stopword removal leaves an empty list.
 * @param {string|null|undefined} text
 * @param {{ removeStopwords?: boolean }} [options]
 * @returns {string[]}
 */
export function tokenize(text, { removeStopwords = true } = {}) {
  const normalized = normalizeText(text)
  if (!normalized) return []
  const rawTokens = normalized.split(' ').filter(Boolean)
  if (!removeStopwords) return rawTokens

  const filtered = rawTokens.filter((token) => !STOPWORDS.has(token))
  return filtered.length > 0 ? filtered : rawTokens
}

/**
 * Normalize an item category for mandatory category matching.
 * @param {string|null|undefined} category
 * @returns {string}
 */
export function normalizeCategory(category) {
  const normalized = normalizeText(category)
  if (!normalized) return ''
  return CATEGORY_ALIASES[normalized] || normalized
}

/**
 * Compute Levenshtein edit distance between two strings.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function levenshteinDistance(a, b) {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length

  const prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  const curr = new Array(b.length + 1)

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost
      )
    }
    for (let j = 0; j <= b.length; j += 1) {
      prev[j] = curr[j]
    }
  }

  return prev[b.length]
}

/**
 * Compute normalized Levenshtein similarity in [0, 1].
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function stringSimilarity(a, b) {
  if (!a || !b) return 0
  if (a === b) return 1
  const maxLen = Math.max(a.length, b.length)
  if (maxLen === 0) return 0
  return clamp(1 - levenshteinDistance(a, b) / maxLen)
}

/**
 * Compute fuzzy token overlap (F1 / Dice-like over best fuzzy token matches).
 * Handles exact matches and minor typos/plurals gracefully.
 * @param {string[]} tokensA
 * @param {string[]} tokensB
 * @returns {number} Similarity in [0, 1]
 */
function computeTokenSimilarity(tokensA, tokensB) {
  if (!tokensA.length || !tokensB.length) return 0

  const uniqueA = [...new Set(tokensA)]
  const uniqueB = [...new Set(tokensB)]

  const bestMatchSum = (source, target) => {
    let sum = 0
    for (const tokenA of source) {
      let best = 0
      for (const tokenB of target) {
        if (tokenA === tokenB) {
          best = 1
          break
        }
        // Prefix/plural match (e.g. "headphone" vs "headphones")
        if (
          tokenA.length >= 4 &&
          tokenB.length >= 4 &&
          (tokenA.startsWith(tokenB) || tokenB.startsWith(tokenA))
        ) {
          const ratio = Math.min(tokenA.length, tokenB.length) / Math.max(tokenA.length, tokenB.length)
          if (ratio >= 0.75) {
            best = Math.max(best, 0.9 * ratio)
            continue
          }
        }
        // Typo tolerance for words of length >= 4
        if (tokenA.length >= 4 && tokenB.length >= 4) {
          const sim = stringSimilarity(tokenA, tokenB)
          if (sim >= 0.8) {
            best = Math.max(best, sim * 0.9)
          }
        }
      }
      sum += best
    }
    return sum
  }

  const matchAtoB = bestMatchSum(uniqueA, uniqueB)
  const matchBtoA = bestMatchSum(uniqueB, uniqueA)

  // Symmetric Dice-style average
  return clamp((matchAtoB + matchBtoA) / (uniqueA.length + uniqueB.length))
}

/**
 * Safely extract comparable attributes from either a mock item or live DB row.
 * @param {object} item
 * @returns {{
 *   type: string,
 *   category: string,
 *   title: string,
 *   description: string,
 *   colour: string,
 *   brand: string,
 *   date: string|Date|null,
 *   location: string
 * }}
 */
export function extractItemAttributes(item) {
  if (!item || typeof item !== 'object') {
    return {
      type: '',
      category: '',
      title: '',
      description: '',
      colour: '',
      brand: '',
      date: null,
      location: '',
    }
  }

  return {
    type: normalizeEnum(item.type, ITEM_TYPES) || '',
    category: item.category ?? '',
    title: item.title ?? '',
    description: item.description ?? '',
    colour: item.colour ?? item[ITEM_COLUMNS.COLOR] ?? '',
    brand: item.brand ?? '',
    date: item.date ?? item.incident_date ?? item[ITEM_COLUMNS.DATE_REPORTED] ?? item[ITEM_COLUMNS.CREATED_AT] ?? null,
    location: item.location ?? '',
  }
}

/**
 * Score title and description similarity in [0, 1].
 * Weighs title overlap and combined title+description overlap together.
 * @param {{ title: string, description: string }} attrsA
 * @param {{ title: string, description: string }} attrsB
 * @returns {number}
 */
export function scoreTitleDescription(attrsA, attrsB) {
  const titleNormA = normalizeText(attrsA.title)
  const titleNormB = normalizeText(attrsB.title)
  const combinedNormA = normalizeText(`${attrsA.title} ${attrsA.description}`)
  const combinedNormB = normalizeText(`${attrsB.title} ${attrsB.description}`)

  if (!combinedNormA || !combinedNormB) return 0
  if (titleNormA && titleNormB && titleNormA === titleNormB && combinedNormA === combinedNormB) {
    return 1
  }

  const titleTokensA = tokenize(attrsA.title)
  const titleTokensB = tokenize(attrsB.title)
  const combinedTokensA = tokenize(`${attrsA.title} ${attrsA.description}`)
  const combinedTokensB = tokenize(`${attrsB.title} ${attrsB.description}`)

  const combinedSim = computeTokenSimilarity(combinedTokensA, combinedTokensB)
  const titleSim = (titleTokensA.length && titleTokensB.length)
    ? computeTokenSimilarity(titleTokensA, titleTokensB)
    : combinedSim

  // Boost slightly if one title is a clean phrase inside the other
  let phraseBonus = 0
  if (
    titleNormA &&
    titleNormB &&
    titleNormA.length >= 4 &&
    titleNormB.length >= 4 &&
    (titleNormA.includes(titleNormB) || titleNormB.includes(titleNormA))
  ) {
    phraseBonus = 0.1
  }

  return clamp(titleSim * 0.45 + combinedSim * 0.55 + phraseBonus)
}

/**
 * Score colour similarity in [0, 1] using normalization, aliases, and colour families.
 * @param {string|null|undefined} colourA
 * @param {string|null|undefined} colourB
 * @returns {number}
 */
export function scoreColour(colourA, colourB) {
  const normA = normalizeText(colourA)
  const normB = normalizeText(colourB)

  if (!normA || !normB) return 0
  if (GENERIC_UNKNOWN_VALUES.has(normA) || GENERIC_UNKNOWN_VALUES.has(normB)) return 0

  const aliasA = EXACT_COLOUR_ALIASES[normA] || normA
  const aliasB = EXACT_COLOUR_ALIASES[normB] || normB
  if (aliasA === aliasB) return 1

  const tokensA = tokenize(aliasA, { removeStopwords: false })
  const tokensB = tokenize(aliasB, { removeStopwords: false })

  // Strip intensity/finish modifiers ("dark", "light", "matte", etc.) so
  // "dark blue" vs "dark red" does not falsely score high on "dark".
  const stripModifiers = (tokens) => {
    const core = tokens.filter((t) => !COLOUR_MODIFIERS.has(t))
    return core.length > 0 ? core : tokens
  }

  const coreA = stripModifiers(tokensA)
  const coreB = stripModifiers(tokensB)

  // Direct base-colour overlap (e.g., "dark blue" vs "blue" -> strong match)
  const coreOverlap = computeTokenSimilarity(coreA, coreB)
  if (coreOverlap > 0) {
    return clamp(0.75 + coreOverlap * 0.25)
  }

  // Colour family comparison (e.g., "navy" vs "blue", "crimson" vs "red")
  const familyTokensA = coreA.map((t) => COLOUR_SYNONYMS[t] || t)
  const familyTokensB = coreB.map((t) => COLOUR_SYNONYMS[t] || t)
  const familyOverlap = computeTokenSimilarity(familyTokensA, familyTokensB)
  if (familyOverlap > 0) {
    return clamp(familyOverlap * 0.85)
  }

  return 0
}

/**
 * Score brand similarity in [0, 1] using normalization, aliases, and fuzzy matching.
 * @param {string|null|undefined} brandA
 * @param {string|null|undefined} brandB
 * @returns {number}
 */
export function scoreBrand(brandA, brandB) {
  const normA = normalizeText(brandA)
  const normB = normalizeText(brandB)

  if (!normA || !normB) return 0
  if (GENERIC_UNKNOWN_VALUES.has(normA) || GENERIC_UNKNOWN_VALUES.has(normB)) return 0

  const canonicalizeBrand = (norm) => {
    if (BRAND_ALIASES[norm]) return BRAND_ALIASES[norm]
    const tokens = tokenize(norm, { removeStopwords: true })
    const mapped = tokens.map((t) => BRAND_ALIASES[t] || t)
    return [...new Set(mapped)].join(' ')
  }

  const canonicalA = canonicalizeBrand(normA)
  const canonicalB = canonicalizeBrand(normB)

  if (!canonicalA || !canonicalB) return 0
  if (canonicalA === canonicalB) return 1

  if (
    canonicalA.length >= 3 &&
    canonicalB.length >= 3 &&
    (canonicalA.includes(canonicalB) || canonicalB.includes(canonicalA))
  ) {
    return 0.85
  }

  const tokenSim = computeTokenSimilarity(
    tokenize(canonicalA, { removeStopwords: true }),
    tokenize(canonicalB, { removeStopwords: true })
  )
  if (tokenSim > 0) return clamp(tokenSim)

  const editSim = stringSimilarity(canonicalA, canonicalB)
  return editSim >= 0.78 ? editSim : 0
}

/**
 * Score date proximity in [0, 1] with smooth decay over days apart.
 * Same-day reports receive 1.0; scores taper smoothly down to 0 at maxDiffDays.
 * @param {string|Date|number|null|undefined} dateA
 * @param {string|Date|number|null|undefined} dateB
 * @param {number} [maxDiffDays=DEFAULT_MAX_DATE_DIFF_DAYS]
 * @returns {number}
 */
export function scoreDateProximity(dateA, dateB, maxDiffDays = DEFAULT_MAX_DATE_DIFF_DAYS) {
  if (!dateA || !dateB) return 0

  const parsedA = new Date(dateA)
  const parsedB = new Date(dateB)
  if (Number.isNaN(parsedA.getTime()) || Number.isNaN(parsedB.getTime())) return 0

  const safeMaxDays = Number.isFinite(maxDiffDays) && maxDiffDays > 0
    ? maxDiffDays
    : DEFAULT_MAX_DATE_DIFF_DAYS

  const diffDays = Math.abs(parsedA.getTime() - parsedB.getTime()) / (1000 * 60 * 60 * 24)
  if (diffDays <= 0.5) return 1
  if (diffDays >= safeMaxDays) return 0

  // Smooth concave-to-linear taper: ~0.94 at 1d, ~0.75 at 7d, ~0.58 at 14d, ~0.26 at 30d
  return clamp(roundScore(1 - (diffDays / safeMaxDays) ** 0.75, 4))
}

/**
 * Score location similarity in [0, 1] with campus abbreviation expansion.
 * @param {string|null|undefined} locationA
 * @param {string|null|undefined} locationB
 * @returns {number}
 */
export function scoreLocation(locationA, locationB) {
  const expand = (val) =>
    tokenize(val, { removeStopwords: true })
      .map((token) => LOCATION_ABBREVIATIONS[token] || token)
      .flatMap((token) => token.split(' '))

  const tokensA = expand(locationA)
  const tokensB = expand(locationB)

  if (!tokensA.length || !tokensB.length) return 0

  const expandedStrA = tokensA.join(' ')
  const expandedStrB = tokensB.join(' ')

  if (expandedStrA === expandedStrB) return 1

  if (
    expandedStrA.length >= 4 &&
    expandedStrB.length >= 4 &&
    (expandedStrA.includes(expandedStrB) || expandedStrB.includes(expandedStrA))
  ) {
    return 0.85
  }

  return clamp(computeTokenSimilarity(tokensA, tokensB))
}

/**
 * Calculate the weighted match score between two items (lost & found).
 *
 * @param {object} itemA - First item (e.g., lost item)
 * @param {object} itemB - Second item (e.g., found item)
 * @param {object} [options]
 * @param {number} [options.threshold=DEFAULT_MATCH_THRESHOLD] - Minimum score (0-100) for `isMatch`
 * @param {number} [options.maxDateDiffDays=DEFAULT_MAX_DATE_DIFF_DAYS] - Date decay horizon in days
 * @returns {{
 *   totalScore: number,
 *   confidence: number,
 *   categoryMatched: boolean,
 *   isMatch: boolean,
 *   threshold: number,
 *   breakdown: {
 *     titleDescription: { score: number, weight: number, weightedScore: number },
 *     colour: { score: number, weight: number, weightedScore: number },
 *     brand: { score: number, weight: number, weightedScore: number },
 *     date: { score: number, weight: number, weightedScore: number },
 *     location: { score: number, weight: number, weightedScore: number },
 *   },
 *   matchedAttributes: string[],
 *   vetoReason: string | null,
 *   reason: string
 * }}
 */
export function calculateMatchScore(itemA, itemB, options = {}) {
  const threshold = Number.isFinite(options.threshold)
    ? clamp(options.threshold, 0, 100)
    : DEFAULT_MATCH_THRESHOLD
  const maxDateDiffDays = Number.isFinite(options.maxDateDiffDays) && options.maxDateDiffDays > 0
    ? options.maxDateDiffDays
    : DEFAULT_MAX_DATE_DIFF_DAYS

  const attrsA = extractItemAttributes(itemA)
  const attrsB = extractItemAttributes(itemB)

  const catA = normalizeCategory(attrsA.category)
  const catB = normalizeCategory(attrsB.category)
  const categoryMatched = Boolean(catA && catB && catA === catB)

  const zeroBreakdown = () => ({
    titleDescription: { score: 0, weight: MATCH_WEIGHTS.titleDescription, weightedScore: 0 },
    colour: { score: 0, weight: MATCH_WEIGHTS.colour, weightedScore: 0 },
    brand: { score: 0, weight: MATCH_WEIGHTS.brand, weightedScore: 0 },
    date: { score: 0, weight: MATCH_WEIGHTS.date, weightedScore: 0 },
    location: { score: 0, weight: MATCH_WEIGHTS.location, weightedScore: 0 },
  })

  if (!categoryMatched) {
    return {
      totalScore: 0,
      confidence: 0,
      categoryMatched: false,
      isMatch: false,
      threshold,
      breakdown: zeroBreakdown(),
      matchedAttributes: [],
      vetoReason: null,
      reason: (!catA || !catB)
        ? 'Missing category on one or both items'
        : `Category mismatch ("${attrsA.category}" vs "${attrsB.category}")`,
    }
  }

  const rawScores = {
    titleDescription: scoreTitleDescription(attrsA, attrsB),
    colour: scoreColour(attrsA.colour, attrsB.colour),
    brand: scoreBrand(attrsA.brand, attrsB.brand),
    date: scoreDateProximity(attrsA.date, attrsB.date, maxDateDiffDays),
    location: scoreLocation(attrsA.location, attrsB.location),
  }

  const breakdown = {}
  let totalScore = 0
  const matchedAttributes = ['category']

  for (const [key, weight] of Object.entries(MATCH_WEIGHTS)) {
    const score = roundScore(rawScores[key], 4)
    const weightedScore = roundScore(score * weight, 2)
    breakdown[key] = { score, weight, weightedScore }
    totalScore += weightedScore
    if (score >= 0.4) {
      matchedAttributes.push(key)
    }
  }

  totalScore = clamp(roundScore(totalScore, 2), 0, 100)
  const confidence = roundScore(totalScore / 100, 4)

  // Veto rules. A pair can pile up points from category + colour + date + location
  // while the attributes that actually identify the object contradict each other,
  // so a positive score alone is not enough to declare a match. Scores are left
  // untouched (only `isMatch` is forced false) so diagnostics such as
  // getAllScoredCandidates still show how close a vetoed pair came.
  const colourConflict =
    hasComparableValue(attrsA.colour) &&
    hasComparableValue(attrsB.colour) &&
    rawScores.colour === 0
  const brandConflict =
    hasComparableValue(attrsA.brand) &&
    hasComparableValue(attrsB.brand) &&
    rawScores.brand === 0
  const weakTitle = rawScores.titleDescription < TITLE_SIMILARITY_FLOOR

  const vetoReasons = []
  if (colourConflict) vetoReasons.push('colour mismatch')
  if (brandConflict) vetoReasons.push('brand mismatch')
  if (weakTitle) {
    vetoReasons.push(`title/description similarity below ${TITLE_SIMILARITY_FLOOR}`)
  }
  const vetoReason = vetoReasons.length > 0 ? vetoReasons.join('; ') : null

  const isMatch = vetoReason === null && totalScore >= threshold

  return {
    totalScore,
    confidence,
    categoryMatched: true,
    isMatch,
    threshold,
    breakdown,
    matchedAttributes,
    vetoReason,
    reason: vetoReason
      ? `Not a match: ${vetoReason} (score ${totalScore}%, threshold ${threshold}%)`
      : isMatch
        ? `Matched on ${matchedAttributes.join(', ')}`
        : `Score ${totalScore}% below threshold (${threshold}%)`,
  }
}

/**
 * Score and rank candidate items against a target item.
 *
 * @param {object} targetItem - Reference lost or found item
 * @param {object[]} [candidateItems=[]] - Candidate items to evaluate
 * @param {object} [options]
 * @param {number} [options.threshold=DEFAULT_MATCH_THRESHOLD]
 * @param {number} [options.minScore] - Minimum score to include in results (defaults to `threshold`, pass `0` to keep all)
 * @param {boolean} [options.requireOppositeType=true] - Skip candidates with the same `type` when both specify `type`
 * @param {boolean} [options.includeVetoed=false] - Keep entries blocked by a veto rule (diagnostics only; not suggestions)
 * @param {number} [options.limit] - Optional max number of matches to return
 * @returns {Array<{ candidate: object, item: object } & ReturnType<typeof calculateMatchScore>>}
 */
export function findMatchingCandidates(targetItem, candidateItems = [], options = {}) {
  if (!targetItem || !Array.isArray(candidateItems)) return []

  const {
    threshold: rawThreshold = DEFAULT_MATCH_THRESHOLD,
    minScore: rawMinScore,
    requireOppositeType = true,
    includeVetoed = false,
    limit,
    maxDateDiffDays = DEFAULT_MAX_DATE_DIFF_DAYS,
  } = options

  const threshold = Number.isFinite(rawThreshold)
    ? clamp(rawThreshold, 0, 100)
    : DEFAULT_MATCH_THRESHOLD
  const minScore = Number.isFinite(rawMinScore)
    ? clamp(rawMinScore, 0, 100)
    : threshold

  const targetType = normalizeEnum(targetItem.type, ITEM_TYPES) || ''

  const scored = []
  for (const candidate of candidateItems) {
    if (!candidate) continue
    if (targetItem.id && candidate.id && targetItem.id === candidate.id) continue

    if (requireOppositeType && targetType && candidate.type) {
      const candidateType = normalizeEnum(candidate.type, ITEM_TYPES) || ''
      if (candidateType === targetType) continue
    }

    const result = calculateMatchScore(targetItem, candidate, {
      threshold,
      maxDateDiffDays,
    })

    // Vetoed pairs are not suggestions; `includeVetoed` is for diagnostics.
    if (!includeVetoed && result.vetoReason) continue

    if (result.totalScore >= minScore) {
      scored.push({
        candidate,
        item: candidate,
        ...result,
      })
    }
  }

  scored.sort((a, b) => b.totalScore - a.totalScore)

  if (Number.isInteger(limit) && limit > 0) {
    return scored.slice(0, limit)
  }
  return scored
}

export default {
  MATCH_WEIGHTS,
  DEFAULT_MATCH_THRESHOLD,
  DEFAULT_MAX_DATE_DIFF_DAYS,
  TITLE_SIMILARITY_FLOOR,
  normalizeText,
  tokenize,
  normalizeCategory,
  extractItemAttributes,
  scoreTitleDescription,
  scoreColour,
  scoreBrand,
  scoreDateProximity,
  scoreLocation,
  calculateMatchScore,
  findMatchingCandidates,
}
