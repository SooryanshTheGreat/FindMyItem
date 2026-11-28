/**
 * In-memory demo store — no Supabase, no network.
 *
 * Exposes the same call signatures the UI already uses from
 * `itemService.js` / `matchingService.js` and returns the same
 * `{ data, error, count? }` envelopes, so switching the backend is a no-op for
 * the components.
 *
 * Scoring is NOT reimplemented: `findMatchingCandidates` and the veto rules from
 * `src/utils/matchingAlgorithm.js` are used directly, so the demo shows the real
 * matching logic.
 *
 * Field names / enum values match the canonical `supabase/schema.sql`
 * (`created_by`, `lost`/`found`, `reported`/`in_custody`, ...).
 */

import {
  DEMO_ITEMS,
  DEMO_USER,
  DEMO_USER_ID,
} from './demoData.js'
import {
  ITEM_COLUMNS,
  ITEM_STATUSES,
  ITEM_TYPES,
  normalizeEnum,
} from '../utils/dbContract.js'
import {
  DEFAULT_MATCH_THRESHOLD,
  DEFAULT_MAX_DATE_DIFF_DAYS,
  findMatchingCandidates,
} from '../utils/matchingAlgorithm.js'

export { DEMO_USER, DEMO_USER_ID }

const ACTIVE_CANDIDATE_STATUSES = [ITEM_STATUSES.REPORTED, ITEM_STATUSES.IN_CUSTODY]

const VALID_SORT_COLUMNS = new Set([
  ITEM_COLUMNS.CREATED_AT,
  ITEM_COLUMNS.DATE_REPORTED,
  ITEM_COLUMNS.TITLE,
  ITEM_COLUMNS.STATUS,
  ITEM_COLUMNS.CATEGORY,
])

/** @type {Array<object>} */
let items = []
let sequence = 0

const PROFILE_NAMES = {
  [DEMO_USER_ID]: DEMO_USER.user_metadata.full_name,
}

function cloneItems() {
  return JSON.parse(JSON.stringify(DEMO_ITEMS))
}

/** Re-seed the store (used by tests and by the demo reset button). */
export function resetDemoStore() {
  items = cloneItems()
  sequence = 0
}

resetDemoStore()

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

function cleanString(value) {
  if (value === null || value === undefined) return null
  const trimmed = String(value).trim()
  return trimmed.length > 0 ? trimmed : null
}

/** Case-insensitive substring match, mirroring PostgREST `ilike`. */
function ilike(haystack, needle) {
  const value = cleanString(haystack)
  const term = cleanString(needle)
  if (!value || !term) return false
  return value.toLowerCase().includes(term.toLowerCase())
}

function toArray(value) {
  return Array.isArray(value) ? value : [value]
}

function profileFor(reporterId) {
  if (PROFILE_NAMES[reporterId]) return { full_name: PROFILE_NAMES[reporterId] }
  return { full_name: 'Campus member' }
}

/**
 * Public item shape (no `hidden_details`), plus the `profiles` embed the
 * detail page reads.
 */
function toPublicItem(item) {
  const { hidden_details: _private, ...publicFields } = item
  return { ...publicFields, profiles: profileFor(item.created_by) }
}

function notFound(id) {
  return {
    data: null,
    error: { message: `Item "${id}" not found.`, code: 'PGRST116' },
  }
}

