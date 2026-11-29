import crypto from 'node:crypto'
import { enforceOtpVerifyRateLimit } from '../lib/rateLimiter.js'
import { supabaseAdmin } from '../lib/supabaseAdmin.js'
import { AUDIT_ACTIONS, createAuditLog } from './auditService.js'
import {
  ERROR_CODES,
  errorResponse,
  successResponse,
  validateBoolean,
  validateStringLength,
  validateUuid,
  verifyUserRole,
} from './serviceUtils.js'

/**
 * Maximum consecutive failed OTP attempts before the handover OTP is locked
 * and the claim is escalated to `ADMIN_REVIEW`.
 */
export const MAX_OTP_ATTEMPTS = 3

/**
 * Current OTP HMAC hash version stored in `handovers.hash_version` for pepper rotation.
 */
export const DEFAULT_OTP_HASH_VERSION = 1

/**
 * Minimum required length for `HANDOVER_OTP_PEPPER` (validated at startup).
 */
export const MIN_OTP_PEPPER_LENGTH = 32

/**
 * Validates `HANDOVER_OTP_PEPPER` at module startup (fail fast).
 * @returns {string}
 */
function validateOtpPepperAtStartup() {
  const pepper = process.env.HANDOVER_OTP_PEPPER
  if (typeof pepper !== 'string' || pepper.length < MIN_OTP_PEPPER_LENGTH) {
    throw new Error(
      `Startup configuration error: HANDOVER_OTP_PEPPER must be set and at least ${MIN_OTP_PEPPER_LENGTH} characters long.`
    )
  }
  return pepper
}

// Fail fast at startup if HANDOVER_OTP_PEPPER is missing or too short
const STARTUP_OTP_PEPPER = validateOtpPepperAtStartup()

/**
 * Resolves configured OTP TTL in hours (`HANDOVER_OTP_TTL_HOURS`, default 48).
 * @returns {number}
 */
export function getHandoverOtpTtlHours() {
  const parsed = parseInt(process.env.HANDOVER_OTP_TTL_HOURS ?? '', 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 48
}

/**
 * Resolves configured active OTP hash version (`HANDOVER_OTP_HASH_VERSION`, default 1).
 * @returns {number}
 */
export function getCurrentOtpHashVersion() {
  const parsed = parseInt(process.env.HANDOVER_OTP_HASH_VERSION ?? '', 10)
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : DEFAULT_OTP_HASH_VERSION
}

/**
 * Resolves the pepper corresponding to a given `hashVersion` (supports rotation via
 * `HANDOVER_OTP_PEPPER_V<version>` with fallback to `HANDOVER_OTP_PEPPER`).
 *
 * @param {number} [hashVersion=getCurrentOtpHashVersion()]
 * @returns {string}
 */
export function getPepperForVersion(hashVersion = getCurrentOtpHashVersion()) {
  const versioned = process.env[`HANDOVER_OTP_PEPPER_V${hashVersion}`]
  if (typeof versioned === 'string' && versioned.length >= MIN_OTP_PEPPER_LENGTH) {
    return versioned
  }
  return STARTUP_OTP_PEPPER
}

/**
 * Generates a cryptographically secure numeric OTP using `crypto.randomInt`.
 *
 * @param {number} [length=6] - Number of digits in the generated OTP.
 * @returns {string} Zero-padded numeric OTP string.
 */
export function generateSecureOtp(length = 6) {
  const max = 10 ** length
  return String(crypto.randomInt(0, max)).padStart(length, '0')
}

/**
 * Computes `HMAC-SHA256(otp, pepper)` as a lowercase hex digest for the given `hashVersion`.
 * Never store or log the plaintext OTP.
 *
 * @param {string} otp - Plaintext OTP string.
 * @param {number} [hashVersion=getCurrentOtpHashVersion()] - Hash version for pepper selection.
 * @returns {string} 64-char hex HMAC-SHA256 digest.
 */
export function hashHandoverOtp(otp, hashVersion = getCurrentOtpHashVersion()) {
  const normalized = String(otp ?? '').trim()
  const pepper = getPepperForVersion(hashVersion)
  return crypto.createHmac('sha256', pepper).update(normalized, 'utf8').digest('hex')
}

/**
 * Constant-time buffer comparison using `crypto.timingSafeEqual`.
 * Safely handles unequal lengths without leaking length or throwing.
 *
 * @param {string} a - First digest/string.
 * @param {string} b - Second digest/string.
 * @returns {boolean} True when both inputs match identically.
 */
export function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) {
    crypto.timingSafeEqual(bufA, bufA)
    return false
  }
  return crypto.timingSafeEqual(bufA, bufB)
}

