import { supabaseAdmin } from '../lib/supabaseAdmin.js'
import {
  ERROR_CODES,
  errorResponse,
  normalizePagination,
  successResponse,
  validateEnum,
  validateStringLength,
  validateUuid,
  verifyUserRole,
} from './serviceUtils.js'

/**
 * Canonical audit event action types across claims, handovers, and inventory.
 */
export const AUDIT_ACTIONS = Object.freeze({
  CLAIM_SUBMITTED: 'claim_submitted',
  CLAIM_DECIDED: 'claim_decided',
  CLAIM_EXPIRED: 'claim_expired',
  HANDOVER_CREATED: 'handover_created',
  HANDOVER_VERIFIED: 'handover_verified',
  HANDOVER_FAILED: 'handover_failed',
  HANDOVER_VOIDED: 'handover_voided',
  ITEM_STATUS_CHANGED: 'item_status_changed',
  ITEM_RECEIVED_IN_CUSTODY: 'item_received_in_custody',
  ITEM_UPDATED: 'item_updated',
  ROLE_CHANGED: 'role_changed',
})

/**
 * Allowed sort columns for audit log queries.
 */
const ALLOWED_AUDIT_SORT_FIELDS = new Set(['created_at', 'action'])

/**
 * Records an immutable audit log entry in `audit_logs` using the server-side admin client.
 *
 * @param {object} params - Audit log entry parameters.
 * @param {string} params.actionType - Event type identifier (e.g., 'CLAIM_SUBMITTED', 'OTP_LOCKED_ADMIN_REVIEW').
 * @param {string|null} [params.userId=null] - UUID of the user who performed the action (nullable only for SYSTEM actor).
 * @param {string|null} [params.itemId=null] - UUID of the related item, if applicable.
 * @param {string|null} [params.claimId=null] - UUID of the related claim, if applicable.
 * @param {object|null} [params.previousState=null] - JSON snapshot of state before the action.
 * @param {object|null} [params.newState=null] - JSON snapshot of state after the action.
 * @param {'USER'|'SYSTEM'} [params.actorType='USER'] - Actor classification.
 * @param {string|null} [params.actorLabel=null] - System actor label when `actorType` is `'SYSTEM'`.
 * @returns {Promise<{ success: boolean, data?: object, error?: string, code?: string }>} Standardized service response.
 */
export async function createAuditLog({
  actionType,
  userId = null,
  itemId = null,
  claimId = null,
  entityType = null,
  entityId = null,
  previousState = null,
  newState = null,
  details = null,
  actorType = 'USER',
  actorLabel = null,
}) {
  try {
    const actionCheck = validateStringLength(actionType, {
      fieldName: 'actionType',
      min: 2,
      max: 100,
      required: true,
    })
    if (!actionCheck.valid) {
      return errorResponse(actionCheck.error, actionCheck.error, ERROR_CODES.VALIDATION_ERROR)
    }

    const actorTypeCheck = validateEnum(actorType, ['USER', 'SYSTEM'], 'actorType')
    if (!actorTypeCheck.valid) {
      return errorResponse(actorTypeCheck.error, actorTypeCheck.error, ERROR_CODES.VALIDATION_ERROR)
    }

    if (actorTypeCheck.value === 'USER' || userId !== null) {
      const userCheck = validateUuid(userId, 'userId')
      if (!userCheck.valid) {
        return errorResponse(userCheck.error, userCheck.error, ERROR_CODES.VALIDATION_ERROR)
      }
    }

    if (itemId !== null && itemId !== undefined) {
      const itemCheck = validateUuid(itemId, 'itemId')
      if (!itemCheck.valid) {
        return errorResponse(itemCheck.error, itemCheck.error, ERROR_CODES.VALIDATION_ERROR)
      }
    }

    if (claimId !== null && claimId !== undefined) {
      const claimCheck = validateUuid(claimId, 'claimId')
      if (!claimCheck.valid) {
        return errorResponse(claimCheck.error, claimCheck.error, ERROR_CODES.VALIDATION_ERROR)
      }
    }

    const resolvedEntityType = entityType || (claimId ? 'claim' : itemId ? 'item' : 'system')
    const resolvedEntityId = entityId || claimId || itemId || null
    const resolvedDetails = {
      ...(details && typeof details === 'object' ? details : {}),
      ...(itemId ? { item_id: itemId } : {}),
      ...(claimId ? { claim_id: claimId } : {}),
      ...(previousState !== null ? { previous_state: previousState } : {}),
      ...(newState !== null ? { new_state: newState } : {}),
      ...(actorLabel ? { actor_label: actorLabel } : {}),
      actor_type: actorTypeCheck.value,
    }

    const payload = {
      actor_id: userId,
      action: actionCheck.value,
      entity_type: resolvedEntityType,
      entity_id: resolvedEntityId,
      details: resolvedDetails,
    }

    const { data, error } = await supabaseAdmin
      .from('audit_logs')
      .insert(payload)
      .select()
      .single()

    if (error) {
      return errorResponse(error, 'Failed to record audit log entry.', ERROR_CODES.DATABASE_ERROR)
    }

    return successResponse(data, 'Audit log recorded.')
  } catch (err) {
    return errorResponse(err, 'Unexpected error while creating audit log.')
  }
}