function matchesFilters(item, filters) {
  if (filters.type) {
    const type = normalizeEnum(filters.type, ITEM_TYPES)
    if (!type) return false
    if (item.type !== type) return false
  }

  if (filters.status) {
    const wanted = toArray(filters.status)
      .map((status) => normalizeEnum(status, ITEM_STATUSES))
      .filter(Boolean)
    if (wanted.length > 0 && !wanted.includes(item.status)) return false
  }

  if (cleanString(filters.category) && !ilike(item.category, filters.category)) return false

  const colourFilter = cleanString(filters.color ?? filters.colour)
  if (colourFilter && !ilike(item.color, colourFilter)) return false

  if (cleanString(filters.brand) && !ilike(item.brand, filters.brand)) return false
  if (cleanString(filters.location) && !ilike(item.location, filters.location)) return false

  const reporterFilter = cleanString(filters.reporterId ?? filters.userId)
  if (reporterFilter && item.created_by !== reporterFilter) return false

  if (filters.dateFrom) {
    const from = new Date(filters.dateFrom)
    if (!Number.isNaN(from.getTime()) && new Date(item.date_lost_or_found) < from) return false
  }
  if (filters.dateTo) {
    const to = new Date(filters.dateTo)
    if (!Number.isNaN(to.getTime())) {
      // Treat a date-only upper bound as end of day, like the SQL path.
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(filters.dateTo).trim())) {
        to.setUTCHours(23, 59, 59, 999)
      }
      if (new Date(item.date_lost_or_found) > to) return false
    }
  }

  const search = cleanString(filters.search ?? filters.query)
  if (search) {
    const haystacks = [item.title, item.description, item.brand, item.location, item.category]
    if (!haystacks.some((value) => ilike(value, search))) return false
  }

  return true
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * @param {object} [filters] Same keys the real `getItems` accepts.
 * @returns {Promise<{ data: object[] | null, error: object | null, count: number }>}
 */
export async function getItems(filters = {}) {
  const filtered = items.filter((item) => matchesFilters(item, filters))

  const sortBy = VALID_SORT_COLUMNS.has(filters.sortBy) ? filters.sortBy : ITEM_COLUMNS.CREATED_AT
  const ascending = String(filters.sortOrder || 'desc').toLowerCase() === 'asc'
  const sorted = [...filtered].sort((a, b) => {
    const aValue = a[sortBy] ?? ''
    const bValue = b[sortBy] ?? ''
    if (aValue === bValue) return 0
    const comparison = aValue < bValue ? -1 : 1
    return ascending ? comparison : -comparison
  })

  const limit = Number.isInteger(filters.limit) && filters.limit > 0
    ? filters.limit
    : (Number.isInteger(filters.pageSize) && filters.pageSize > 0 ? filters.pageSize : null)

  let paged = sorted
  if (limit) {
    const page = Number.isInteger(filters.page) && filters.page > 0 ? filters.page : 1
    const offset = Number.isInteger(filters.offset) && filters.offset >= 0
      ? filters.offset
      : (page - 1) * limit
    paged = sorted.slice(offset, offset + limit)
  }

  return { data: paged.map(toPublicItem), error: null, count: filtered.length }
}

/**
 * @param {string} id
 * @returns {Promise<{ data: object | null, error: object | null }>}
 */
export async function getItemById(id) {
  const safeId = cleanString(id)
  if (!safeId) return { data: null, error: { message: 'Item ID is required.' } }

  const item = items.find((entry) => entry.id === safeId)
  if (!item) return notFound(safeId)
  return { data: toPublicItem(item), error: null }
}

/**
 * @param {string} itemId
 * @returns {Promise<{ data: object | null, error: object | null }>}
 */
export async function getItemPrivateDetails(itemId) {
  const safeId = cleanString(itemId)
  if (!safeId) return { data: null, error: { message: 'Item ID is required.' } }

  const item = items.find((entry) => entry.id === safeId)
  if (!item) return notFound(safeId)

  return {
    data: {
      id: item.id,
      created_by: item.created_by,
      hidden_details: item.hidden_details,
    },
    error: null,
  }
}

/**
 * @param {string} [userId]
 * @param {object} [filters]
 * @returns {Promise<{ data: object[] | null, error: object | null, count: number }>}
 */
export async function getMyItems(userId, filters = {}) {
  const resolvedUserId = cleanString(userId) || DEMO_USER_ID
  const result = await getItems({ ...filters, reporterId: resolvedUserId })
  // Own reports include `hidden_details`, like the real owner query.
  const ids = new Set(items.filter((item) => item.created_by === resolvedUserId).map((i) => i.id))
  return {
    ...result,
    data: (result.data || []).map((item) => (
      ids.has(item.id)
        ? { ...item, hidden_details: items.find((row) => row.id === item.id)?.hidden_details ?? null }
        : item
    )),
  }
}

export const searchItems = (queryText, filters = {}) => getItems({ ...filters, search: queryText })
export const getLostItems = (filters = {}) => getItems({ ...filters, type: ITEM_TYPES.LOST })
export const getFoundItems = (filters = {}) => getItems({ ...filters, type: ITEM_TYPES.FOUND })