/**
 * Generates a cryptographically random 6-digit OTP, hashes it with `HANDOVER_OTP_PEPPER`,
 * and atomically persists ONLY the hash + `hash_version` via `issue_handover_otp_atomically`
 * (marking any prior `ACTIVE` handover for the claim as `SUPERSEDED`).
 *
 * Returns the plaintext OTP to the caller exactly once; it is never logged or persisted.
 * Caller must authenticate the Admin/Custodian before passing `generatedBy`.
 *
 * @param {object} params - OTP generation parameters.
 * @param {string} params.claimId - UUID of the approved claim.
 * @param {string|null} [params.generatedBy=null] - UUID of the Admin/Custodian triggering OTP generation.
 * @param {number} [params.expiresInHours] - Optional validity window override (defaults to `HANDOVER_OTP_TTL_HOURS`).
 * @returns {Promise<{ success: boolean, data?: { handover: object, otp: string, expiresAt: string, hashVersion: number }, error?: string, code?: string }>} Standardized service response.
 */
export async function generateHandoverOtp({
  claimId,
  generatedBy = null,
  expiresInHours,
}) {
  try {
    const claimCheck = validateUuid(claimId, 'claimId')
    if (!claimCheck.valid) {
      return errorResponse(claimCheck.error, claimCheck.error, ERROR_CODES.VALIDATION_ERROR)
    }

    if (generatedBy !== null && generatedBy !== undefined) {
      const authCheck = await verifyUserRole(generatedBy, ['ADMIN', 'CUSTODIAN'])
      if (!authCheck.authorized) {
        return errorResponse(authCheck.error, authCheck.error, ERROR_CODES.UNAUTHORIZED)
      }
    }

    const ttlHours =
      expiresInHours !== undefined && expiresInHours !== null
        ? Math.max(Number(expiresInHours) || getHandoverOtpTtlHours(), 1)
        : getHandoverOtpTtlHours()

    const hashVersion = getCurrentOtpHashVersion()
    const otp = generateSecureOtp(6)
    const otpHash = hashHandoverOtp(otp, hashVersion)
    const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000).toISOString()

    const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc(
      'issue_handover_otp_atomically',
      {
        p_claim_id: claimCheck.value,
        p_generated_by: generatedBy,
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
      if (/approved/i.test(msg)) {
        return errorResponse(
          rpcError,
          'Handover OTP can only be issued for APPROVED claims.',
          ERROR_CODES.INVALID_TRANSITION
        )
      }
      return errorResponse(rpcError, 'Failed to issue handover OTP.', ERROR_CODES.DATABASE_ERROR)
    }

    if (!rpcData || !rpcData.handover) {
      return errorResponse(
        'Issue handover OTP RPC returned an empty response.',
        'Failed to issue handover OTP.',
        ERROR_CODES.RPC_UNAVAILABLE
      )
    }

    return successResponse(
      { handover: rpcData.handover, otp, expiresAt, hashVersion },
      'Handover OTP generated successfully.'
    )
  } catch (err) {
    return errorResponse(err, 'Unexpected error while generating handover OTP.')
  }
}

/**
 * Atomically verifies the in-person OTP provided by the claimant using the PostgreSQL
 * `verify_handover_otp_atomically` RPC. Looks up the active handover's `hash_version`
 * first so rotated peppers verify seamlessly.
 *
 * Caller must authenticate the Custodian/Admin before passing `custodianId`.
 *
 * @param {object} params - Verification parameters.
 * @param {string} params.claimId - UUID of the approved claim.
 * @param {string} params.otp - One-time handover code presented by the claimant.
 * @param {string} params.custodianId - UUID of the Custodian or Admin verifying the OTP.
 * @param {boolean} [params.idVerified=true] - Confirms physical ID check passed at the desk.
 * @param {string|null} [params.ipAddress=null] - Optional client/desk IP for secondary Redis rate limiting.
 * @param {string} [params.remarks=''] - Optional desk notes.
 * @returns {Promise<{ success: boolean, data?: object, error?: string, code?: string }>} Standardized service response.
 */
