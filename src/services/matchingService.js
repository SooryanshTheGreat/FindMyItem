import { supabase } from '../lib/supabase.js'
import {
  DEFAULT_MATCH_THRESHOLD,
  DEFAULT_MAX_DATE_DIFF_DAYS,
  calculateMatchScore,
  findMatchingCandidates,
} from '../utils/matchingAlgorithm.js'
import {
  ITEM_COLUMNS,
  MATCH_COLUMNS,
  MATCH_STATUSES,
  TABLES,
  normalizeEnum,
} from '../utils/dbContract.js'
import { DEMO_MODE } from '../demo/demoMode.js'
import * as demoStore from '../demo/demoStore.js'
import {
  ITEM_STATUSES,
  ITEM_TYPES,
  getItemById,
  normalizeItemType,
  toServiceError,
} from './itemService.js'

/**
 * Persisted match statuses are owned by `src/utils/dbContract.js` and
 * re-exported for existing call sites.
 */
export { MATCH_STATUSES }

/**
 * Columns required by `matchingAlgorithm.js` and `SuggestedMatchesList.jsx`
 * (strictly excludes `hidden_details` and unnecessary profile joins).
 */
export const MATCH_CANDIDATE_COLUMNS = [
  ITEM_COLUMNS.ID,
  ITEM_COLUMNS.TYPE,
  ITEM_COLUMNS.CATEGORY,
  ITEM_COLUMNS.TITLE,
  ITEM_COLUMNS.DESCRIPTION,
  ITEM_COLUMNS.COLOR,
  ITEM_COLUMNS.BRAND,
  ITEM_COLUMNS.DATE_REPORTED,
  ITEM_COLUMNS.LOCATION,
  ITEM_COLUMNS.STATUS,
  ITEM_COLUMNS.IMAGE_URL,
  ITEM_COLUMNS.CREATED_AT,
].join(', ')

const ACTIVE_CANDIDATE_STATUSES = [
  ITEM_STATUSES.REPORTED,
  ITEM_STATUSES.IN_CUSTODY,
]

/**
 * Resolve an item from either an item object or an item ID string.
 * @param {string|object} itemOrId
 * @returns {Promise<{ item: object | null, error: object | null }>}
 */
async function resolveTargetItem(itemOrId) {
  if (!itemOrId) {
    return { item: null, error: { message: 'An item object or item ID is required.' } }
  }

  if (typeof itemOrId === 'string') {
    const { data, error } = await getItemById(itemOrId)
    if (error || !data) {
      return {
        item: null,
        error: error || { message: `Item "${itemOrId}" not found.` },
      }
    }
    return { item: data, error: null }
  }

  if (typeof itemOrId === 'object') {
    return { item: itemOrId, error: null }
  }

  return { item: null, error: { message: 'Invalid item reference provided.' } }
}

/**
 * Build canonical `(lost_item_id, found_item_id)` pair for two matched items.
 * @param {object} targetItem
 * @param {object} candidateItem
 * @returns {{ lost_item_id: string, found_item_id: string } | null}
 */
function buildItemPair(targetItem, candidateItem) {
  if (!targetItem?.id || !candidateItem?.id) return null

  const targetType = normalizeItemType(targetItem.type)
  const candidateType = normalizeItemType(candidateItem.type)

  if (targetType === ITEM_TYPES.LOST && candidateType === ITEM_TYPES.FOUND) {
    return { lost_item_id: targetItem.id, found_item_id: candidateItem.id }
  }
  if (targetType === ITEM_TYPES.FOUND && candidateType === ITEM_TYPES.LOST) {
    return { lost_item_id: candidateItem.id, found_item_id: targetItem.id }
  }

  return null
}

/**
 * Determine whether a Supabase error indicates a missing table, missing column,
 * or RLS restriction that should degrade gracefully during optional persistence.
 * @param {object|null} error
 * @returns {boolean}
 */