/**
 * Retrieves paginated audit logs for Admins, sorted newest-first by default,
 * with filtering by item, user, claim, action type, and date range.
 * Caller must authenticate the Admin before passing `adminId`.
 *
 * @param {object} [filters={}] - Query filters, sorting, and pagination parameters.
 * @param {string} filters.adminId - UUID of the authenticated Admin requesting logs.
 * @param {string} [filters.itemId] - Filter logs by item UUID.
 * @param {string} [filters.userId] - Filter logs by actor user UUID.
 * @param {string} [filters.claimId] - Filter logs by claim UUID.
 * @param {string} [filters.actionType] - Filter logs by exact action_type.
 * @param {string[]} [filters.actionTypes] - Filter logs matching any action_type in the list.
 * @param {string} [filters.fromDate] - ISO timestamp lower bound (inclusive).
 * @param {string} [filters.toDate] - ISO timestamp upper bound (inclusive).
 * @param {number} [filters.page=1] - 1-based page number.
 * @param {number} [filters.pageSize=20] - Number of rows per page (max 100).
 * @param {number} [filters.limit] - Alias for pageSize.
 * @param {number} [filters.offset] - Optional explicit zero-based offset.
 * @param {string} [filters.sortBy='created_at'] - Column to sort by ('created_at' or 'action_type').
 * @param {'asc'|'desc'} [filters.sortOrder='desc'] - Sort direction (defaults to newest first).
 * @returns {Promise<{ success: boolean, data?: object[], count?: number, page?: number, pageSize?: number, totalPages?: number, error?: string, code?: string }>} Standardized paginated response.
 */