export async function verifyHandoverOtp({
  claimId,
  otp,
  custodianId,
  idVerified = true,
  ipAddress = null,
  remarks = '',
}) {
  try {
    const claimCheck = validateUuid(claimId, 'claimId')
    if (!claimCheck.valid) {
      return errorResponse(claimCheck.error, claimCheck.error, ERROR_CODES.VALIDATION_ERROR)
    }

    const otpCheck = validateStringLength(otp, {
      fieldName: 'otp',
      min: 4,
      max: 16,
      required: true,
    })
    if (!otpCheck.valid) {
      return errorResponse(otpCheck.error, otpCheck.error, ERROR_CODES.VALIDATION_ERROR)
    }

    const idCheck = validateBoolean(idVerified, 'idVerified')
    if (!idCheck.valid) {
      return errorResponse(idCheck.error, idCheck.error, ERROR_CODES.VALIDATION_ERROR)
    }

    const remarksCheck = validateStringLength(remarks, { fieldName: 'remarks', max: 1000 })
    if (!remarksCheck.valid) {
      return errorResponse(remarksCheck.error, remarksCheck.error, ERROR_CODES.VALIDATION_ERROR)
    }

    const authCheck = await verifyUserRole(custodianId, ['custodian', 'admin'])
    if (!authCheck.authorized) {
      return errorResponse(authCheck.error, authCheck.error, ERROR_CODES.UNAUTHORIZED)
    }

    // Secondary Redis throttle (DB lockout remains source of truth)
    const rateLimit = await enforceOtpVerifyRateLimit(custodianId, claimCheck.value, ipAddress)
    if (!rateLimit.allowed) {
      return errorResponse(rateLimit.reason, rateLimit.reason, ERROR_CODES.RATE_LIMITED)
    }

    // Read active handover hash_version (defaults to current version if none found)
    const { data: activeMeta } = await supabaseAdmin
      .from('handovers')
      .select('hash_version')
      .eq('claim_id', claimCheck.value)
      .eq('handover_status', 'pending')
      .eq('used', false)
      .maybeSingle()

    const hashVersion = Number(activeMeta?.hash_version) || getCurrentOtpHashVersion()
    const otpHash = hashHandoverOtp(otpCheck.value, hashVersion)

    const { data: rpcResult, error: rpcError } = await supabaseAdmin.rpc(
      'verify_handover_otp_atomically',
      {
        p_claim_id: claimCheck.value,
        p_custodian_id: custodianId,
        p_otp_hash: otpHash,
        p_id_verified: idCheck.value,
        p_remarks: remarksCheck.value,
      }
    )

    if (rpcError) {
      if (/unauthorized/i.test(rpcError.message || '')) {
        return errorResponse(
          rpcError,
          'Unauthorized: only the assigned custodian or an ADMIN can verify handover for this item.',
          ERROR_CODES.UNAUTHORIZED
        )
      }
      return errorResponse(rpcError, 'Failed to verify handover OTP.', ERROR_CODES.DATABASE_ERROR)
    }

    if (!rpcResult || !rpcResult.status) {
      return errorResponse(
        'Handover verification RPC returned an empty response.',
        'Failed to verify handover OTP.',
        ERROR_CODES.RPC_UNAVAILABLE
      )
    }

    switch (rpcResult.status) {
      case 'VERIFIED':
        return successResponse(
          {
            handover: rpcResult.handover,
            claim: rpcResult.claim,
            item: rpcResult.item,
          },
          'Handover verified and item marked as RETURNED.'
        )

      case 'LOCKED':
        return errorResponse(
          `Maximum OTP attempts (${MAX_OTP_ATTEMPTS}) exceeded. Handover OTP is locked and claim is flagged for ADMIN_REVIEW.`,
          'Handover OTP is locked for ADMIN_REVIEW.',
          ERROR_CODES.OTP_LOCKED
        )

      case 'EXPIRED':
        return errorResponse(
          'Handover OTP has expired. Please request a new OTP.',
          'Handover OTP has expired.',
          ERROR_CODES.OTP_EXPIRED
        )

      case 'ID_VERIFICATION_REQUIRED':
        return errorResponse(
          'Physical ID verification (idVerified = true) is required to release an item.',
          'Physical ID verification is required.',
          ERROR_CODES.ID_VERIFICATION_REQUIRED
        )

      case 'NOT_FOUND':
        return errorResponse('Claim not found.', 'Claim not found.', ERROR_CODES.NOT_FOUND)

      case 'INVALID':
      default: {
        const remaining = rpcResult.attempts_remaining
        const message =
          typeof remaining === 'number' && remaining > 0
            ? `Invalid handover OTP. ${remaining} attempt(s) remaining before lockout.`
            : rpcResult.reason || 'Invalid handover OTP.'
        return errorResponse(message, 'Invalid handover OTP.', ERROR_CODES.OTP_INVALID)
      }
    }
  } catch (err) {
    return errorResponse(err, 'Unexpected error while verifying handover OTP.')
  }
}