function isGracefulSchemaOrRlsError(error) {
  if (!error) return false
  const code = String(error.code || '')
  const msg = String(error.message || '').toLowerCase()
  return (
    code === '42P01' || // undefined_table
    code === 'PGRST205' || // table not in schema cache
    code === '42501' || // insufficient_privilege / RLS
    msg.includes('row-level security') ||
    msg.includes('does not exist') ||
    msg.includes('schema cache')
  )
}

/**
 * Persist or upsert suggested matches into the Supabase `matches` table.
 * Handles schema variations (`score` vs `confidence_score`, optional `breakdown`,
 * missing unique constraint) and RLS/unprovisioned table errors gracefully.
 *
 * @param {object} targetItem - Source item (must include `id` and `type`)
 * @param {Array<object>} matches - Output entries from `findMatchingCandidates`
 * @param {object} [options]
 * @param {string} [options.status=MATCH_STATUSES.SUGGESTED]
 * @returns {Promise<{
 *   data: { persisted: boolean, count: number, records: object[], warning?: string } | null,
 *   error: object | null
 * }>}
 */
export async function saveSuggestedMatches(targetItem, matches = [], options = {}) {
  if (DEMO_MODE) {
    return {
      data: {
        persisted: false,
        count: 0,
        records: [],
        warning: 'Matches are not persisted in demo mode.',
      },
      error: null,
    }
  }

  const status = options.status || MATCH_STATUSES.SUGGESTED

  if (!targetItem?.id) {
    return {
      data: {
        persisted: false,
        count: 0,
        records: [],
        warning: 'Target item has no ID; skipping database persistence.',
      },
      error: null,
    }
  }

  const baseRows = []
  for (const match of matches) {
    const candidate = match.candidate || match.item
    const pair = buildItemPair(targetItem, candidate)
    if (!pair) continue

    baseRows.push({
      [MATCH_COLUMNS.LOST_ITEM_ID]: pair.lost_item_id,
      [MATCH_COLUMNS.FOUND_ITEM_ID]: pair.found_item_id,
      [MATCH_COLUMNS.SCORE]: match.totalScore,
      [MATCH_COLUMNS.STATUS]: status,
    })
  }

  if (baseRows.length === 0) {
    return {
      data: { persisted: true, count: 0, records: [] },
      error: null,
    }
  }

  // Canonical `matches` = (lost_item_id, found_item_id, confidence_score,
  // match_status). There is no unique constraint on the pair, so `upsert` is
  // unavailable; look the pair up first and update it, else insert.
  // NOTE: a unique index on (lost_item_id, found_item_id) is still required to
  // make this race-free — see the backend repair sprint report.
  const persistRow = async (row) => {
    const { data: existing, error: findError } = await supabase
      .from(TABLES.MATCHES)
      .select(MATCH_COLUMNS.ID)
      .eq(MATCH_COLUMNS.LOST_ITEM_ID, row[MATCH_COLUMNS.LOST_ITEM_ID])
      .eq(MATCH_COLUMNS.FOUND_ITEM_ID, row[MATCH_COLUMNS.FOUND_ITEM_ID])
      .maybeSingle()

    if (findError) return { data: null, error: findError }

    if (existing?.[MATCH_COLUMNS.ID]) {
      return supabase
        .from(TABLES.MATCHES)
        .update(row)
        .eq(MATCH_COLUMNS.ID, existing[MATCH_COLUMNS.ID])
        .select()
    }

    return supabase.from(TABLES.MATCHES).insert(row).select()
  }

  try {
    const saved = []
    let result = { data: saved, error: null }

    for (const row of baseRows) {
      const write = await persistRow(row)
      if (write.error) {
        result = { data: null, error: write.error }
        break
      }
      if (write.data) saved.push(...write.data)
    }

    if (result.error) {
      if (isGracefulSchemaOrRlsError(result.error)) {
        return {
          data: {
            persisted: false,
            count: 0,
            records: [],
            warning: result.error.message || 'Matches table unavailable or restricted by RLS.',
          },
          error: null,
        }
      }
      return {
        data: null,
        error: toServiceError(result.error, 'Failed to save suggested matches.'),
      }
    }

    const records = result.data || []
    return {
      data: {
        persisted: true,
        count: records.length,
        records,
      },
      error: null,
    }
  } catch (err) {
    return {
      data: {
        persisted: false,
        count: 0,
        records: [],
        warning: err?.message || 'Unable to persist suggested matches.',
      },
      error: null,
    }
  }
}

