import { supabaseAdmin } from '../lib/supabaseAdmin.js'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Stable machine-readable service error codes.
 */
export const ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHORIZED: 'UNAUTHORIZED',
  NOT_FOUND: 'NOT_FOUND',
  DUPLICATE_CLAIM: 'DUPLICATE_CLAIM',
  DUPLICATE_CONFLICT: 'DUPLICATE_CONFLICT',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  RATE_LIMITED: 'RATE_LIMITED',
  OTP_LOCKED: 'OTP_LOCKED',
  OTP_EXPIRED: 'OTP_EXPIRED',
  OTP_INVALID: 'OTP_INVALID',
  ID_VERIFICATION_REQUIRED: 'ID_VERIFICATION_REQUIRED',
  RPC_UNAVAILABLE: 'RPC_UNAVAILABLE',
  DATABASE_ERROR: 'DATABASE_ERROR',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
})

/**
 * Standardized success response builder.
 * @template T
 * @param {T} data - The payload returned by the service operation.
 * @param {string} [message] - Optional human-readable status message.
 * @param {object} [meta={}] - Optional top-level metadata (e.g., pagination fields).
 * @returns {{ success: true, data: T, message?: string }}
 */
export function successResponse(data, message, meta = {}) {
  const response = { success: true, data, ...meta }
  if (message) response.message = message
  return response
}

/**
 * Standardized error response builder with strict error hygiene.
 * Never returns raw Postgres/Supabase error objects or internal DB details to API clients;
 * logs raw errors server-side and returns a safe generic message + stable error code.
 *
 * @param {unknown} error - Safe string message OR internal Error / Postgres error object.
 * @param {string} [fallbackMessage='An unexpected error occurred.'] - Client-safe fallback message.
 * @param {string} [code=ERROR_CODES.INTERNAL_ERROR] - Stable error code from ERROR_CODES.
 * @returns {{ success: false, error: string, code: string }}
 */
export function errorResponse(
  error,
  fallbackMessage = 'An unexpected error occurred.',
  code = ERROR_CODES.INTERNAL_ERROR
) {
  if (!error) {
    return { success: false, error: fallbackMessage, code }
  }

  if (typeof error === 'string') {
    return { success: false, error, code }
  }

  // Raw Error / Supabase / Postgres error: log server-side only, never leak internals
  console.error('[ServiceError]', {
    code,
    pgCode: error?.code,
    message: error?.message,
    details: error?.details,
    hint: error?.hint,
  })

  if (error?.code === '23505') {
    return {
      success: false,
      error: fallbackMessage || 'A conflicting active record already exists.',
      code: ERROR_CODES.DUPLICATE_CONFLICT,
    }
  }

  if (error?.code === '23503') {
    return {
      success: false,
      error: 'Referenced record does not exist.',
      code: ERROR_CODES.NOT_FOUND,
    }
  }

  if (error?.code === 'PGRST116') {
    return {
      success: false,
      error: fallbackMessage || 'Requested record was not found.',
      code: ERROR_CODES.NOT_FOUND,
    }
  }

  return {
    success: false,
    error: fallbackMessage,
    code: code === ERROR_CODES.INTERNAL_ERROR && error?.code ? ERROR_CODES.DATABASE_ERROR : code,
  }
}

/**
 * Validates that a value is a canonical UUID string.
 * @param {unknown} value
 * @param {string} [fieldName='id']
 * @returns {{ valid: boolean, value?: string, error?: string }}
 */
export function validateUuid(value, fieldName = 'id') {
  if (typeof value !== 'string' || !UUID_REGEX.test(value.trim())) {
    return { valid: false, error: `${fieldName} must be a valid UUID.` }
  }
  return { valid: true, value: value.trim() }
}

/**
 * Validates that a value belongs to an allowed enum set.
 * @param {unknown} value
 * @param {string[]|Set<string>} allowedValues
 * @param {string} [fieldName='value']
 * @returns {{ valid: boolean, value?: string, error?: string }}
 */
export function validateEnum(value, allowedValues, fieldName = 'value') {
  const allowed = Array.isArray(allowedValues) ? allowedValues : [...allowedValues]
  if (typeof value !== 'string' || !allowed.includes(value)) {
    return {
      valid: false,
      error: `${fieldName} must be one of: ${allowed.join(', ')}.`,
    }
  }
  return { valid: true, value }
}