export async function getAuditLogs(filters = {}) {
  try {
    const {
      adminId,
      itemId,
      userId,
      claimId,
      actionType,
      actionTypes,
      fromDate,
      toDate,
      page,
      pageSize,
      limit,
      offset,
      sortBy = 'created_at',
      sortOrder = 'desc',
    } = filters

    const authCheck = await verifyUserRole(adminId, ['admin'])
    if (!authCheck.authorized) {
      return errorResponse(authCheck.error, authCheck.error, ERROR_CODES.UNAUTHORIZED)
    }

    if (itemId !== undefined && itemId !== null) {
      const check = validateUuid(itemId, 'itemId')
      if (!check.valid) return errorResponse(check.error, check.error, ERROR_CODES.VALIDATION_ERROR)
    }
    if (userId !== undefined && userId !== null) {
      const check = validateUuid(userId, 'userId')
      if (!check.valid) return errorResponse(check.error, check.error, ERROR_CODES.VALIDATION_ERROR)
    }
    if (claimId !== undefined && claimId !== null) {
      const check = validateUuid(claimId, 'claimId')
      if (!check.valid) return errorResponse(check.error, check.error, ERROR_CODES.VALIDATION_ERROR)
    }
    if (actionType !== undefined && actionType !== null) {
      const check = validateStringLength(actionType, { fieldName: 'actionType', min: 1, max: 100 })
      if (!check.valid) return errorResponse(check.error, check.error, ERROR_CODES.VALIDATION_ERROR)
    }

    const pagination = normalizePagination({ page, pageSize, limit, offset })
    const resolvedSortBy = ALLOWED_AUDIT_SORT_FIELDS.has(sortBy) ? sortBy : 'created_at'
    const ascending = String(sortOrder).toLowerCase() === 'asc'

    let query = supabaseAdmin
      .from('audit_logs')
      .select(
        `
        id, actor_id, action, entity_type, entity_id, details, created_at,
        actor:profiles!actor_id (id, full_name, email, role)
      `,
        { count: 'exact' }
      )
      .order(resolvedSortBy, { ascending })
      .range(pagination.from, pagination.to)

    if (itemId) query = query.eq('entity_id', itemId)
    if (userId) query = query.eq('actor_id', userId)
    if (claimId) query = query.eq('entity_id', claimId)
    if (actionType) query = query.eq('action', actionType)
    if (Array.isArray(actionTypes) && actionTypes.length > 0) {
      query = query.in('action', actionTypes)
    }
    if (fromDate) query = query.gte('created_at', fromDate)
    if (toDate) query = query.lte('created_at', toDate)

    const { data, count, error } = await query

    if (error) {
      return errorResponse(error, 'Failed to fetch audit logs.', ERROR_CODES.DATABASE_ERROR)
    }

    const rows = data || []
    const itemIds = [
      ...new Set(
        rows
          .flatMap((row) => [
            row.entity_type === 'item' ? row.entity_id : null,
            row.details?.item_id,
          ])
          .filter(Boolean)
      ),
    ]

    let itemTitlesById = {}
    if (itemIds.length > 0) {
      const { data: itemsData } = await supabaseAdmin
        .from('items')
        .select('id, title')
        .in('id', itemIds)
      if (Array.isArray(itemsData)) {
        itemTitlesById = Object.fromEntries(itemsData.map((it) => [it.id, it.title]))
      }
    }

    const enriched = rows.map((row) => {
      const targetItemId = row.entity_type === 'item' ? row.entity_id : row.details?.item_id
      const itemTitle = targetItemId ? itemTitlesById[targetItemId] || null : null
      return itemTitle ? { ...row, item_title: itemTitle } : row
    })

    const totalCount = count ?? 0
    const totalPages = totalCount === 0 ? 0 : Math.ceil(totalCount / pagination.pageSize)

    return successResponse(enriched, undefined, {
      count: totalCount,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages,
    })
  } catch (err) {
    return errorResponse(err, 'Unexpected error while fetching audit logs.')
  }
}

/**
 * Convenience wrapper for Admins to retrieve paginated audit logs for a specific item.
 *
 * @param {string} itemId - UUID of the item.
 * @param {string} adminId - UUID of the authenticated Admin.
 * @param {object} [paginationOptions={}] - Optional `{ page, pageSize, sortOrder }`.
 * @returns {Promise<{ success: boolean, data?: object[], count?: number, page?: number, pageSize?: number, totalPages?: number, error?: string, code?: string }>} Standardized paginated response.
 */
export async function getAuditLogsByItem(itemId, adminId, paginationOptions = {}) {
  const check = validateUuid(itemId, 'itemId')
  if (!check.valid) return errorResponse(check.error, check.error, ERROR_CODES.VALIDATION_ERROR)
  return getAuditLogs({ itemId: check.value, adminId, ...paginationOptions })
}

/**
 * Convenience wrapper for Admins to retrieve paginated audit logs performed by a specific user.
 *
 * @param {string} userId - UUID of the user.
 * @param {string} adminId - UUID of the authenticated Admin.
 * @param {object} [paginationOptions={}] - Optional `{ page, pageSize, sortOrder }`.
 * @returns {Promise<{ success: boolean, data?: object[], count?: number, page?: number, pageSize?: number, totalPages?: number, error?: string, code?: string }>} Standardized paginated response.
 */
export async function getAuditLogsByUser(userId, adminId, paginationOptions = {}) {
  const check = validateUuid(userId, 'userId')
  if (!check.valid) return errorResponse(check.error, check.error, ERROR_CODES.VALIDATION_ERROR)
  return getAuditLogs({ userId: check.value, adminId, ...paginationOptions })
}

export const auditService = {
  AUDIT_ACTIONS,
  createAuditLog,
  getAuditLogs,
  getAuditLogsByItem,
  getAuditLogsByUser,
}

export default auditService
