import {
  ITEM_STATUSES,
  ITEM_TYPES,
  ITEM_COLUMNS,
  normalizeEnum,
} from '../utils/dbContract.js'

// Canonical item_status values that must never be suggested as open matches.
const EXCLUDED_STATUSES = new Set([
  ITEM_STATUSES.RETURNED,
  ITEM_STATUSES.DISPOSED,
  ITEM_STATUSES.CLAIMED,
  ITEM_STATUSES.REMOVED,
  // Not a canonical `item_status` value; kept as a defensive exclusion in case
  // legacy rows exported from the pre-Sprint-11 schema are ever scored.
  'transferred',
])

/**
 * Normalizes text: lowercase, strip punctuation, collapse whitespace.
 * @param {unknown} value
 * @returns {string}
 */
function normalize(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokenize(text) {
  const norm = normalize(text)
  if (!norm) return []
  return norm.split(' ').filter(Boolean)
}

function jaccardSimilarity(tokensA, tokensB) {
  if (tokensA.length === 0 || tokensB.length === 0) return 0
  const setA = new Set(tokensA)
  const setB = new Set(tokensB)
  let intersection = 0
  for (const t of setA) {
    if (setB.has(t)) intersection += 1
  }
  const union = new Set([...setA, ...setB]).size
  return union === 0 ? 0 : intersection / union
}

/**
 * Computes token overlap (Jaccard) plus substring/containment bonus for title and description.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {number} 0..1
 */
function textSimilarityWithBonus(a, b) {
  const normA = normalize(a)
  const normB = normalize(b)
  if (!normA || !normB) return 0
  if (normA === normB) return 1

  const tokensA = tokenize(normA)
  const tokensB = tokenize(normB)
  const jaccard = jaccardSimilarity(tokensA, tokensB)

  // Substring bonus or full token-subset containment bonus (e.g. "black earbuds" vs "black wireless earbuds")
  const hasSubstring = normA.includes(normB) || normB.includes(normA)
  const setA = new Set(tokensA)
  const setB = new Set(tokensB)
  const [smaller, larger] = setA.size <= setB.size ? [setA, setB] : [setB, setA]
  const allTokensContained = smaller.size > 0 && [...smaller].every((t) => larger.has(t))

  const bonus = hasSubstring ? 0.35 : allTokensContained ? 0.35 : 0
  return Math.min(1, jaccard + bonus)
}

function exactInsensitiveMatch(a, b) {
  const normA = normalize(a)
  const normB = normalize(b)
  if (!normA || !normB) return 0
  return normA === normB ? 1 : 0
}

/**
 * Maps numeric match score (0..100) to confidence label.
 * @param {number} score
 * @returns {'High'|'Medium'|'Low'|null}
 */
export function getMatchConfidence(score) {
  if (score >= 70) return 'High'
  if (score >= 40) return 'Medium'
  if (score >= 20) return 'Low'
  return null
}

/**
 * Pure matching scorer for a (lost, found) item pair. Never accesses DB or `hidden_details`.
 * Weights: title/name 30%, category 25%, colour 15%, description 20%, location 10%.
 *
 * @param {object} lost
 * @param {object} found
 * @returns {{ score: number, confidence: 'High'|'Medium'|'Low'|null, breakdown: object }}
 */
export function scoreMatch(lost, found) {
  if (!lost || !found) {
    return { score: 0, confidence: null, breakdown: { title: 0, category: 0, colour: 0, description: 0, location: 0 } }
  }

  const titleSim = textSimilarityWithBonus(lost.title ?? lost.name, found.title ?? found.name)
  const categorySim = exactInsensitiveMatch(lost.category, found.category)
  const colourSim = exactInsensitiveMatch(lost.colour ?? lost.color, found.colour ?? found.color)
  const descSim = textSimilarityWithBonus(lost.description, found.description)
  const locSim = jaccardSimilarity(tokenize(lost.location), tokenize(found.location))

  const breakdown = {
    title: Math.round(titleSim * 30),
    category: Math.round(categorySim * 25),
    colour: Math.round(colourSim * 15),
    description: Math.round(descSim * 20),
    location: Math.round(locSim * 10),
  }

  const score = Math.min(
    100,
    breakdown.title + breakdown.category + breakdown.colour + breakdown.description + breakdown.location
  )

  return {
    score,
    confidence: getMatchConfidence(score),
    breakdown,
  }
}

/**
 * Finds and ranks compatible FOUND matches for a LOST item.
 * Excludes self-matches, same-type items, items in RETURNED/DISPOSED/TRANSFERRED/CLAIMED,
 * and scores below 20. Strips `hidden_details` if present on input objects.
 *
 * @param {object} lostItem
 * @param {object[]} foundItems
 * @returns {Array<{ item: object, score: number, confidence: 'High'|'Medium'|'Low', breakdown: object }>}
 */
export function findMatches(lostItem, foundItems = []) {
  if (!lostItem || !Array.isArray(foundItems)) return []

  const results = []
  for (const candidate of foundItems) {
    if (!candidate) continue
    if (lostItem.id && candidate.id && candidate.id === lostItem.id) continue
    const candidateType = normalizeEnum(candidate.type, ITEM_TYPES)
    const lostType = normalizeEnum(lostItem.type, ITEM_TYPES)

    if (lostType && candidateType && candidateType === lostType) continue
    if (candidateType && candidateType !== ITEM_TYPES.FOUND) continue
    const normalizedStatus = normalizeEnum(candidate.status, ITEM_STATUSES)
    const rawStatus = String(candidate.status ?? '').trim().toLowerCase()
    if (
      (normalizedStatus && EXCLUDED_STATUSES.has(normalizedStatus)) ||
      EXCLUDED_STATUSES.has(rawStatus)
    ) {
      continue
    }

    const { score, confidence, breakdown } = scoreMatch(lostItem, candidate)
    if (score < 20 || !confidence) continue

    const {
      [ITEM_COLUMNS.PRIVATE_DETAILS]: _secret,
      private_details: _legacySecret,
      active_claim_id: _ac,
      pre_claim_status: _pcs,
      ...safeItem
    } = candidate
    results.push({
      item: safeItem,
      score,
      confidence,
      breakdown,
    })
  }

  results.sort((a, b) => b.score - a.score)
  return results
}

export default { scoreMatch, findMatches, getMatchConfidence }