/**
 * Validates string length and optional presence.
 * @param {unknown} value
 * @param {object} options
 * @param {string} [options.fieldName='value']
 * @param {number} [options.min=0]
 * @param {number} [options.max=2000]
 * @param {boolean} [options.required=false]
 * @returns {{ valid: boolean, value?: string, error?: string }}
 */
export function validateStringLength(
  value,
  { fieldName = 'value', min = 0, max = 2000, required = false } = {}
) {
  if (value === undefined || value === null) {
    if (required) return { valid: false, error: `${fieldName} is required.` }
    return { valid: true, value: '' }
  }
  if (typeof value !== 'string') {
    return { valid: false, error: `${fieldName} must be a string.` }
  }
  const trimmed = value.trim()
  if (required && trimmed.length === 0) {
    return { valid: false, error: `${fieldName} is required.` }
  }
  if (trimmed.length < min) {
    return { valid: false, error: `${fieldName} must be at least ${min} characters.` }
  }
  if (trimmed.length > max) {
    return { valid: false, error: `${fieldName} must not exceed ${max} characters.` }
  }
  return { valid: true, value: trimmed }
}

/**
 * Validates a boolean flag.
 * @param {unknown} value
 * @param {string} [fieldName='flag']
 * @returns {{ valid: boolean, value?: boolean, error?: string }}
 */
export function validateBoolean(value, fieldName = 'flag') {
  if (typeof value !== 'boolean') {
    return { valid: false, error: `${fieldName} must be a boolean.` }
  }
  return { valid: true, value }
}

/**
 * Computes normalized pagination bounds and metadata.
 * @param {object} [params={}]
 * @param {number} [params.page=1] - 1-based page number.
 * @param {number} [params.pageSize=20] - Items per page (clamped 1..100).
 * @param {number} [params.limit] - Alias for pageSize.
 * @param {number} [params.offset] - Optional explicit zero-based offset.
 * @returns {{ page: number, pageSize: number, from: number, to: number }}
 */
export function normalizePagination({ page, pageSize, limit, offset } = {}) {
  const resolvedPageSize = Math.min(
    Math.max(parseInt(pageSize ?? limit ?? 20, 10) || 20, 1),
    100
  )

  if (offset !== undefined && offset !== null && page === undefined) {
    const safeOffset = Math.max(parseInt(offset, 10) || 0, 0)
    const computedPage = Math.floor(safeOffset / resolvedPageSize) + 1
    return {
      page: computedPage,
      pageSize: resolvedPageSize,
      from: safeOffset,
      to: safeOffset + resolvedPageSize - 1,
    }
  }

  const safePage = Math.max(parseInt(page ?? 1, 10) || 1, 1)
  const from = (safePage - 1) * resolvedPageSize
  return {
    page: safePage,
    pageSize: resolvedPageSize,
    from,
    to: from + resolvedPageSize - 1,
  }
}

/**
 * Verifies via the server-side admin client that a user exists in `profiles`
 * and holds one of the allowed roles.
 *
 * @param {string} userId - UUID of the user to authorize.
 * @param {string[]} allowedRoles - List of permitted role names (e.g. ['ADMIN', 'CUSTODIAN']).
 * @returns {Promise<{ authorized: boolean, profile?: object, error?: string }>}
 */
export async function verifyUserRole(userId, allowedRoles) {
  const uuidCheck = validateUuid(userId, 'userId')
  if (!uuidCheck.valid) {
    return { authorized: false, error: uuidCheck.error }
  }

  const { data: profile, error } = await supabaseAdmin
    .from('profiles')
    .select('id, full_name, email, role')
    .eq('id', uuidCheck.value)
    .single()

  if (error || !profile) {
    if (error) console.error('[verifyUserRole]', error)
    return { authorized: false, error: 'User profile not found or unauthorized.' }
  }

  const normalizedAllowed = allowedRoles.map((r) => String(r).toLowerCase())
  const normalizedRole = String(profile.role || '').toLowerCase()
  if (!normalizedAllowed.includes(normalizedRole)) {
    return {
      authorized: false,
      error: `Unauthorized: requires one of [${allowedRoles.join(', ')}].`,
    }
  }

  return { authorized: true, profile }
}

/**
 * Safely parses JSON strings while returning non-string values as-is.
 * @param {unknown} value - Value to parse if JSON string.
 * @returns {unknown}
 */
export function safeParseJson(value) {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return value
  }
  try {
    return JSON.parse(trimmed)
  } catch {
    return value
  }
}
