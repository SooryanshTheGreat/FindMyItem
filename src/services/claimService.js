import { enforceClaimRateLimit } from '../lib/rateLimiter.js'
import { supabaseAdmin } from '../lib/supabaseAdmin.js'
import { AUDIT_ACTIONS, createAuditLog } from './auditService.js'
import { enrichItemsWithReporter } from './reporterDisplay.js'
import {
  generateHandoverOtp,
  generateSecureOtp,
  getCurrentOtpHashVersion,
  getHandoverOtpTtlHours,
  hashHandoverOtp,
} from './handoverService.js'
import {
  ERROR_CODES,
  errorResponse,
  safeParseJson,
  successResponse,
  validateBoolean,
  validateEnum,
  validateStringLength,
  validateUuid,
  verifyUserRole,
} from './serviceUtils.js'

/**
 * Canonical claim lifecycle statuses.
 */
export const CLAIM_STATUSES = Object.freeze({
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  COMPLETED: 'completed',
  ADMIN_REVIEW: 'admin_review',
  EXPIRED: 'expired',
})

/**
 * Valid resolution actions for claims flagged in `ADMIN_REVIEW`.
 */
export const ADMIN_REVIEW_ACTIONS = Object.freeze({
  REISSUE_OTP: 'REISSUE_OTP',
  REJECT_AND_RELEASE: 'REJECT_AND_RELEASE',
})

/**
 * Terminal item statuses for which claims are strictly prohibited.
 */
const TERMINAL_ITEM_STATUSES = new Set(['transferred', 'disposed', 'returned', 'removed'])

/**
 * Non-claimable item statuses (terminal statuses plus already claimed items).
 */
const UNCLAIMABLE_ITEM_STATUSES = new Set([
  ...TERMINAL_ITEM_STATUSES,
  'claimed',
])

/**
 * Allowed status transitions on claims.
 */
const ALLOWED_CLAIM_TRANSITIONS = Object.freeze({
  [CLAIM_STATUSES.PENDING]: [CLAIM_STATUSES.APPROVED, CLAIM_STATUSES.REJECTED],
  [CLAIM_STATUSES.APPROVED]: [
    CLAIM_STATUSES.COMPLETED,
    CLAIM_STATUSES.REJECTED,
    CLAIM_STATUSES.ADMIN_REVIEW,
    CLAIM_STATUSES.PENDING,
    CLAIM_STATUSES.EXPIRED,
  ],
  [CLAIM_STATUSES.ADMIN_REVIEW]: [CLAIM_STATUSES.APPROVED, CLAIM_STATUSES.REJECTED],
  [CLAIM_STATUSES.REJECTED]: [],
  [CLAIM_STATUSES.COMPLETED]: [],
  [CLAIM_STATUSES.EXPIRED]: [],
})


function maskVerificationNotes(notes) {
  if (!notes) return '—'
  return '*** [Hidden Private Answer] ***'
}

/**
 * Documentary-evidence column names added by migration
 * `20261206030000_claim_documentary_evidence.sql`.
 * Kept as a constant so every claims query can opt in / out uniformly.
 */
const EVIDENCE_COLUMNS =
  'documentary_evidence_url, documentary_evidence_filename, documentary_evidence_size, documentary_evidence_mime_type'

/**
 * Returns true when a Supabase / Postgres error indicates that one of the
 * `documentary_evidence_*` columns is missing from the `claims` table
 * (i.e. the schema migration has not been applied yet).
 */
function isEvidenceColumnsMissing(err) {
  if (!err) return false
  const msg = String(err.message || err.msg || '')
  const code = err.code || err.postgres_code
  return (code === '42703' || /column.*does not exist/i.test(msg)) && /documentary_evidence/i.test(msg)
}