/**
 * Find, score, and rank opposite-type matches for a lost or found item.
 *
 * @param {string|object} itemOrId - Item ID or item object (`type` must be LOST or FOUND)
 * @param {object} [options]
 * @param {number} [options.threshold=DEFAULT_MATCH_THRESHOLD] - Minimum confidence score (0-100) to mark `isMatch: true`
 * @param {number} [options.minScore] - Minimum score included in returned list (defaults to `threshold`; pass `0` for all)
 * @param {boolean} [options.includeAllCandidates=false] - Alias for `minScore: 0`
 * @param {number} [options.limit] - Max matches to return
 * @param {number} [options.candidateLimit=200] - Max opposite-type candidates to fetch from Supabase
 * @param {boolean} [options.includeClosed=false] - Include RETURNED/DISPOSED items as candidates
 * @param {boolean} [options.includeClaimed=false] - Include CLAIMED items as candidates
 * @param {boolean} [options.includeVetoed] - Keep pairs blocked by a veto rule (diagnostics only; defaults to `includeAllCandidates`)
 * @param {number} [options.maxDateDiffDays=DEFAULT_MAX_DATE_DIFF_DAYS]
 * @param {boolean} [options.persist=false] - Persist qualifying matches (`isMatch === true`, which excludes vetoed pairs) into `matches` table
 * @returns {Promise<{
 *   data: Array<object> | null,
 *   error: object | null,
 *   meta?: {
 *     targetItemId: string|null,
 *     targetType: string,
 *     candidateCount: number,
 *     matchCount: number,
 *     threshold: number,
 *     persisted: boolean,
 *     persistWarning?: string
 *   }
 * }>}
 */
export async function findMatchesForItem(itemOrId, options = {}) {
  // Demo mode scores the seeded data with the same matching algorithm.
  if (DEMO_MODE) return demoStore.findMatchesForItem(itemOrId, options)

  const {
    threshold = DEFAULT_MATCH_THRESHOLD,
    includeAllCandidates = false,
    // Vetoed pairs are diagnostics, not suggestions. Only the diagnostics path
    // (getAllScoredCandidates -> includeAllCandidates) keeps them in the result.
    includeVetoed = includeAllCandidates,
    minScore = includeAllCandidates ? 0 : threshold,
    limit,
    candidateLimit = 500,
    includeClosed = false,
    includeClaimed = false,
    maxDateDiffDays = DEFAULT_MAX_DATE_DIFF_DAYS,
    persist = false,
  } = options

  const { item: targetItem, error: targetError } = await resolveTargetItem(itemOrId)
  if (targetError || !targetItem) {
    return { data: null, error: targetError }
  }

  const targetType = normalizeItemType(targetItem.type)
  if (!targetType) {
    return {
      data: null,
      error: { message: 'Target item must specify type "LOST" or "FOUND".' },
    }
  }

  const oppositeType = targetType === ITEM_TYPES.LOST ? ITEM_TYPES.FOUND : ITEM_TYPES.LOST

  const allowedStatuses = includeClaimed
    ? [...ACTIVE_CANDIDATE_STATUSES, ITEM_STATUSES.CLAIMED]
    : ACTIVE_CANDIDATE_STATUSES

  let candidates
  try {
    let query = supabase
      .from(TABLES.ITEMS)
      .select(MATCH_CANDIDATE_COLUMNS)
      .eq(ITEM_COLUMNS.TYPE, oppositeType)
      .order(ITEM_COLUMNS.CREATED_AT, { ascending: false })

    if (!includeClosed) {
      query = query.in(ITEM_COLUMNS.STATUS, allowedStatuses)
    }

    if (Number.isInteger(candidateLimit) && candidateLimit > 0) {
      query = query.range(0, candidateLimit - 1)
    }

    const { data, error: fetchError } = await query
    if (fetchError) {
      return { data: null, error: toServiceError(fetchError, 'Failed to fetch candidate items.') }
    }
    candidates = data || []
  } catch (err) {
    return { data: null, error: toServiceError(err, 'Unexpected error fetching candidate items.') }
  }

  const rankedMatches = findMatchingCandidates(targetItem, candidates || [], {
    threshold,
    minScore,
    requireOppositeType: true,
    includeVetoed,
    limit,
    maxDateDiffDays,
  })

  let persisted = false
  let persistWarning

  if (persist) {
    const qualifyingMatches = rankedMatches.filter((m) => m.isMatch)
    const persistResult = await saveSuggestedMatches(targetItem, qualifyingMatches)
    if (persistResult.error) {
      persistWarning = persistResult.error.message
    } else if (persistResult.data) {
      persisted = persistResult.data.persisted
      persistWarning = persistResult.data.warning
    }
  }

  return {
    data: rankedMatches,
    error: null,
    meta: {
      targetItemId: targetItem.id || null,
      targetType,
      candidateCount: (candidates || []).length,
      matchCount: rankedMatches.length,
      threshold,
      persisted,
      ...(persistWarning ? { persistWarning } : {}),
    },
  }
}