/**
 * Records a completed physical handover manually when OTP verification was
 * already performed separately (kept for backward compatibility; prefer `verifyHandoverOtp`).
 *
 * @param {object} params - Handover completion parameters.
 * @param {string} params.claimId - UUID of the claim being fulfilled.
 * @param {string} params.handoverId - UUID of the handover record.
 * @param {string} params.custodianId - UUID of the Custodian or Admin releasing the item.
 * @param {boolean} [params.idVerified=true] - Confirms physical college/government ID matched claimant.
 * @param {string} [params.remarks=''] - Optional desk release notes.
 * @returns {Promise<{ success: boolean, data?: { handover: object, claim: object, item: object }, error?: string, code?: string }>} Standardized service response.
 */
export async function recordHandover({
  claimId,
  handoverId,
  custodianId,
  idVerified = true,
  remarks = '',
}) {
  try {
    const claimCheck = validateUuid(claimId, 'claimId')
    if (!claimCheck.valid) return errorResponse(claimCheck.error, claimCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const handoverCheck = validateUuid(handoverId, 'handoverId')
    if (!handoverCheck.valid) return errorResponse(handoverCheck.error, handoverCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const idCheck = validateBoolean(idVerified, 'idVerified')
    if (!idCheck.valid) return errorResponse(idCheck.error, idCheck.error, ERROR_CODES.VALIDATION_ERROR)
    if (!idCheck.value) {
      return errorResponse(
        'Physical ID verification (idVerified = true) is required to release an item.',
        'Physical ID verification is required.',
        ERROR_CODES.ID_VERIFICATION_REQUIRED
      )
    }

    const remarksCheck = validateStringLength(remarks, { fieldName: 'remarks', max: 1000 })
    if (!remarksCheck.valid) return errorResponse(remarksCheck.error, remarksCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const authCheck = await verifyUserRole(custodianId, ['CUSTODIAN', 'ADMIN'])
    if (!authCheck.authorized) return errorResponse(authCheck.error, authCheck.error, ERROR_CODES.UNAUTHORIZED)

    const { data: claim, error: claimFetchError } = await supabaseAdmin
      .from('claims')
      .select('id, item_id, claimant_id, status')
      .eq('id', claimCheck.value)
      .single()

    if (claimFetchError || !claim) {
      return errorResponse(claimFetchError || 'Claim not found.', 'Claim not found.', ERROR_CODES.NOT_FOUND)
    }

    if (claim.status !== 'APPROVED') {
      return errorResponse(
        `Cannot complete handover for claim in '${claim.status}' status.`,
        'Claim must be APPROVED to record handover.',
        ERROR_CODES.INVALID_TRANSITION
      )
    }

    const { data: item, error: itemFetchError } = await supabaseAdmin
      .from('items')
      .select('id, status')
      .eq('id', claim.item_id)
      .single()

    if (itemFetchError || !item) {
      return errorResponse(itemFetchError || 'Associated item not found.', 'Item not found.', ERROR_CODES.NOT_FOUND)
    }

    const handoverTimestamp = new Date().toISOString()

    const { data: updatedHandover, error: handoverError } = await supabaseAdmin
      .from('handovers')
      .update({
        status: 'VERIFIED',
        id_verified: true,
        custodian_id: custodianId,
        verified_at: handoverTimestamp,
        timestamp: handoverTimestamp,
      })
      .eq('id', handoverCheck.value)
      .eq('claim_id', claimCheck.value)
      .eq('status', 'ACTIVE')
      .eq('is_locked', false)
      .select()
      .single()

    if (handoverError || !updatedHandover) {
      return errorResponse(
        handoverError || 'Handover record is locked, expired, or unavailable.',
        'Failed to update handover record.',
        ERROR_CODES.INVALID_TRANSITION
      )
    }

    const { data: updatedClaim, error: claimUpdateError } = await supabaseAdmin
      .from('claims')
      .update({ status: 'COMPLETED' })
      .eq('id', claimCheck.value)
      .select()
      .single()

    if (claimUpdateError) {
      await supabaseAdmin
        .from('handovers')
        .update({ status: 'ACTIVE', id_verified: false, verified_at: null })
        .eq('id', handoverCheck.value)
      return errorResponse(claimUpdateError, 'Failed to update claim status to COMPLETED.', ERROR_CODES.DATABASE_ERROR)
    }

    const { data: updatedItem, error: itemUpdateError } = await supabaseAdmin
      .from('items')
      .update({ status: 'RETURNED', active_claim_id: null })
      .eq('id', claim.item_id)
      .select()
      .single()

    if (itemUpdateError) {
      await supabaseAdmin.from('claims').update({ status: claim.status }).eq('id', claimCheck.value)
      await supabaseAdmin
        .from('handovers')
        .update({ status: 'ACTIVE', id_verified: false, verified_at: null })
        .eq('id', handoverCheck.value)
      return errorResponse(itemUpdateError, 'Failed to update item status to RETURNED.', ERROR_CODES.DATABASE_ERROR)
    }

    await createAuditLog({
      actionType: AUDIT_ACTIONS.ITEM_HANDED_OVER,
      userId: custodianId,
      itemId: claim.item_id,
      claimId: claim.id,
      previousState: {
        claim_status: claim.status,
        item_status: item.status,
        id_verified: false,
      },
      newState: {
        claim_status: updatedClaim.status,
        item_status: updatedItem.status,
        handover_id: updatedHandover.id,
        recipient_id: claim.claimant_id,
        id_verified: true,
        handed_over_at: handoverTimestamp,
        remarks: remarksCheck.value,
      },
    })

    return successResponse(
      {
        handover: updatedHandover,
        claim: updatedClaim,
        item: updatedItem,
      },
      'Handover verified and item marked as RETURNED.'
    )
  } catch (err) {
    return errorResponse(err, 'Unexpected error while recording handover.')
  }
}

/**
 * Retrieves safe handover records associated with a specific claim (never exposes OTP hashes).
 *
 * @param {string} claimId - UUID of the claim.
 * @returns {Promise<{ success: boolean, data?: object[], error?: string, code?: string }>} Standardized service response.
 */
export async function getHandoversByClaim(claimId) {
  try {
    const claimCheck = validateUuid(claimId, 'claimId')
    if (!claimCheck.valid) return errorResponse(claimCheck.error, claimCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const { data, error } = await supabaseAdmin
      .from('handovers')
      .select(`
        id,
        item_id,
        claim_id,
        custodian_id,
        recipient_id,
        status,
        hash_version,
        id_verified,
        failed_attempts,
        is_locked,
        locked_at,
        expires_at,
        verified_at,
        timestamp,
        custodian:profiles!custodian_id (id, full_name, email),
        recipient:profiles!recipient_id (id, full_name, email)
      `)
      .eq('claim_id', claimCheck.value)
      .order('timestamp', { ascending: false })

    if (error) {
      return errorResponse(error, 'Failed to fetch handover records for claim.', ERROR_CODES.DATABASE_ERROR)
    }

    return successResponse(data || [])
  } catch (err) {
    return errorResponse(err, 'Unexpected error while fetching claim handovers.')
  }
}

/**
 * Retrieves safe handover history for a specific item (never exposes OTP hashes).
 *
 * @param {string} itemId - UUID of the item.
 * @returns {Promise<{ success: boolean, data?: object[], error?: string, code?: string }>} Standardized service response.
 */
export async function getHandoversByItem(itemId) {
  try {
    const itemCheck = validateUuid(itemId, 'itemId')
    if (!itemCheck.valid) return errorResponse(itemCheck.error, itemCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const { data, error } = await supabaseAdmin
      .from('handovers')
      .select(`
        id,
        item_id,
        claim_id,
        custodian_id,
        recipient_id,
        status,
        hash_version,
        id_verified,
        failed_attempts,
        is_locked,
        locked_at,
        expires_at,
        verified_at,
        timestamp,
        custodian:profiles!custodian_id (id, full_name, email),
        recipient:profiles!recipient_id (id, full_name, email)
      `)
      .eq('item_id', itemCheck.value)
      .order('timestamp', { ascending: false })

    if (error) {
      return errorResponse(error, 'Failed to fetch handover history for item.', ERROR_CODES.DATABASE_ERROR)
    }

    return successResponse(data || [])
  } catch (err) {
    return errorResponse(err, 'Unexpected error while fetching item handover history.')
  }
}

export const handoverService = {
  MAX_OTP_ATTEMPTS,
  DEFAULT_OTP_HASH_VERSION,
  MIN_OTP_PEPPER_LENGTH,
  getHandoverOtpTtlHours,
  getCurrentOtpHashVersion,
  getPepperForVersion,
  generateSecureOtp,
  hashHandoverOtp,
  constantTimeEqual,
  generateHandoverOtp,
  verifyHandoverOtp,
  recordHandover,
  getHandoversByClaim,
  getHandoversByItem,
}

export default handoverService