function normalizeText(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function scoreAnswerPair(expected, provided) {
  const normExpected = normalizeText(expected)
  const normProvided = normalizeText(provided)

  if (!normExpected || !normProvided) return 0
  if (normExpected === normProvided) return 100
  if (normProvided.includes(normExpected) || normExpected.includes(normProvided)) {
    return 85
  }

  const expectedTokens = new Set(normExpected.split(' ').filter(Boolean))
  const providedTokens = new Set(normProvided.split(' ').filter(Boolean))
  if (expectedTokens.size === 0 || providedTokens.size === 0) return 0

  let intersection = 0
  for (const token of expectedTokens) {
    if (providedTokens.has(token)) intersection += 1
  }

  const union = new Set([...expectedTokens, ...providedTokens]).size
  return Math.round((intersection / union) * 100)
}

/**
 * Evaluates claimant answers against the item's hidden `private_details`.
 * Supports structured question arrays (`[{ question, answer }]`), key-value maps,
 * or raw free-text private descriptions.
 *
 * @param {unknown} storedPrivateDetails - Hidden details stored on the found item.
 * @param {unknown} claimantAnswers - Answers submitted by the claimant.
 * @returns {{ matchScore: number, matchedCount: number, totalChecks: number, details: object[], requiresManualReview: boolean }}
 */
export function evaluateOwnershipAnswers(storedPrivateDetails, claimantAnswers) {
  const expected = safeParseJson(storedPrivateDetails)
  const provided = safeParseJson(claimantAnswers)

  if (!expected) {
    return {
      matchScore: 0,
      matchedCount: 0,
      totalChecks: 0,
      details: [],
      requiresManualReview: true,
    }
  }

  const comparisons = []

  if (Array.isArray(expected)) {
    const providedList = Array.isArray(provided) ? provided : []
    expected.forEach((entry, idx) => {
      const question = entry?.question || entry?.prompt || `Detail ${idx + 1}`
      const expectedAnswer = entry?.answer ?? entry?.expectedAnswer ?? entry
      let providedAnswer = ''

      if (Array.isArray(providedList)) {
        const matchedObj =
          providedList.find((p) => p?.question && entry?.question && p.question === entry.question) ||
          providedList[idx]
        providedAnswer =
          typeof matchedObj === 'object' && matchedObj !== null
            ? matchedObj.answer ?? ''
            : String(matchedObj ?? '')
      } else if (provided && typeof provided === 'object') {
        providedAnswer = provided[question] ?? provided[entry?.id] ?? ''
      }

      const score = scoreAnswerPair(expectedAnswer, providedAnswer)
      comparisons.push({
        question,
        expected: expectedAnswer,
        provided: providedAnswer,
        score,
        matched: score >= 60,
      })
    })
  } else if (expected && typeof expected === 'object') {
    const expectedEntries = Object.entries(expected)
    for (const [key, expectedVal] of expectedEntries) {
      const providedVal =
        provided && typeof provided === 'object' && !Array.isArray(provided)
          ? provided[key] ?? ''
          : typeof provided === 'string'
            ? provided
            : ''
      const score = scoreAnswerPair(expectedVal, providedVal)
      comparisons.push({
        question: key,
        expected: expectedVal,
        provided: providedVal,
        score,
        matched: score >= 60,
      })
    }
  } else {
    const providedText =
      typeof provided === 'string'
        ? provided
        : provided && typeof provided === 'object'
          ? Object.values(provided).join(' ')
          : String(provided ?? '')

    const score = scoreAnswerPair(String(expected), providedText)
    comparisons.push({
      question: 'Hidden identifying details',
      expected: String(expected),
      provided: providedText,
      score,
      matched: score >= 60,
    })
  }

  const totalChecks = comparisons.length
  const matchedCount = comparisons.filter((c) => c.matched).length
  const matchScore =
    totalChecks > 0
      ? Math.round(comparisons.reduce((sum, c) => sum + c.score, 0) / totalChecks)
      : 0

  return {
    matchScore,
    matchedCount,
    totalChecks,
    details: comparisons,
    requiresManualReview: matchScore < 80,
  }
}

/**
 * Retrieves safe ownership verification question prompts for a found item
 * WITHOUT exposing the hidden expected answers to the claimant.
 *
 * @param {string} itemId - UUID of the found item.
 * @returns {Promise<{ success: boolean, data?: { itemId: string, questions: object[] }, error?: string, code?: string }>} Standardized service response.
 */
export async function getOwnershipQuestions(itemId) {
  try {
    const itemCheck = validateUuid(itemId, 'itemId')
    if (!itemCheck.valid) return errorResponse(itemCheck.error, itemCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const { data: item, error } = await supabaseAdmin
      .from('items')
      .select('id, type, status, hidden_details')
      .eq('id', itemCheck.value)
      .single()

    if (error || !item) {
      return errorResponse(error || 'Item not found.', 'Item not found.', ERROR_CODES.NOT_FOUND)
    }

    if (item.type !== 'found') {
      return errorResponse(
        'Ownership questions are only applicable to FOUND items.',
        'Ownership questions are only applicable to FOUND items.',
        ERROR_CODES.VALIDATION_ERROR
      )
    }

    const parsed = safeParseJson(item.hidden_details)
    let questions = []

    if (Array.isArray(parsed)) {
      questions = parsed.map((entry, index) => ({
        id: entry?.id || `q_${index + 1}`,
        question: entry?.question || entry?.prompt || `Provide hidden detail #${index + 1}`,
      }))
    } else if (parsed && typeof parsed === 'object') {
      questions = Object.keys(parsed).map((key, index) => ({
        id: `q_${index + 1}`,
        key,
        question: `Describe the item's ${key.replace(/_/g, ' ')}`,
      }))
    } else {
      questions = [
        {
          id: 'q_1',
          question:
            'Provide specific hidden or distinguishing details only the true owner would know (e.g., wallpaper, sticker, engraved text, contents).',
        },
      ]
    }

    return successResponse({ itemId: item.id, questions })
  } catch (err) {
    return errorResponse(err, 'Unexpected error while loading ownership questions.')
  }
}

/**
 * Submits a new ownership claim for a specific found item, including answers
 * to private ownership questions.
 *
 * Protections:
 * - Redis rate limiting per user and per item (fails open if Redis is down).
 * - Strictly rejects items in `TRANSFERRED`, `DISPOSED`, `RETURNED`, or `CLAIMED`.
 * - DB-level partial unique index (`idx_claims_unique_active_claimant_item`) blocks concurrent duplicates,
 *   mapping Postgres error `23505` to a friendly `DUPLICATE_CLAIM` message.
 *
 * Caller must authenticate the user before passing `claimantId`.
 *
 * @param {object} params - Claim submission payload.
 * @param {string} params.itemId - UUID of the found item being claimed.
 * @param {string} params.claimantId - UUID of the user submitting the claim.
 * @param {string|object|object[]} params.answers - Claimant's answers to private ownership questions.
 * @param {string|null} [params.proofUrl=null] - Optional URL/reference to uploaded documentary proof.
 * @returns {Promise<{ success: boolean, data?: object, error?: string, code?: string }>} Standardized service response.
 */
export async function submitClaim({
  itemId,
  claimantId,
  answers,
  evidence = null,
}) {
  try {
    const itemCheck = validateUuid(itemId, 'itemId')
    if (!itemCheck.valid) return errorResponse(itemCheck.error, itemCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const claimantCheck = validateUuid(claimantId, 'claimantId')
    if (!claimantCheck.valid) return errorResponse(claimantCheck.error, claimantCheck.error, ERROR_CODES.VALIDATION_ERROR)



    const hasAnswers =
      answers !== undefined &&
      answers !== null &&
      (typeof answers === 'string'
        ? answers.trim().length > 0 && answers.trim().length <= 5000
        : Array.isArray(answers)
          ? answers.length > 0 && answers.length <= 50
          : typeof answers === 'object' && Object.keys(answers).length > 0 && Object.keys(answers).length <= 50)

    if (!hasAnswers) {
      return errorResponse(
        'Valid answers to private ownership questions are required.',
        'Valid answers to private ownership questions are required.',
        ERROR_CODES.VALIDATION_ERROR
      )
    }

    // Secondary Redis rate limit (fails open if Redis is unavailable)
    const rateLimit = await enforceClaimRateLimit(claimantCheck.value, itemCheck.value)
    if (!rateLimit.allowed) {
      return errorResponse(rateLimit.reason, rateLimit.reason, ERROR_CODES.RATE_LIMITED)
    }

    // 1. Validate item exists, is FOUND, is not reported by claimant (or proxy-linked claimant), and is active
    const { data: item, error: itemError } = await supabaseAdmin
      .from('items')
      .select('id, type, status, title, created_by, proxy_reporter_id')
      .eq('id', itemCheck.value)
      .single()

    if (itemError || !item) {
      return errorResponse(itemError || 'Target item not found.', 'Target item not found.', ERROR_CODES.NOT_FOUND)
    }

    if (item.type !== 'found') {
      return errorResponse(
        'Claims can only be submitted for FOUND items.',
        'Claims can only be submitted for FOUND items.',
        ERROR_CODES.VALIDATION_ERROR
      )
    }

    let isLinkedProxyOwner = false
    if (item.proxy_reporter_id) {
      const { data: proxyRow } = await supabaseAdmin
        .from('proxy_reporters')
        .select('linked_profile_id')
        .eq('id', item.proxy_reporter_id)
        .maybeSingle()
      if (proxyRow?.linked_profile_id && proxyRow.linked_profile_id === claimantCheck.value) {
        isLinkedProxyOwner = true
      }
    }

    if ((item.created_by && item.created_by === claimantCheck.value) || isLinkedProxyOwner) {
      return errorResponse(
        'Reporters cannot claim items they submitted.',
        'You cannot claim an item you reported.',
        ERROR_CODES.UNAUTHORIZED
      )
    }

    if (TERMINAL_ITEM_STATUSES.has(item.status)) {
      return errorResponse(
        `Claims cannot be submitted for items with status '${item.status}'.`,
        `Claims cannot be submitted for items with status '${item.status}'.`,
        ERROR_CODES.INVALID_TRANSITION
      )
    }

    if (UNCLAIMABLE_ITEM_STATUSES.has(item.status)) {
      return errorResponse(
        `This item already has an approved claim and is no longer available (status: '${item.status}').`,
        'This item is no longer available for claiming.',
        ERROR_CODES.INVALID_TRANSITION
      )
    }

    if (item.status === 'reported') {
      return errorResponse(
        'Item is awaiting drop-off at the office and cannot be claimed yet.',
        'Item is awaiting drop-off at the office and cannot be claimed yet.',
        ERROR_CODES.INVALID_TRANSITION
      )
    }

    if (item.status !== 'in_stock' && item.status !== 'in_custody') {
      return errorResponse(
        `Claims are only allowed once the item is received at the office (status: '${item.status}').`,
        'This item is not yet available at the office for claiming.',
        ERROR_CODES.INVALID_TRANSITION
      )
    }

    // 2. Application-level duplicate check (DB partial unique index enforces atomically)
    const { data: existingClaim, error: duplicateError } = await supabaseAdmin
      .from('claims')
      .select('id, claim_status')
      .eq('item_id', itemCheck.value)
      .eq('claimant_id', claimantCheck.value)
      .in('claim_status', [
        CLAIM_STATUSES.PENDING,
        CLAIM_STATUSES.APPROVED,
        CLAIM_STATUSES.ADMIN_REVIEW,
      ])
      .maybeSingle()

    if (duplicateError) {
      return errorResponse(duplicateError, 'Failed to check for existing claims.', ERROR_CODES.DATABASE_ERROR)
    }

    if (existingClaim) {
      return errorResponse(
        `You already have an active (${existingClaim.claim_status}) claim for this item.`,
        'You already have an active claim for this item.',
        ERROR_CODES.DUPLICATE_CLAIM
      )
    }

    const serializedAnswers =
      typeof answers === 'string'
        ? answers.trim()
        : JSON.stringify(answers)

    if (serializedAnswers.length > 10000) {
      return errorResponse(
        'Submitted answers payload exceeds maximum allowed size.',
        'Submitted answers exceed maximum allowed size.',
        ERROR_CODES.VALIDATION_ERROR
      )
    }

    // 3. Insert claim (map DB unique constraint violation 23505 to friendly message)
    // Build insert payload: always include the base fields; only add evidence
    // fields when they are provided (so a claim without evidence still works
    // even if the columns don't exist yet in the schema).
    const insertPayload = {
      item_id: itemCheck.value,
      claimant_id: claimantCheck.value,
      claim_status: CLAIM_STATUSES.PENDING,
      verification_notes: serializedAnswers,
    }
    if (evidence?.url || evidence?.filename || evidence?.size || evidence?.mimeType) {
      insertPayload.documentary_evidence_url = evidence?.url || null
      insertPayload.documentary_evidence_filename = evidence?.filename || null
      insertPayload.documentary_evidence_size = evidence?.size || null
      insertPayload.documentary_evidence_mime_type = evidence?.mimeType || null
    }

    const { data: claim, error: insertError } = await supabaseAdmin
      .from('claims')
      .insert(insertPayload)
      .select()
      .single()

    if (insertError) {
      if (insertError.code === '23505') {
        return errorResponse(
          'You already have an active claim for this item.',
          'You already have an active claim for this item.',
          ERROR_CODES.DUPLICATE_CLAIM
        )
      }
      if (insertError.message && insertError.message.includes('In a hurry? Visit the campus desk.')) {
        return errorResponse(insertError.message, insertError.message, ERROR_CODES.RATE_LIMITED)
      }
      // If the insert failed because the documentary-evidence columns do not
      // exist yet (migration not applied) AND evidence was supplied, return a
      // clear, actionable error instead of a generic database failure.
      if (insertPayload.documentary_evidence_url !== undefined && isEvidenceColumnsMissing(insertError)) {
        return errorResponse(
          'Documentary evidence upload is not yet available on this deployment. ' +
            'The database schema migration (20261206030000_claim_documentary_evidence.sql) ' +
            'has not been applied. Please apply the migration and try again.',
          'Documentary evidence schema not yet available. Migration required.',
          ERROR_CODES.DATABASE_ERROR
        )
      }
      return errorResponse(insertError, 'Failed to submit claim.', ERROR_CODES.DATABASE_ERROR)
    }

    // 4. Audit log: `claim_submitted` is recorded atomically by the
    // `claims_audit_submitted` database trigger on INSERT into `public.claims`.

    return successResponse(claim, 'Claim submitted and queued for verification.')
  } catch (err) {
    return errorResponse(err, 'Unexpected error while submitting claim.')
  }
}

/**
 * Evaluates a claim's private ownership answers against the item's stored `private_details`
 * for review by an Admin or Custodian.
 *
 * @param {string} claimId - UUID of the claim to evaluate.
 * @param {string} reviewerId - UUID of the Admin or Custodian requesting validation.
 * @returns {Promise<{ success: boolean, data?: object, error?: string, code?: string }>} Standardized service response.
 */
export async function validateOwnershipAnswers(claimId, reviewerId) {
  try {
    const claimCheck = validateUuid(claimId, 'claimId')
    if (!claimCheck.valid) return errorResponse(claimCheck.error, claimCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const authCheck = await verifyUserRole(reviewerId, ['ADMIN', 'CUSTODIAN'])
    if (!authCheck.authorized) return errorResponse(authCheck.error, authCheck.error, ERROR_CODES.UNAUTHORIZED)

    const baseSelect = `
        id, item_id, claimant_id, claim_status, verification_notes,
        item:items!item_id (id, title, category, hidden_details)
      `
    const fullSelect = `
        id, item_id, claimant_id, claim_status, verification_notes,
        ${EVIDENCE_COLUMNS},
        item:items!item_id (id, title, category, hidden_details)
      `

    function buildQuery(select) {
      return supabaseAdmin.from('claims').select(select).eq('id', claimCheck.value).single()
    }

    let { data: claim, error: claimError } = await buildQuery(fullSelect)
    if (claimError && isEvidenceColumnsMissing(claimError)) {
      console.warn('[validateOwnershipAnswers] Evidence columns not yet in schema; falling back to base select.')
      ;({ data: claim, error: claimError } = await buildQuery(baseSelect))
    }

    if (claimError || !claim) {
      return errorResponse(claimError || 'Claim not found.', 'Claim not found.', ERROR_CODES.NOT_FOUND)
    }

    const parsedAnswers = safeParseJson(claim.verification_notes)
    const answerPayload =
      parsedAnswers &&
      typeof parsedAnswers === 'object' &&
      !Array.isArray(parsedAnswers) &&
      'answers' in parsedAnswers
        ? parsedAnswers.answers
        : parsedAnswers

    const evaluation = evaluateOwnershipAnswers(claim.item?.hidden_details, answerPayload)

    // Strip raw expected/provided answers from evaluation details before returning
    // to the API. The admin frontend must only see match/mismatch results,
    // never the actual secret answers.
    const sanitizedDetails = evaluation.details.map(({ expected: _expected, provided: _provided, ...rest }) => rest)

    return successResponse({
      claimId: claim.id,
      itemId: claim.item_id,
      evaluation: {
        ...evaluation,
        details: sanitizedDetails,
      },
    })
  } catch (err) {
    return errorResponse(err, 'Unexpected error while validating ownership answers.')
  }
}

/**
 * Retrieves a single claim by ID along with item summary and claimant profile.
 * Never exposes `items.private_details`.
 *
 * @param {string} claimId - UUID of the claim.
 * @returns {Promise<{ success: boolean, data?: object, error?: string, code?: string }>} Standardized service response.
 */
export async function getClaimById(claimId) {
  try {
    const claimCheck = validateUuid(claimId, 'claimId')
    if (!claimCheck.valid) return errorResponse(claimCheck.error, claimCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const baseSelect = `
        id, item_id, claimant_id, claim_status, verification_notes, admin_remarks, created_at,
        claimant:profiles!claimant_id (id, full_name, email, role),
        item:items!item_id (id, title, category, status, shelf_location, tag_number)
      `
    const fullSelect = `
        id, item_id, claimant_id, claim_status, verification_notes, admin_remarks, created_at,
        ${EVIDENCE_COLUMNS},
        claimant:profiles!claimant_id (id, full_name, email, role),
        item:items!item_id (id, title, category, status, shelf_location, tag_number)
      `

    function buildQuery(select) {
      return supabaseAdmin.from('claims').select(select).eq('id', claimCheck.value).single()
    }

    let { data, error } = await buildQuery(fullSelect)
    if (error && isEvidenceColumnsMissing(error)) {
      console.warn('[getClaimById] Evidence columns not yet in schema; falling back to base select.')
      ;({ data, error } = await buildQuery(baseSelect))
    }

    if (error || !data) {
      return errorResponse(error || 'Claim not found.', 'Claim not found.', ERROR_CODES.NOT_FOUND)
    }

    data.verification_notes = maskVerificationNotes(data.verification_notes)
    return successResponse(data)
  } catch (err) {
    return errorResponse(err, 'Unexpected error while fetching claim.')
  }
}

/**
 * Retrieves all claims submitted for a specific found item.
 *
 * @param {string} itemId - UUID of the item.
 * @returns {Promise<{ success: boolean, data?: object[], error?: string, code?: string }>} Standardized service response.
 */
export async function getClaimsByItem(itemId) {
  try {
    const itemCheck = validateUuid(itemId, 'itemId')
    if (!itemCheck.valid) return errorResponse(itemCheck.error, itemCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const baseSelect = `
        id,
        item_id,
        claimant_id,
        claim_status,
        verification_notes,
        admin_remarks,
        created_at,
        claimant:profiles!claimant_id (id, full_name, email, role)
      `
    const fullSelect = `
        id,
        item_id,
        claimant_id,
        claim_status,
        verification_notes,
        admin_remarks,
        created_at,
        ${EVIDENCE_COLUMNS},
        claimant:profiles!claimant_id (id, full_name, email, role)
      `

    function buildQuery(select) {
      return supabaseAdmin
        .from('claims')
        .select(select)
        .eq('item_id', itemCheck.value)
        .order('created_at', { ascending: false })
    }

    let { data, error } = await buildQuery(fullSelect)
    if (error && isEvidenceColumnsMissing(error)) {
      console.warn('[getClaimsByItem] Evidence columns not yet in schema; falling back to base select.')
      ;({ data, error } = await buildQuery(baseSelect))
    }

    if (error) {
      return errorResponse(error, 'Failed to fetch claims for item.', ERROR_CODES.DATABASE_ERROR)
    }

    const sanitized = (data || []).map(c => ({ ...c, verification_notes: maskVerificationNotes(c.verification_notes) }));
    return successResponse(sanitized)
  } catch (err) {
    return errorResponse(err, 'Unexpected error while fetching item claims.')
  }
}

/**
 * Retrieves all claims submitted by a specific claimant.
 *
 * @param {string} claimantId - UUID of the user.
 * @returns {Promise<{ success: boolean, data?: object[], error?: string, code?: string }>} Standardized service response.
 */
export async function getClaimsByUser(claimantId) {
  try {
    const claimantCheck = validateUuid(claimantId, 'claimantId')
    if (!claimantCheck.valid) return errorResponse(claimantCheck.error, claimantCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const baseSelect = `
        id, item_id, claimant_id, claim_status, verification_notes, admin_remarks, created_at,
        item:items!item_id (id, title, category, status, photo_url, location)
      `
    const fullSelect = `
        id, item_id, claimant_id, claim_status, verification_notes, admin_remarks, created_at,
        ${EVIDENCE_COLUMNS},
        item:items!item_id (id, title, category, status, photo_url, location)
      `

    function buildQuery(select) {
      return supabaseAdmin
        .from('claims')
        .select(select)
        .eq('claimant_id', claimantCheck.value)
        .order('created_at', { ascending: false })
    }

    let { data, error } = await buildQuery(fullSelect)
    if (error && isEvidenceColumnsMissing(error)) {
      console.warn('[getClaimsByUser] Evidence columns not yet in schema; falling back to base select.')
      ;({ data, error } = await buildQuery(baseSelect))
    }

    if (error) {
      return errorResponse(error, 'Failed to fetch claims for user.', ERROR_CODES.DATABASE_ERROR)
    }

    const sanitized = (data || []).map(c => ({ ...c, verification_notes: maskVerificationNotes(c.verification_notes) }));
    return successResponse(sanitized)
  } catch (err) {
    return errorResponse(err, 'Unexpected error while fetching user claims.')
  }
}

/**
 * Retrieves pending (or `ADMIN_REVIEW`) claims queue for Admins and Custodians.
 *
 * @param {object} [options={}] - Optional filter and role check options.
 * @param {string} [options.reviewerId] - Optional UUID of the Admin/Custodian to verify role.
 * @param {boolean} [options.includeAdminReview=false] - Include claims escalated to ADMIN_REVIEW.
 * @param {number} [options.limit=50] - Maximum number of claims to return.
 * @returns {Promise<{ success: boolean, data?: object[], error?: string, code?: string }>} Standardized service response.
 */
export async function getPendingClaims({
  reviewerId = null,
  includeAdminReview = false,
  limit = 50,
} = {}) {
  try {
    if (reviewerId !== null && reviewerId !== undefined) {
      const authCheck = await verifyUserRole(reviewerId, ['ADMIN', 'CUSTODIAN'])
      if (!authCheck.authorized) return errorResponse(authCheck.error, authCheck.error, ERROR_CODES.UNAUTHORIZED)
    }

    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200)
    const targetStatuses = includeAdminReview
      ? [CLAIM_STATUSES.PENDING, CLAIM_STATUSES.ADMIN_REVIEW]
      : [CLAIM_STATUSES.PENDING]

    const baseSelect = `
        id, item_id, claimant_id, claim_status, verification_notes, admin_remarks, created_at,
        claimant:profiles!claimant_id (id, full_name, email, role),
        item:items!item_id (id, title, category, brand, color, status, shelf_location, tag_number)
      `
    const fullSelect = `
        id, item_id, claimant_id, claim_status, verification_notes, admin_remarks, created_at,
        ${EVIDENCE_COLUMNS},
        claimant:profiles!claimant_id (id, full_name, email, role),
        item:items!item_id (id, title, category, brand, color, status, shelf_location, tag_number)
      `

    function buildQuery(select) {
      return supabaseAdmin
        .from('claims')
        .select(select)
        .in('claim_status', targetStatuses)
        .order('created_at', { ascending: true })
        .limit(safeLimit)
    }

    let { data, error } = await buildQuery(fullSelect)
    if (error && isEvidenceColumnsMissing(error)) {
      console.warn('[getPendingClaims] Evidence columns not yet in schema; falling back to base select.')
      ;({ data, error } = await buildQuery(baseSelect))
    }

    if (error) {
      return errorResponse(error, 'Failed to fetch pending claims.', ERROR_CODES.DATABASE_ERROR)
    }

    const sanitized = (data || []).map(c => ({ ...c, verification_notes: maskVerificationNotes(c.verification_notes) }));
    return successResponse(sanitized)
  } catch (err) {
    return errorResponse(err, 'Unexpected error while fetching pending claims.')
  }
}

/**
 * Lists claims for Admins/Custodians with optional status filtering.
 *
 * @param {object} [options={}]
 * @param {string} options.reviewerId - UUID of the authenticated Admin or Custodian.
 * @param {string} [options.status] - Optional status filter from CLAIM_STATUSES.
 * @param {number} [options.limit=50] - Maximum claims to return.
 * @returns {Promise<{ success: boolean, data?: object[], error?: string, code?: string }>}
 */
export async function listClaims({ reviewerId, status = null, limit = 50 } = {}) {
  try {
    const authCheck = await verifyUserRole(reviewerId, ['ADMIN', 'CUSTODIAN'])
    if (!authCheck.authorized) return errorResponse(authCheck.error, authCheck.error, ERROR_CODES.UNAUTHORIZED)

    if (status) {
      const statusCheck = validateEnum(status, Object.values(CLAIM_STATUSES), 'status')
      if (!statusCheck.valid) return errorResponse(statusCheck.error, statusCheck.error, ERROR_CODES.VALIDATION_ERROR)
    }

    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200)

    // Build the select strings: try with evidence columns first; fall back to
    // the base select when the schema migration has not been applied yet.
    const claimantSelect = 'claimant:profiles!claimant_id (id, full_name, email, role)'
    const itemSelect =
      'item:items!item_id (id, title, category, brand, color, status, shelf_location, tag_number, created_by, logged_by_staff_id, proxy_reporter_id, reporter_student_id)'
    const baseSelect = `
        id, item_id, claimant_id, claim_status, verification_notes, admin_remarks, created_at,
        ${claimantSelect},
        ${itemSelect}
      `
    const fullSelect = `
        id, item_id, claimant_id, claim_status, verification_notes, admin_remarks, created_at,
        ${EVIDENCE_COLUMNS},
        ${claimantSelect},
        ${itemSelect}
      `

    function buildQuery(select) {
      let q = supabaseAdmin
        .from('claims')
        .select(select)
        .order('created_at', { ascending: false })
        .limit(safeLimit)
      if (status) q = q.eq('claim_status', status)
      return q
    }

    let { data, error } = await buildQuery(fullSelect)
    if (error && isEvidenceColumnsMissing(error)) {
      console.warn('[listClaims] Evidence columns not yet in schema; falling back to base select.')
      ;({ data, error } = await buildQuery(baseSelect))
    }
    if (error) {
      return errorResponse(error, 'Failed to list claims.', ERROR_CODES.DATABASE_ERROR)
    }

    const claims = data || []
    const itemList = claims.map((c) => c.item).filter(Boolean)
    const enrichedItems = await enrichItemsWithReporter(itemList, { isStaff: true })
    const itemById = new Map(enrichedItems.map((it) => [it.id, it]))

    const claimantIds = [...new Set(claims.map((c) => c.claimant_id).filter(Boolean))]
    const rejected30dCounts = {}
    if (claimantIds.length > 0) {
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
      const { data: rejectedRows } = await supabaseAdmin
        .from('claims')
        .select('claimant_id')
        .eq('claim_status', CLAIM_STATUSES.REJECTED)
        .in('claimant_id', claimantIds)
        .gte('created_at', thirtyDaysAgo)

      for (const row of rejectedRows || []) {
        rejected30dCounts[row.claimant_id] = (rejected30dCounts[row.claimant_id] || 0) + 1
      }
    }

    const enriched = claims.map((c) => ({
      ...c,
      item: c.item ? (itemById.get(c.item.id) || c.item) : null,
      claimant_rejected_30d: rejected30dCounts[c.claimant_id] || 0,
      verification_notes: maskVerificationNotes(c.verification_notes),
    }))

    return successResponse(enriched)
  } catch (err) {
    return errorResponse(err, 'Unexpected error while listing claims.')
  }
}

/**
 * Updates the status of a claim with transition validation and audit logging.
 * Claims in `ADMIN_REVIEW` can only be transitioned by an `ADMIN`.
 *
 * @param {object} params - Status update payload.
 * @param {string} params.claimId - UUID of the claim.
 * @param {string} params.newStatus - Target claim status.
 * @param {string} params.reviewerId - UUID of the Admin or Custodian updating the status.
 * @param {string} [params.adminRemarks=''] - Optional remarks explaining the update.
 * @returns {Promise<{ success: boolean, data?: object, error?: string, code?: string }>} Standardized service response.
 */
export async function updateClaimStatus({
  claimId,
  newStatus,
  reviewerId,
  adminRemarks = '',
}) {
  try {
    const claimCheck = validateUuid(claimId, 'claimId')
    if (!claimCheck.valid) return errorResponse(claimCheck.error, claimCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const statusCheck = validateEnum(newStatus, Object.values(CLAIM_STATUSES), 'newStatus')
    if (!statusCheck.valid) return errorResponse(statusCheck.error, statusCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const remarksCheck = validateStringLength(adminRemarks, { fieldName: 'adminRemarks', max: 1000 })
    if (!remarksCheck.valid) return errorResponse(remarksCheck.error, remarksCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const { data: existingClaim, error: fetchError } = await supabaseAdmin
      .from('claims')
      .select('id, item_id, claimant_id, status, admin_remarks')
      .eq('id', claimCheck.value)
      .single()

    if (fetchError || !existingClaim) {
      return errorResponse(fetchError || 'Claim not found.', 'Claim not found.', ERROR_CODES.NOT_FOUND)
    }

    const requiredRoles =
      existingClaim.status === CLAIM_STATUSES.ADMIN_REVIEW ? ['ADMIN'] : ['ADMIN', 'CUSTODIAN']
    const authCheck = await verifyUserRole(reviewerId, requiredRoles)
    if (!authCheck.authorized) return errorResponse(authCheck.error, authCheck.error, ERROR_CODES.UNAUTHORIZED)

    const allowedNext = ALLOWED_CLAIM_TRANSITIONS[existingClaim.status] || []
    if (!allowedNext.includes(statusCheck.value)) {
      return errorResponse(
        `Invalid claim status transition from '${existingClaim.status}' to '${statusCheck.value}'.`,
        'Invalid claim status transition.',
        ERROR_CODES.INVALID_TRANSITION
      )
    }

    const { data: updatedClaim, error: updateError } = await supabaseAdmin
      .from('claims')
      .update({
        status: statusCheck.value,
        admin_remarks: remarksCheck.value || existingClaim.admin_remarks,
      })
      .eq('id', claimCheck.value)
      .select()
      .single()

    if (updateError) {
      return errorResponse(updateError, 'Failed to update claim status.', ERROR_CODES.DATABASE_ERROR)
    }

    const actionMap = {
      [CLAIM_STATUSES.APPROVED]: AUDIT_ACTIONS.CLAIM_APPROVED,
      [CLAIM_STATUSES.REJECTED]: AUDIT_ACTIONS.CLAIM_REJECTED,
      [CLAIM_STATUSES.COMPLETED]: AUDIT_ACTIONS.CLAIM_COMPLETED,
      [CLAIM_STATUSES.ADMIN_REVIEW]: AUDIT_ACTIONS.CLAIM_FLAGGED_ADMIN_REVIEW,
    }

    await createAuditLog({
      actionType: actionMap[statusCheck.value] || AUDIT_ACTIONS.CLAIM_STATUS_UPDATED,
      userId: reviewerId,
      itemId: existingClaim.item_id,
      claimId: claimCheck.value,
      previousState: {
        status: existingClaim.status,
        admin_remarks: existingClaim.admin_remarks,
      },
      newState: {
        status: updatedClaim.status,
        admin_remarks: updatedClaim.admin_remarks,
      },
    })

    return successResponse(updatedClaim, `Claim status updated to ${statusCheck.value}.`)
  } catch (err) {
    return errorResponse(err, 'Unexpected error while updating claim status.')
  }
}

/**
 * Dev-only fallback approval workflow with compensating manual rollback.
 * Strictly gated behind `ALLOW_MANUAL_APPROVAL_FALLBACK=true` (never runs in production).
 */
async function approveClaimWithManualRollback({
  claim,
  reviewerId,
  adminRemarks,
  evaluation,
  autoGenerateOtp,
  rejectCompetingClaims,
}) {
  const previousClaimStatus = claim.status
  const previousClaimRemarks = claim.admin_remarks ?? null
  const previousItemStatus = claim.item?.status ?? null

  let claimUpdated = false
  let itemUpdated = false
  let competingSnapshot = []
  let competingUpdated = false
  let createdHandoverId = null

  const rollback = async (failureReason) => {
    const rollbackErrors = []

    if (createdHandoverId) {
      const { error } = await supabaseAdmin
        .from('handovers')
        .update({ status: 'SUPERSEDED' })
        .eq('id', createdHandoverId)
      if (error) rollbackErrors.push(`handovers rollback: ${error.message}`)
    }

    if (competingUpdated && competingSnapshot.length > 0) {
      for (const comp of competingSnapshot) {
        const { error } = await supabaseAdmin
          .from('claims')
          .update({ status: comp.status, admin_remarks: comp.admin_remarks })
          .eq('id', comp.id)
        if (error) rollbackErrors.push(`competing claim ${comp.id} rollback: ${error.message}`)
      }
    }

    if (itemUpdated && previousItemStatus) {
      const { error } = await supabaseAdmin
        .from('items')
        .update({ status: previousItemStatus })
        .eq('id', claim.item_id)
      if (error) rollbackErrors.push(`item rollback: ${error.message}`)
    }

    if (claimUpdated) {
      const { error } = await supabaseAdmin
        .from('claims')
        .update({ status: previousClaimStatus, admin_remarks: previousClaimRemarks })
        .eq('id', claim.id)
      if (error) rollbackErrors.push(`claim rollback: ${error.message}`)
    }

    if (rollbackErrors.length > 0) {
      console.error('[ManualApprovalRollbackFailed]', { failureReason, rollbackErrors })
      return errorResponse(
        'Claim approval failed and manual rollback encountered errors.',
        'Claim approval failed and rollback encountered errors.',
        ERROR_CODES.DATABASE_ERROR
      )
    }

    return errorResponse(failureReason, 'Claim approval failed and changes were rolled back.', ERROR_CODES.DATABASE_ERROR)
  }

  try {
    const { data: updatedClaim, error: claimUpdateError } = await supabaseAdmin
      .from('claims')
      .update({
        status: CLAIM_STATUSES.APPROVED,
        admin_remarks: adminRemarks.trim(),
      })
      .eq('id', claim.id)
      .eq('status', previousClaimStatus)
      .select()
      .single()

    if (claimUpdateError || !updatedClaim) {
      return errorResponse(
        claimUpdateError || 'Failed to approve claim.',
        'Failed to approve claim (concurrent modification or DB error).',
        ERROR_CODES.DATABASE_ERROR
      )
    }
    claimUpdated = true

    const { error: itemUpdateError } = await supabaseAdmin
      .from('items')
      .update({
        status: 'CLAIMED',
        pre_claim_status: previousItemStatus !== 'CLAIMED' ? previousItemStatus : undefined,
      })
      .eq('id', claim.item_id)

    if (itemUpdateError) {
      return rollback('Failed to update item status to CLAIMED.')
    }
    itemUpdated = true

    if (rejectCompetingClaims) {
      const { data: competingClaims, error: competingFetchError } = await supabaseAdmin
        .from('claims')
        .select('id, status, admin_remarks')
        .eq('item_id', claim.item_id)
        .in('status', [CLAIM_STATUSES.PENDING, CLAIM_STATUSES.ADMIN_REVIEW])
        .neq('id', claim.id)

      if (competingFetchError) {
        return rollback('Failed to query competing claims.')
      }

      if (competingClaims?.length) {
        competingSnapshot = competingClaims
        const autoRemark = 'Another claim was approved for this item.'

        const { error: competingUpdateError } = await supabaseAdmin
          .from('claims')
          .update({
            status: CLAIM_STATUSES.REJECTED,
            admin_remarks: autoRemark,
          })
          .in('id', competingClaims.map((c) => c.id))

        if (competingUpdateError) {
          return rollback('Failed to reject competing claims.')
        }
        competingUpdated = true
      }
    }

    let handover = null
    if (autoGenerateOtp) {
      const otpResult = await generateHandoverOtp({
        claimId: claim.id,
        generatedBy: reviewerId,
      })

      if (!otpResult.success) {
        return rollback(`Handover OTP generation failed: ${otpResult.error}`)
      }

      handover = otpResult.data
      createdHandoverId = handover?.handover?.id || null
    }

    const auditResult = await createAuditLog({
      actionType: AUDIT_ACTIONS.CLAIM_APPROVED,
      userId: reviewerId,
      itemId: claim.item_id,
      claimId: claim.id,
      previousState: {
        claim_status: previousClaimStatus,
        item_status: previousItemStatus,
      },
      newState: {
        claim_status: CLAIM_STATUSES.APPROVED,
        item_status: 'CLAIMED',
        admin_remarks: adminRemarks.trim(),
        answer_match_score: evaluation.matchScore,
      },
    })

    if (!auditResult.success) {
      return rollback('Audit log creation failed.')
    }

    if (competingUpdated && competingSnapshot.length > 0) {
      const autoRemark = 'Another claim was approved for this item.'
      await Promise.all(
        competingSnapshot.map((competing) =>
          createAuditLog({
            actionType: AUDIT_ACTIONS.CLAIM_REJECTED,
            userId: reviewerId,
            itemId: claim.item_id,
            claimId: competing.id,
            previousState: { status: competing.status },
            newState: {
              status: CLAIM_STATUSES.REJECTED,
              admin_remarks: autoRemark,
              superseded_by_claim_id: claim.id,
            },
          })
        )
      )
    }

    return successResponse(
      { claim: updatedClaim, evaluation, handover },
      'Claim approved and handover OTP issued (manual fallback).'
    )
  } catch (err) {
    return rollback(err?.message || 'Unexpected error during claim approval.')
  }
}

/**
 * Executes the Admin/Custodian ownership review workflow atomically:
 * 1. Validates inputs and verifies reviewer role (`ADMIN` required when claim is `ADMIN_REVIEW`).
 * 2. Evaluates private answers against `items.private_details`.
 * 3. On `REJECTED`, updates claim and records `CLAIM_REJECTED`.
 * 4. On `APPROVED`, invokes `approve_claim_atomically` RPC (even when `autoGenerateOtp` is `false`).
 *    Fails loudly if the RPC is missing unless `ALLOW_MANUAL_APPROVAL_FALLBACK=true` (dev only).
 *
 * Caller must authenticate the reviewer before passing `reviewerId`.
 *
 * @param {object} params - Review decision parameters.
 * @param {string} params.claimId - UUID of the claim under review.
 * @param {string} params.reviewerId - UUID of the Admin or Custodian reviewing the claim.
 * @param {'APPROVED'|'REJECTED'} params.decision - Approval or rejection decision.
 * @param {string} [params.adminRemarks=''] - Reviewer remarks (required when decision is 'REJECTED').
 * @param {boolean} [params.autoGenerateOtp=true] - Generate hashed handover OTP immediately upon approval.
 * @param {boolean} [params.rejectCompetingClaims=true] - Auto-reject competing PENDING/ADMIN_REVIEW claims on approval.
 * @returns {Promise<{ success: boolean, data?: { claim: object, evaluation: object, handover?: object|null }, error?: string, code?: string }>} Standardized service response.
 */
export async function reviewClaim({
  claimId,
  reviewerId,
  decision,
  adminRemarks = '',
  autoGenerateOtp = true,
  rejectCompetingClaims = true,
}) {
  try {
    const claimCheck = validateUuid(claimId, 'claimId')
    if (!claimCheck.valid) return errorResponse(claimCheck.error, claimCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const decisionCheck = validateEnum(
      decision,
      [CLAIM_STATUSES.APPROVED, CLAIM_STATUSES.REJECTED],
      'decision'
    )
    if (!decisionCheck.valid) return errorResponse(decisionCheck.error, decisionCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const remarksCheck = validateStringLength(adminRemarks, {
      fieldName: 'adminRemarks',
      min: decisionCheck.value === CLAIM_STATUSES.REJECTED ? 1 : 0,
      max: 1000,
      required: decisionCheck.value === CLAIM_STATUSES.REJECTED,
    })
    if (!remarksCheck.valid) return errorResponse(remarksCheck.error, remarksCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const otpFlagCheck = validateBoolean(autoGenerateOtp, 'autoGenerateOtp')
    if (!otpFlagCheck.valid) return errorResponse(otpFlagCheck.error, otpFlagCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const competingFlagCheck = validateBoolean(rejectCompetingClaims, 'rejectCompetingClaims')
    if (!competingFlagCheck.valid) return errorResponse(competingFlagCheck.error, competingFlagCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const { data: claim, error: claimError } = await supabaseAdmin
      .from('claims')
      .select(`
        id,
        item_id,
        claimant_id,
        claim_status,
        verification_notes,
        admin_remarks,
        item:items!item_id (id, status, hidden_details)
      `)
      .eq('id', claimCheck.value)
      .single()

    if (claimError || !claim) {
      return errorResponse(claimError || 'Claim not found.', 'Claim not found.', ERROR_CODES.NOT_FOUND)
    }

    if (![CLAIM_STATUSES.PENDING, CLAIM_STATUSES.ADMIN_REVIEW].includes(claim.claim_status)) {
      return errorResponse(
        `Only pending or admin_review claims can be reviewed (current: '${claim.claim_status}').`,
        'Claim cannot be reviewed in its current status.',
        ERROR_CODES.INVALID_TRANSITION
      )
    }

    const requiredRoles =
      claim.claim_status === CLAIM_STATUSES.ADMIN_REVIEW ? ['admin'] : ['admin', 'custodian']
    const authCheck = await verifyUserRole(reviewerId, requiredRoles)
    if (!authCheck.authorized) return errorResponse(authCheck.error, authCheck.error, ERROR_CODES.UNAUTHORIZED)

    if (
      decisionCheck.value === CLAIM_STATUSES.APPROVED &&
      TERMINAL_ITEM_STATUSES.has(claim.item?.status)
    ) {
      return errorResponse(
        `Cannot approve claim because item status is '${claim.item.status}'.`,
        'Item is in a terminal status and cannot be approved for claim.',
        ERROR_CODES.INVALID_TRANSITION
      )
    }

    const parsedAnswers = safeParseJson(claim.verification_notes)
    const answerPayload =
      parsedAnswers &&
      typeof parsedAnswers === 'object' &&
      !Array.isArray(parsedAnswers) &&
      'answers' in parsedAnswers
        ? parsedAnswers.answers
        : parsedAnswers

    const evaluation = evaluateOwnershipAnswers(claim.item?.hidden_details, answerPayload)

    if (decisionCheck.value === CLAIM_STATUSES.REJECTED) {
      const { data: updatedClaim, error: updateError } = await supabaseAdmin
        .from('claims')
        .update({
          claim_status: CLAIM_STATUSES.REJECTED,
          admin_remarks: remarksCheck.value,
          reviewed_by: reviewerId,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', claimCheck.value)
        .eq('claim_status', claim.claim_status)
        .select()
        .single()

      if (updateError || !updatedClaim) {
        return errorResponse(updateError || 'Failed to reject claim.', 'Failed to reject claim.', ERROR_CODES.DATABASE_ERROR)
      }

      await createAuditLog({
        actionType: AUDIT_ACTIONS.CLAIM_DECIDED,
        userId: reviewerId,
        itemId: claim.item_id,
        claimId: claim.id,
        entityType: 'claim',
        entityId: claim.id,
        details: {
          decision: CLAIM_STATUSES.REJECTED,
          item_id: claim.item_id,
          admin_remarks: remarksCheck.value,
          answer_match_score: evaluation.matchScore,
        },
      })

      return successResponse({ claim: updatedClaim, evaluation }, 'Claim rejected.')
    }

    // Approval path: ALWAYS invoke atomic PostgreSQL RPC (with or without OTP)
    let otp = null
    let otpHash = null
    let expiresAt = null
    const hashVersion = getCurrentOtpHashVersion()

    if (otpFlagCheck.value) {
      otp = generateSecureOtp(6)
      otpHash = hashHandoverOtp(otp, hashVersion)
      expiresAt = new Date(Date.now() + getHandoverOtpTtlHours() * 60 * 60 * 1000).toISOString()
    }

    const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc(
      'approve_claim_atomically',
      {
        p_claim_id: claimCheck.value,
        p_reviewer_id: reviewerId,
        p_admin_remarks: remarksCheck.value,
        p_handover_code_hash: otpHash,
        p_expires_at: expiresAt,
        p_answer_match_score: evaluation.matchScore,
        p_reject_competing: competingFlagCheck.value,
        p_hash_version: hashVersion,
      }
    )

    if (!rpcError && rpcData) {
      const handoverPayload =
        otpFlagCheck.value && rpcData.handover
          ? { handover: rpcData.handover, otp, expiresAt, hashVersion }
          : null

      return successResponse(
        {
          claim: rpcData.claim,
          evaluation,
          handover: handoverPayload,
        },
        otpFlagCheck.value
          ? 'Claim approved atomically and handover OTP issued.'
          : 'Claim approved atomically.'
      )
    }

    const isMissingRpc =
      rpcError?.code === 'PGRST202' ||
      /could not find the function|does not exist/i.test(rpcError?.message || '')

    const allowManualFallback =
      process.env.ALLOW_MANUAL_APPROVAL_FALLBACK === 'true' &&
      process.env.NODE_ENV !== 'production'

    if (isMissingRpc && allowManualFallback) {
      console.warn(
        '[ClaimService] approve_claim_atomically RPC not found; using dev-only manual rollback fallback.'
      )
      return approveClaimWithManualRollback({
        claim,
        reviewerId,
        adminRemarks: remarksCheck.value,
        evaluation,
        autoGenerateOtp: otpFlagCheck.value,
        rejectCompetingClaims: competingFlagCheck.value,
      })
    }

    if (isMissingRpc) {
      return errorResponse(
        'Atomic claim approval RPC (approve_claim_atomically) is not deployed. Run database migrations before approving claims.',
        'Atomic claim approval RPC is unavailable.',
        ERROR_CODES.RPC_UNAVAILABLE
      )
    }

    if (!rpcError && !rpcData) {
      return errorResponse(
        'Atomic claim approval RPC returned null data.',
        'Claim approval failed with an empty RPC response.',
        ERROR_CODES.RPC_UNAVAILABLE
      )
    }

    if (/already claimed|cannot be approved|terminal status/i.test(rpcError?.message || '')) {
      return errorResponse(rpcError, 'Claim cannot be approved in its current state.', ERROR_CODES.INVALID_TRANSITION)
    }

    if (/unauthorized/i.test(rpcError?.message || '')) {
      return errorResponse(rpcError, 'Unauthorized to approve this claim.', ERROR_CODES.UNAUTHORIZED)
    }

    return errorResponse(rpcError, 'Atomic claim approval failed.', ERROR_CODES.DATABASE_ERROR)
  } catch (err) {
    return errorResponse(err, 'Unexpected error while reviewing claim.')
  }
}

/**
 * Resolves a claim flagged in `ADMIN_REVIEW` via the atomic PostgreSQL RPC
 * `resolve_admin_review_claim` (ADMIN role only).
 *
 * Actions:
 * - `REISSUE_OTP`: Clears `ADMIN_REVIEW` back to `APPROVED`, supersedes old active handovers,
 *   and issues a fresh hashed handover OTP (returning plaintext `otp` once).
 * - `REJECT_AND_RELEASE`: Marks the claim `REJECTED` and restores the item from `CLAIMED`
 *   back to its pre-claim status (`IN_STOCK`).
 *
 * Caller must authenticate the Admin before passing `adminId`.
 *
 * @param {object} params - Resolution parameters.
 * @param {string} params.claimId - UUID of the claim in `ADMIN_REVIEW`.
 * @param {string} params.adminId - UUID of the authenticated Admin.
 * @param {'REISSUE_OTP'|'REJECT_AND_RELEASE'} params.action - Resolution action.
 * @param {string} [params.remarks=''] - Admin notes (required for `REJECT_AND_RELEASE`).
 * @returns {Promise<{ success: boolean, data?: object, error?: string, code?: string }>} Standardized service response.
 */
export async function resolveAdminReviewClaim({
  claimId,
  adminId,
  action,
  remarks = '',
}) {
  try {
    const claimCheck = validateUuid(claimId, 'claimId')
    if (!claimCheck.valid) return errorResponse(claimCheck.error, claimCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const actionCheck = validateEnum(action, Object.values(ADMIN_REVIEW_ACTIONS), 'action')
    if (!actionCheck.valid) return errorResponse(actionCheck.error, actionCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const remarksCheck = validateStringLength(remarks, {
      fieldName: 'remarks',
      min: actionCheck.value === ADMIN_REVIEW_ACTIONS.REJECT_AND_RELEASE ? 1 : 0,
      max: 1000,
      required: actionCheck.value === ADMIN_REVIEW_ACTIONS.REJECT_AND_RELEASE,
    })
    if (!remarksCheck.valid) return errorResponse(remarksCheck.error, remarksCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const authCheck = await verifyUserRole(adminId, ['ADMIN'])
    if (!authCheck.authorized) return errorResponse(authCheck.error, authCheck.error, ERROR_CODES.UNAUTHORIZED)

    let otp = null
    let otpHash = null
    let expiresAt = null
    const hashVersion = getCurrentOtpHashVersion()

    if (actionCheck.value === ADMIN_REVIEW_ACTIONS.REISSUE_OTP) {
      otp = generateSecureOtp(6)
      otpHash = hashHandoverOtp(otp, hashVersion)
      expiresAt = new Date(Date.now() + getHandoverOtpTtlHours() * 60 * 60 * 1000).toISOString()
    }

    const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc(
      'resolve_admin_review_claim',
      {
        p_claim_id: claimCheck.value,
        p_admin_id: adminId,
        p_action: actionCheck.value,
        p_remarks: remarksCheck.value,
        p_handover_code_hash: otpHash,
        p_expires_at: expiresAt,
        p_hash_version: hashVersion,
      }
    )

    if (rpcError) {
      const msg = rpcError.message || ''
      if (/not found/i.test(msg)) {
        return errorResponse(rpcError, 'Claim not found.', ERROR_CODES.NOT_FOUND)
      }
      if (/not in admin_review/i.test(msg)) {
        return errorResponse(rpcError, 'Claim is not in ADMIN_REVIEW status.', ERROR_CODES.INVALID_TRANSITION)
      }
      if (/unauthorized/i.test(msg)) {
        return errorResponse(rpcError, 'Only ADMIN users can resolve ADMIN_REVIEW claims.', ERROR_CODES.UNAUTHORIZED)
      }
      return errorResponse(rpcError, 'Failed to resolve ADMIN_REVIEW claim.', ERROR_CODES.DATABASE_ERROR)
    }

    if (!rpcData) {
      return errorResponse(
        'resolve_admin_review_claim RPC returned null data.',
        'Failed to resolve ADMIN_REVIEW claim.',
        ERROR_CODES.RPC_UNAVAILABLE
      )
    }

    const responseData =
      actionCheck.value === ADMIN_REVIEW_ACTIONS.REISSUE_OTP
        ? {
            action: rpcData.action,
            claim: rpcData.claim,
            item: rpcData.item,
            handover: {
              handover: rpcData.handover,
              otp,
              expiresAt,
              hashVersion,
            },
          }
        : {
            action: rpcData.action,
            claim: rpcData.claim,
            item: rpcData.item,
          }

    return successResponse(
      responseData,
      actionCheck.value === ADMIN_REVIEW_ACTIONS.REISSUE_OTP
        ? 'ADMIN_REVIEW cleared and new handover OTP issued.'
        : 'Claim rejected and item released back to inventory.'
    )
  } catch (err) {
    return errorResponse(err, 'Unexpected error while resolving ADMIN_REVIEW claim.')
  }
}

export const claimService = {
  CLAIM_STATUSES,
  ADMIN_REVIEW_ACTIONS,
  evaluateOwnershipAnswers,
  getOwnershipQuestions,
  submitClaim,
  validateOwnershipAnswers,
  getClaimById,
  getClaimsByItem,
  getClaimsByUser,
  getPendingClaims,
  listClaims,
  updateClaimStatus,
  reviewClaim,
  resolveAdminReviewClaim,
}

export default claimService