/**
 * Generate suggested matches for a newly created or selected item and persist
 * qualifying matches into the `matches` table when available.
 *
 * @param {string|object} itemOrId
 * @param {object} [options]
 * @returns {Promise<ReturnType<typeof findMatchesForItem>>}
 */
export async function generateMatchesForItem(itemOrId, options = {}) {
  if (DEMO_MODE) return demoStore.generateMatchesForItem(itemOrId, options)
  return findMatchesForItem(itemOrId, { ...options, persist: true })
}

/**
 * Retrieve all opposite-type candidates scored against the target item (including
 * low-score or category-mismatched candidates, ranked highest-confidence first).
 *
 * @param {string|object} itemOrId
 * @param {object} [options]
 * @returns {Promise<ReturnType<typeof findMatchesForItem>>}
 */
export async function getAllScoredCandidates(itemOrId, options = {}) {
  return findMatchesForItem(itemOrId, { ...options, minScore: 0, includeAllCandidates: true })
}

/**
 * Fetch previously persisted matches for an item from the `matches` table.
 * Gracefully returns an empty array if the `matches` table is not provisioned yet.
 *
 * @param {string} itemId
 * @param {object} [options]
 * @param {string} [options.status]
 * @returns {Promise<{ data: object[] | null, error: object | null, warning?: string }>}
 */