/* -------------------------------------------------------------------------- */
/* Image "upload"                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Demo replacement for `uploadItemImage`: the chosen file is kept as a local
 * object URL instead of being written to Supabase Storage.
 *
 * @param {File|Blob} file
 * @param {object} [options]
 * @returns {Promise<{ data: object | null, error: object | null }>}
 */
export async function uploadItemImage(file, options = {}) {
  if (!file || typeof file !== 'object') {
    return { data: null, error: { message: 'No image file provided.' } }
  }

  const canCreateObjectUrl =
    typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'

  const url = canCreateObjectUrl ? URL.createObjectURL(file) : null
  if (!url) {
    return {
      data: null,
      error: { message: 'This environment cannot create a local preview URL.' },
    }
  }

  const owner = cleanString(options.userId) || DEMO_USER_ID
  return {
    data: {
      path: `demo/${owner}/${file.name || 'image'}`,
      bucket: 'demo',
      publicUrl: url,
      url,
    },
    error: null,
  }
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                      */
/* -------------------------------------------------------------------------- */

function resolveOptions(reporterIdOrOptions) {
  if (typeof reporterIdOrOptions === 'string') return { reporterId: reporterIdOrOptions }
  return reporterIdOrOptions || {}
}

/**
 * Create an item report in the demo store.
 *
 * @param {object} itemData
 * @param {string|object} [reporterIdOrOptions]
 * @returns {Promise<{ data: object | null, error: object | null }>}
 */
export async function createItem(itemData = {}, reporterIdOrOptions = {}) {
  const options = resolveOptions(reporterIdOrOptions)

  const type = normalizeEnum(itemData.type, ITEM_TYPES)
  if (!type) {
    return {
      data: null,
      error: { message: 'Item type is required and must be either "LOST" or "FOUND".' },
    }
  }

  const title = cleanString(itemData.title)
  if (!title || title.length < 2) {
    return {
      data: null,
      error: { message: 'Item title is required and must be at least 2 characters.' },
    }
  }

  const category = cleanString(itemData.category)
  if (!category) {
    return { data: null, error: { message: 'Item category is required.' } }
  }

  const reporterId =
    cleanString(options.reporterId) ||
    cleanString(itemData.created_by) ||
    DEMO_USER_ID

  let imageUrl = cleanString(itemData.photo_url)
  const imageFile = options.imageFile || itemData.imageFile || itemData.file
  if (imageFile) {
    const upload = await uploadItemImage(imageFile, { userId: reporterId })
    if (upload.error) return { data: null, error: upload.error }
    imageUrl = upload.data.publicUrl
  }

  const rawDate = itemData.date_lost_or_found ?? itemData.incident_date ?? itemData.date
  const parsedDate = rawDate ? new Date(rawDate) : new Date()
  const now = new Date().toISOString()

  sequence += 1
  const created = {
    id: `demo-${type.toLowerCase()}-${String(900 + sequence)}`,
    type,
    category,
    title,
    description: cleanString(itemData.description),
    color: cleanString(itemData.color ?? itemData.colour),
    brand: cleanString(itemData.brand),
    date_lost_or_found: Number.isNaN(parsedDate.getTime()) ? now : parsedDate.toISOString(),
    location: cleanString(itemData.location),
    photo_url: imageUrl,
    created_by: reporterId,
    status: ITEM_STATUSES.REPORTED,
    hidden_details: cleanString(itemData.hidden_details),
    tag_number: null,
    shelf_location: null,
    created_at: now,
  }

  items = [created, ...items]
  return { data: toPublicItem(created), error: null }
}

export const reportLostItem = (itemData, reporterIdOrOptions = {}) =>
  createItem({ ...itemData, type: ITEM_TYPES.LOST }, reporterIdOrOptions)

export const reportFoundItem = (itemData, reporterIdOrOptions = {}) =>
  createItem({ ...itemData, type: ITEM_TYPES.FOUND }, reporterIdOrOptions)

/**
 * @param {string} id
 * @param {string} newStatus
 * @returns {Promise<{ data: object | null, error: object | null }>}
 */
export async function updateItemStatus(id, newStatus) {
  const safeId = cleanString(id)
  if (!safeId) return { data: null, error: { message: 'Item ID is required.' } }

  const status = normalizeEnum(newStatus, ITEM_STATUSES)
  if (!status) {
    return { data: null, error: { message: `Invalid item status "${newStatus}".` } }
  }

  const index = items.findIndex((entry) => entry.id === safeId)
  if (index === -1) return notFound(safeId)

  items[index] = { ...items[index], [ITEM_COLUMNS.STATUS]: status }
  return { data: toPublicItem(items[index]), error: null }
}

/* -------------------------------------------------------------------------- */
/* Matching (real algorithm)                                                   */
/* -------------------------------------------------------------------------- */

async function resolveTarget(itemOrId) {
  if (!itemOrId) {
    return { item: null, error: { message: 'An item object or item ID is required.' } }
  }
  if (typeof itemOrId === 'string') {
    const { data, error } = await getItemById(itemOrId)
    if (error || !data) return { item: null, error: error || notFound(itemOrId).error }
    return { item: data, error: null }
  }
  return { item: itemOrId, error: null }
}

/**
 * Find and rank matches for an item using the real matching algorithm.
 *
 * @param {string|object} itemOrId
 * @param {object} [options] Same options as `matchingService.findMatchesForItem`.
 * @returns {Promise<{ data: object[] | null, error: object | null, meta: object }>}
 */
export async function findMatchesForItem(itemOrId, options = {}) {
  const {
    threshold = DEFAULT_MATCH_THRESHOLD,
    includeAllCandidates = false,
    includeVetoed = includeAllCandidates,
    minScore = includeAllCandidates ? 0 : threshold,
    limit,
    includeClosed = false,
    includeClaimed = false,
    maxDateDiffDays = DEFAULT_MAX_DATE_DIFF_DAYS,
  } = options

  const { item: targetItem, error } = await resolveTarget(itemOrId)
  if (error || !targetItem) return { data: null, error: error || { message: 'Item not found.' }, meta: null }

  const targetType = normalizeEnum(targetItem.type, ITEM_TYPES)
  if (!targetType) {
    return {
      data: null,
      error: { message: 'Target item must specify type "LOST" or "FOUND".' },
      meta: null,
    }
  }

  const oppositeType = targetType === ITEM_TYPES.LOST ? ITEM_TYPES.FOUND : ITEM_TYPES.LOST
  const allowedStatuses = includeClaimed
    ? [...ACTIVE_CANDIDATE_STATUSES, ITEM_STATUSES.CLAIMED]
    : ACTIVE_CANDIDATE_STATUSES

  const candidates = items
    .filter((item) => item.type === oppositeType)
    .filter((item) => includeClosed || allowedStatuses.includes(item.status))

  const ranked = findMatchingCandidates(targetItem, candidates, {
    threshold,
    minScore,
    requireOppositeType: true,
    includeVetoed,
    limit,
    maxDateDiffDays,
  })

  return {
    data: ranked,
    error: null,
    meta: {
      targetItemId: targetItem.id || null,
      targetType,
      candidateCount: candidates.length,
      matchCount: ranked.length,
      threshold,
      // Nothing is persisted in demo mode; the UI only needs the flag.
      persisted: false,
    },
  }
}

/**
 * Demo mode never persists matches, so "generate" is the same in-memory search.
 */
export async function generateMatchesForItem(itemOrId, options = {}) {
  const result = await findMatchesForItem(itemOrId, options)
  if (result.meta) result.meta.persisted = false
  return result
}

/** Demo mode has no `matches` table. */
export async function getSavedMatchesForItem() {
  return { data: [], error: null, warning: 'Matches are not persisted in demo mode.' }
}

export const demoStore = {
  DEMO_USER,
  DEMO_USER_ID,
  resetDemoStore,
  getItems,
  getItemById,
  getMyItems,
  getItemPrivateDetails,
  getLostItems,
  getFoundItems,
  searchItems,
  uploadItemImage,
  createItem,
  reportLostItem,
  reportFoundItem,
  updateItemStatus,
  findMatchesForItem,
  generateMatchesForItem,
  getSavedMatchesForItem,
}

export default demoStore