export async function getSavedMatchesForItem(itemId, options = {}) {
  if (DEMO_MODE) return demoStore.getSavedMatchesForItem(itemId, options)

  const safeId = typeof itemId === 'string' ? itemId.trim() : ''
  if (!safeId || /[,()]/.test(safeId)) {
    return { data: null, error: { message: 'A valid Item ID is required.' } }
  }

  try {
    let query = supabase
      .from(TABLES.MATCHES)
      .select(`
        id,
        lost_item_id,
        found_item_id,
        confidence_score,
        match_status,
        created_at,
        lost_item:items!${MATCH_COLUMNS.LOST_ITEM_ID} (${MATCH_CANDIDATE_COLUMNS}),
        found_item:items!${MATCH_COLUMNS.FOUND_ITEM_ID} (${MATCH_CANDIDATE_COLUMNS})
      `)
      .or(`${MATCH_COLUMNS.LOST_ITEM_ID}.eq.${safeId},${MATCH_COLUMNS.FOUND_ITEM_ID}.eq.${safeId}`)

    if (options.status) {
      query = query.eq(MATCH_COLUMNS.STATUS, normalizeEnum(options.status, MATCH_STATUSES))
    }

    let { data, error } = await query

    // Fallback to flat match columns if PostgREST relationship hint differs (PGRST200)
    if (error && error.code === 'PGRST200') {
      let fallbackQuery = supabase
        .from(TABLES.MATCHES)
        .select('id, lost_item_id, found_item_id, confidence_score, match_status, created_at')
        .or(`${MATCH_COLUMNS.LOST_ITEM_ID}.eq.${safeId},${MATCH_COLUMNS.FOUND_ITEM_ID}.eq.${safeId}`)
      if (options.status) {
        fallbackQuery = fallbackQuery.eq(MATCH_COLUMNS.STATUS, normalizeEnum(options.status, MATCH_STATUSES))
      }
      const fallbackResult = await fallbackQuery
      data = fallbackResult.data
      error = fallbackResult.error
    }

    if (error) {
      if (isGracefulSchemaOrRlsError(error)) {
        return {
          data: [],
          error: null,
          warning: error.message || 'Matches table unavailable or restricted by RLS.',
        }
      }
      return {
        data: null,
        error: toServiceError(error, 'Failed to fetch saved matches.'),
      }
    }

    const sorted = (data || []).sort((a, b) => {
      const scoreA = Number(a.score ?? a.confidence_score ?? 0)
      const scoreB = Number(b.score ?? b.confidence_score ?? 0)
      return scoreB - scoreA
    })

    return { data: sorted, error: null }
  } catch (err) {
    return {
      data: null,
      error: toServiceError(err, 'Unexpected error fetching saved matches.'),
    }
  }
}

/**
 * Update the status of a persisted match record (e.g. CONFIRMED or DISMISSED).
 *
 * @param {string} matchId
 * @param {string} status
 * @returns {Promise<{ data: object | null, error: object | null }>}
 */
export async function updateMatchStatus(matchId, status) {
  if (DEMO_MODE) {
    return { data: null, error: { message: 'Match status changes are disabled in demo mode.' } }
  }

  if (!matchId) {
    return { data: null, error: { message: 'Match ID is required.' } }
  }

  const normalizedStatus = normalizeEnum(status, MATCH_STATUSES) || ''
  if (!Object.values(MATCH_STATUSES).includes(normalizedStatus)) {
    return {
      data: null,
      error: {
        message: `Invalid match status "${status}". Expected one of: ${Object.values(MATCH_STATUSES).join(', ')}.`,
      },
    }
  }

  try {
    const { data, error } = await supabase
      .from(TABLES.MATCHES)
      .update({ [MATCH_COLUMNS.STATUS]: normalizedStatus })
      .eq(MATCH_COLUMNS.ID, matchId)
      .select()
      .single()

    if (error) {
      return {
        data: null,
        error: toServiceError(error, 'Failed to update match status.'),
      }
    }

    return { data, error: null }
  } catch (err) {
    return {
      data: null,
      error: toServiceError(err, 'Unexpected error updating match status.'),
    }
  }
}

/**
 * Directly score two item objects against each other without querying Supabase.
 *
 * @param {object} itemA
 * @param {object} itemB
 * @param {object} [options]
 * @returns {ReturnType<typeof calculateMatchScore>}
 */
export function scoreItemPair(itemA, itemB, options = {}) {
  return calculateMatchScore(itemA, itemB, options)
}

export const matchingService = {
  MATCH_STATUSES,
  MATCH_CANDIDATE_COLUMNS,
  DEFAULT_MATCH_THRESHOLD,
  findMatchesForItem,
  generateMatchesForItem,
  getAllScoredCandidates,
  saveSuggestedMatches,
  getSavedMatchesForItem,
  updateMatchStatus,
  scoreItemPair,
}

export default matchingService
