import { supabaseAdmin } from '../lib/supabaseAdmin.js'
import { AUDIT_ACTIONS, createAuditLog } from './auditService.js'
import { enrichItemsWithReporter } from './reporterDisplay.js'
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
 * Supported inventory lifecycle statuses for found items.
 */
export const INVENTORY_STATUSES = Object.freeze({
  REPORTED: 'reported',
  IN_STOCK: 'in_stock',
  IN_CUSTODY: 'in_custody',
  CLAIMED: 'claimed',
  RETURNED: 'returned',
  TRANSFERRED: 'transferred',
  DISPOSED: 'disposed',
  REMOVED: 'removed',
})

const TERMINAL_STATUSES = new Set([
  INVENTORY_STATUSES.RETURNED,
  INVENTORY_STATUSES.TRANSFERRED,
  INVENTORY_STATUSES.DISPOSED,
  INVENTORY_STATUSES.REMOVED,
])

const ALLOWED_INVENTORY_SORT_FIELDS = new Set([
  'created_at',
  'date_lost_or_found',
  'shelf_location',
  'title',
  'category',
])

function generateTagNumber() {
  const year = new Date().getFullYear()
  const randomSuffix = Math.floor(100000 + Math.random() * 900000)
  return `LF-${year}-${randomSuffix}`
}

/**
 * Receives a found item into central lost-and-found custody, assigning shelf location,
 * tag number, and setting its lifecycle status to `IN_STOCK`.
 * Caller must authenticate the Custodian/Admin before passing `custodianId`.
 *
 * @param {object} params - Custody intake parameters.
 * @param {string} params.itemId - UUID of the found item.
 * @param {string} params.custodianId - UUID of the Custodian or Admin receiving the item.
 * @param {string} params.shelfLocation - Physical shelf/bin location (e.g., 'Shelf B2 / Bin 4').
 * @param {string} [params.tagNumber] - Optional pre-printed tag number; auto-generated if omitted.
 * @param {string} [params.remarks=''] - Optional intake notes.
 * @returns {Promise<{ success: boolean, data?: object, error?: string, code?: string }>} Standardized service response.
 */
export async function receiveIntoCustody({
  itemId,
  custodianId,
  shelfLocation,
  tagNumber,
  remarks = '',
}) {
  try {
    const itemCheck = validateUuid(itemId, 'itemId')
    if (!itemCheck.valid) return errorResponse(itemCheck.error, itemCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const shelfCheck = validateStringLength(shelfLocation, {
      fieldName: 'shelfLocation',
      min: 1,
      max: 150,
      required: true,
    })
    if (!shelfCheck.valid) return errorResponse(shelfCheck.error, shelfCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const tagCheck = validateStringLength(tagNumber, {
      fieldName: 'tagNumber',
      min: 0,
      max: 64,
    })
    if (!tagCheck.valid) return errorResponse(tagCheck.error, tagCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const remarksCheck = validateStringLength(remarks, { fieldName: 'remarks', max: 1000 })
    if (!remarksCheck.valid) return errorResponse(remarksCheck.error, remarksCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const authCheck = await verifyUserRole(custodianId, ['CUSTODIAN', 'ADMIN'])
    if (!authCheck.authorized) return errorResponse(authCheck.error, authCheck.error, ERROR_CODES.UNAUTHORIZED)

    const { data: existingItem, error: fetchError } = await supabaseAdmin
      .from('items')
      .select('id, type, status, shelf_location, tag_number, custodian_id')
      .eq('id', itemCheck.value)
      .single()

    if (fetchError || !existingItem) {
      return errorResponse(fetchError || 'Item not found.', 'Item not found.', ERROR_CODES.NOT_FOUND)
    }

    if (existingItem.type !== 'FOUND') {
      return errorResponse(
        'Only FOUND items can be received into physical inventory custody.',
        'Only FOUND items can be received into physical inventory custody.',
        ERROR_CODES.VALIDATION_ERROR
      )
    }

    if (TERMINAL_STATUSES.has(existingItem.status)) {
      return errorResponse(
        `Cannot receive item into custody from terminal status '${existingItem.status}'.`,
        `Cannot receive item into custody from terminal status '${existingItem.status}'.`,
        ERROR_CODES.INVALID_TRANSITION
      )
    }

    const assignedTag = tagCheck.value || existingItem.tag_number || generateTagNumber()

    const { data: updatedItem, error: updateError } = await supabaseAdmin
      .from('items')
      .update({
        status: INVENTORY_STATUSES.IN_STOCK,
        shelf_location: shelfCheck.value,
        tag_number: assignedTag,
        custodian_id: custodianId,
      })
      .eq('id', itemCheck.value)
      .select()
      .single()

    if (updateError) {
      return errorResponse(updateError, 'Failed to update item custody record.', ERROR_CODES.DATABASE_ERROR)
    }

    await createAuditLog({
      actionType: AUDIT_ACTIONS.INVENTORY_CUSTODY_UPDATED,
      userId: custodianId,
      itemId: itemCheck.value,
      previousState: {
        status: existingItem.status,
        shelf_location: existingItem.shelf_location,
        tag_number: existingItem.tag_number,
        custodian_id: existingItem.custodian_id,
      },
      newState: {
        status: updatedItem.status,
        shelf_location: updatedItem.shelf_location,
        tag_number: updatedItem.tag_number,
        custodian_id: updatedItem.custodian_id,
        remarks: remarksCheck.value,
      },
    })

    return successResponse(updatedItem, 'Item received into central custody.')
  } catch (err) {
    return errorResponse(err, 'Unexpected error while receiving item into custody.')
  }
}

/**
 * Updates the physical shelf location, assigned custodian, or tag number for an item in custody.
 * Caller must authenticate the Custodian/Admin before passing `actorId`.
 *
 * @param {object} params - Custody tracking update parameters.
 * @param {string} params.itemId - UUID of the item.
 * @param {string} params.actorId - UUID of the Custodian or Admin performing the update.
 * @param {string} [params.shelfLocation] - New physical shelf/bin location.
 * @param {string} [params.custodianId] - Reassigned custodian UUID.
 * @param {string} [params.tagNumber] - Updated inventory tag number.
 * @param {string} [params.remarks=''] - Reason or note for the custody change.
 * @returns {Promise<{ success: boolean, data?: object, error?: string, code?: string }>} Standardized service response.
 */
export async function updateCustodyLocation({
  itemId,
  actorId,
  shelfLocation,
  custodianId,
  tagNumber,
  remarks = '',
}) {
  try {
    const itemCheck = validateUuid(itemId, 'itemId')
    if (!itemCheck.valid) return errorResponse(itemCheck.error, itemCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const authCheck = await verifyUserRole(actorId, ['custodian', 'admin'])
    if (!authCheck.authorized) return errorResponse(authCheck.error, authCheck.error, ERROR_CODES.UNAUTHORIZED)

    const updates = {}
    if (shelfLocation !== undefined) {
      const shelfCheck = validateStringLength(shelfLocation, {
        fieldName: 'shelfLocation',
        min: 1,
        max: 150,
        required: true,
      })
      if (!shelfCheck.valid) return errorResponse(shelfCheck.error, shelfCheck.error, ERROR_CODES.VALIDATION_ERROR)
      updates.shelf_location = shelfCheck.value
    }
    if (custodianId !== undefined) {
      const custCheck = validateUuid(custodianId, 'custodianId')
      if (!custCheck.valid) return errorResponse(custCheck.error, custCheck.error, ERROR_CODES.VALIDATION_ERROR)
      updates.custodian_id = custCheck.value
    }
    if (tagNumber !== undefined) {
      const tagCheck = validateStringLength(tagNumber, {
        fieldName: 'tagNumber',
        min: 1,
        max: 64,
        required: true,
      })
      if (!tagCheck.valid) return errorResponse(tagCheck.error, tagCheck.error, ERROR_CODES.VALIDATION_ERROR)
      updates.tag_number = tagCheck.value
    }

    if (Object.keys(updates).length === 0) {
      return errorResponse(
        'At least one custody field (shelfLocation, custodianId, tagNumber) must be provided.',
        'At least one custody field must be provided.',
        ERROR_CODES.VALIDATION_ERROR
      )
    }

    const remarksCheck = validateStringLength(remarks, { fieldName: 'remarks', max: 1000 })
    if (!remarksCheck.valid) return errorResponse(remarksCheck.error, remarksCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const { data: existingItem, error: fetchError } = await supabaseAdmin
      .from('items')
      .select('id, status, shelf_location, tag_number, custodian_id')
      .eq('id', itemCheck.value)
      .single()

    if (fetchError || !existingItem) {
      return errorResponse(fetchError || 'Item not found.', 'Item not found.', ERROR_CODES.NOT_FOUND)
    }

    if (TERMINAL_STATUSES.has(existingItem.status)) {
      return errorResponse(
        `Cannot update custody location for item with status '${existingItem.status}'.`,
        `Cannot update custody location for item with status '${existingItem.status}'.`,
        ERROR_CODES.INVALID_TRANSITION
      )
    }

    const { data: updatedItem, error: updateError } = await supabaseAdmin
      .from('items')
      .update(updates)
      .eq('id', itemCheck.value)
      .select()
      .single()

    if (updateError) {
      return errorResponse(updateError, 'Failed to update custody location.', ERROR_CODES.DATABASE_ERROR)
    }

    await createAuditLog({
      actionType: AUDIT_ACTIONS.INVENTORY_CUSTODY_UPDATED,
      userId: actorId,
      itemId: itemCheck.value,
      previousState: {
        shelf_location: existingItem.shelf_location,
        tag_number: existingItem.tag_number,
        custodian_id: existingItem.custodian_id,
      },
      newState: {
        shelf_location: updatedItem.shelf_location,
        tag_number: updatedItem.tag_number,
        custodian_id: updatedItem.custodian_id,
        remarks: remarksCheck.value,
      },
    })

    return successResponse(updatedItem, 'Custody location updated.')
  } catch (err) {
    return errorResponse(err, 'Unexpected error while updating custody location.')
  }
}

/**
 * Atomically transitions an item's inventory lifecycle status via PostgreSQL RPC
 * `update_inventory_status_atomically`. Enforces the lifecycle transition map,
 * auto-rejects `PENDING` and `ADMIN_REVIEW` claims on `DISPOSED`/`TRANSFERRED`,
 * and records audit rows inside the same SQL transaction.
 *
 * Caller must authenticate the Custodian/Admin before passing `actorId`.
 *
 * @param {object} params - Status update parameters.
 * @param {string} params.itemId - UUID of the item.
 * @param {string} params.newStatus - Target status from INVENTORY_STATUSES.
 * @param {string} params.actorId - UUID of the Custodian or Admin authorizing the transition.
 * @param {string} [params.remarks=''] - Justification or notes for the status change.
 * @param {string|null} [params.transferDestination=null] - External/department destination when status is TRANSFERRED.
 * @returns {Promise<{ success: boolean, data?: object, autoRejectedClaimsCount?: number, error?: string, code?: string }>} Standardized service response.
 */
export async function updateInventoryStatus({
  itemId,
  newStatus,
  actorId,
  remarks = '',
  transferDestination = null,
}) {
  try {
    const itemCheck = validateUuid(itemId, 'itemId')
    if (!itemCheck.valid) return errorResponse(itemCheck.error, itemCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const statusCheck = validateEnum(newStatus, Object.values(INVENTORY_STATUSES), 'newStatus')
    if (!statusCheck.valid) return errorResponse(statusCheck.error, statusCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const remarksCheck = validateStringLength(remarks, { fieldName: 'remarks', max: 1000 })
    if (!remarksCheck.valid) return errorResponse(remarksCheck.error, remarksCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const destCheck = validateStringLength(transferDestination, {
      fieldName: 'transferDestination',
      max: 255,
    })
    if (!destCheck.valid) return errorResponse(destCheck.error, destCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const authCheck = await verifyUserRole(actorId, ['custodian', 'admin'])
    if (!authCheck.authorized) return errorResponse(authCheck.error, authCheck.error, ERROR_CODES.UNAUTHORIZED)

    if (
      statusCheck.value === INVENTORY_STATUSES.TRANSFERRED &&
      !destCheck.value &&
      !remarksCheck.value
    ) {
      return errorResponse(
        'transferDestination or remarks are required when transferring an item.',
        'transferDestination or remarks are required when transferring an item.',
        ERROR_CODES.VALIDATION_ERROR
      )
    }

    const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc(
      'update_inventory_status_atomically',
      {
        p_item_id: itemCheck.value,
        p_new_status: statusCheck.value,
        p_actor_id: actorId,
        p_remarks: remarksCheck.value,
        p_transfer_destination: destCheck.value || null,
      }
    )

    if (rpcError) {
      const msg = rpcError.message || ''
      if (/invalid status transition|already in/i.test(msg)) {
        return errorResponse(rpcError, 'Invalid inventory status transition.', ERROR_CODES.INVALID_TRANSITION)
      }
      if (/not found/i.test(msg)) {
        return errorResponse(rpcError, 'Item not found.', ERROR_CODES.NOT_FOUND)
      }
      if (/unauthorized/i.test(msg)) {
        return errorResponse(rpcError, 'Unauthorized to update inventory status.', ERROR_CODES.UNAUTHORIZED)
      }
      return errorResponse(rpcError, 'Failed to update inventory status.', ERROR_CODES.DATABASE_ERROR)
    }

    if (!rpcData || !rpcData.item) {
      return errorResponse(
        'Inventory status RPC returned an empty response.',
        'Failed to update inventory status.',
        ERROR_CODES.RPC_UNAVAILABLE
      )
    }

    return successResponse(
      rpcData.item,
      `Item status updated to ${statusCheck.value}.`,
      { autoRejectedClaimsCount: Number(rpcData.auto_rejected_claims_count ?? 0) }
    )
  } catch (err) {
    return errorResponse(err, 'Unexpected error while updating inventory status.')
  }
}

/**
 * Retrieves a paginated list of active items currently expected to be `IN_STOCK`
 * for physical auditing and shelf verification purposes, sorted newest-first by default.
 *
 * @param {object} [filters={}] - Optional query filters, sorting, and pagination parameters.
 * @param {string} [filters.category] - Filter by item category.
 * @param {string} [filters.shelfLocation] - Filter by shelf_location (case-insensitive substring).
 * @param {string} [filters.custodianId] - Filter by assigned custodian UUID.
 * @param {string} [filters.search] - Search across title, tag_number, or description.
 * @param {string} [filters.fromDate] - Filter items created on/after ISO timestamp.
 * @param {string} [filters.toDate] - Filter items created on/before ISO timestamp.
 * @param {boolean} [filters.includeLegacyInCustody=false] - Also include items marked IN_CUSTODY.
 * @param {number} [filters.page=1] - 1-based page number.
 * @param {number} [filters.pageSize=20] - Items per page (max 100).
 * @param {number} [filters.limit] - Alias for pageSize.
 * @param {number} [filters.offset] - Optional explicit zero-based offset.
 * @param {string} [filters.sortBy='created_at'] - Sort column ('created_at', 'date_reported', 'shelf_location', 'title', 'category').
 * @param {'asc'|'desc'} [filters.sortOrder='desc'] - Sort direction (defaults to newest first).
 * @returns {Promise<{ success: boolean, data?: object[], count?: number, page?: number, pageSize?: number, totalPages?: number, error?: string, code?: string }>} Standardized paginated response.
 */
export async function getExpectedInStockItems(filters = {}) {
  try {
    const {
      category,
      shelfLocation,
      custodianId,
      search,
      fromDate,
      toDate,
      includeLegacyInCustody = false,
      page,
      pageSize,
      limit,
      offset,
      sortBy = 'created_at',
      sortOrder = 'desc',
    } = filters

    if (custodianId !== undefined && custodianId !== null) {
      const custCheck = validateUuid(custodianId, 'custodianId')
      if (!custCheck.valid) return errorResponse(custCheck.error, custCheck.error, ERROR_CODES.VALIDATION_ERROR)
    }
    if (search !== undefined && search !== null) {
      const searchCheck = validateStringLength(search, { fieldName: 'search', max: 120 })
      if (!searchCheck.valid) return errorResponse(searchCheck.error, searchCheck.error, ERROR_CODES.VALIDATION_ERROR)
    }

    const targetStatuses = includeLegacyInCustody
      ? [INVENTORY_STATUSES.IN_STOCK, INVENTORY_STATUSES.IN_CUSTODY]
      : [INVENTORY_STATUSES.IN_STOCK]

    const pagination = normalizePagination({ page, pageSize, limit, offset })
    const resolvedSortBy = ALLOWED_INVENTORY_SORT_FIELDS.has(sortBy) ? sortBy : 'created_at'
    const ascending = String(sortOrder).toLowerCase() === 'asc'

    let query = supabaseAdmin
      .from('items')
      .select(
        `
        id,
        type,
        category,
        title,
        description,
        color,
        brand,
        location,
        status,
        tag_number,
        shelf_location,
        custodian_id,
        created_by,
        date_lost_or_found,
        created_at,
        custodian:profiles!custodian_id (id, full_name, email),
        reporter:profiles!created_by (id, full_name, email)
      `,
        { count: 'exact' }
      )
      .eq('type', 'found')
      .in('status', targetStatuses)
      .order(resolvedSortBy, { ascending })
      .range(pagination.from, pagination.to)

    if (category) query = query.eq('category', category)
    if (shelfLocation) query = query.ilike('shelf_location', `%${shelfLocation}%`)
    if (custodianId) query = query.eq('custodian_id', custodianId)
    if (fromDate) query = query.gte('created_at', fromDate)
    if (toDate) query = query.lte('created_at', toDate)
    if (search) {
      const cleanSearch = String(search).replace(/[%_,()]/g, ' ').trim()
      if (cleanSearch) {
        query = query.or(
          `title.ilike.%${cleanSearch}%,tag_number.ilike.%${cleanSearch}%,description.ilike.%${cleanSearch}%`
        )
      }
    }

    const { data, count, error } = await query

    if (error) {
      return errorResponse(error, 'Failed to retrieve expected IN_STOCK items.', ERROR_CODES.DATABASE_ERROR)
    }

    const totalCount = count ?? 0
    const totalPages = totalCount === 0 ? 0 : Math.ceil(totalCount / pagination.pageSize)

    return successResponse(data || [], undefined, {
      count: totalCount,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages,
    })
  } catch (err) {
    return errorResponse(err, 'Unexpected error while retrieving IN_STOCK items.')
  }
}

/**
 * Performs inventory reconciliation across all FOUND items and optionally checks
 * scanned physical items (by tag numbers or item IDs) against expected `IN_STOCK` inventory.
 *
 * @param {object} params - Reconciliation parameters.
 * @param {string} params.actorId - UUID of the Custodian or Admin running the audit.
 * @param {string[]|null} [params.scannedTagNumbers=null] - Optional list of physically scanned tag numbers.
 * @param {string[]|null} [params.scannedItemIds=null] - Optional list of physically scanned item UUIDs.
 * @param {string} [params.remarks=''] - Optional audit remarks.
 * @returns {Promise<{ success: boolean, data?: object, error?: string, code?: string }>} Standardized service response.
 */
export async function reconcileInventory({
  actorId,
  scannedTagNumbers = null,
  scannedItemIds = null,
  remarks = '',
}) {
  try {
    const authCheck = await verifyUserRole(actorId, ['custodian', 'admin'])
    if (!authCheck.authorized) return errorResponse(authCheck.error, authCheck.error, ERROR_CODES.UNAUTHORIZED)

    const remarksCheck = validateStringLength(remarks, { fieldName: 'remarks', max: 1000 })
    if (!remarksCheck.valid) return errorResponse(remarksCheck.error, remarksCheck.error, ERROR_CODES.VALIDATION_ERROR)

    const { data: foundItems, error: fetchError } = await supabaseAdmin
      .from('items')
      .select('id, title, category, status, tag_number, shelf_location, custodian_id, created_at')
      .eq('type', 'FOUND')
      .order('created_at', { ascending: false })

    if (fetchError) {
      return errorResponse(fetchError, 'Failed to fetch found items for reconciliation.', ERROR_CODES.DATABASE_ERROR)
    }

    const items = foundItems || []
    const counts = {
      totalFound: items.length,
      reported: 0,
      inStock: 0,
      claimed: 0,
      returned: 0,
      transferred: 0,
      disposed: 0,
    }

    const expectedInStockItems = []
    const unaccountedItems = []

    for (const item of items) {
      switch (item.status) {
        case INVENTORY_STATUSES.REPORTED:
          counts.reported += 1
          break
        case INVENTORY_STATUSES.IN_STOCK:
        case INVENTORY_STATUSES.IN_CUSTODY:
          counts.inStock += 1
          expectedInStockItems.push(item)
          break
        case INVENTORY_STATUSES.CLAIMED:
          counts.claimed += 1
          break
        case INVENTORY_STATUSES.RETURNED:
          counts.returned += 1
          break
        case INVENTORY_STATUSES.TRANSFERRED:
          counts.transferred += 1
          break
        case INVENTORY_STATUSES.DISPOSED:
          counts.disposed += 1
          break
        default:
          unaccountedItems.push(item)
          break
      }
    }

    const accountedTotal =
      counts.reported +
      counts.inStock +
      counts.claimed +
      counts.returned +
      counts.transferred +
      counts.disposed

    const balanced = counts.totalFound === accountedTotal && unaccountedItems.length === 0

    let physicalAudit = null
    if (Array.isArray(scannedTagNumbers) || Array.isArray(scannedItemIds)) {
      const scannedTagsSet = new Set((scannedTagNumbers || []).map((t) => String(t).trim()))
      const scannedIdsSet = new Set((scannedItemIds || []).map((id) => String(id).trim()))

      const matched = []
      const missing = []
      const seenTags = new Set()
      const seenIds = new Set()

      for (const expected of expectedInStockItems) {
        const matchedByTag = expected.tag_number && scannedTagsSet.has(expected.tag_number)
        const matchedById = scannedIdsSet.has(expected.id)

        if (matchedByTag || matchedById) {
          matched.push(expected)
          if (expected.tag_number) seenTags.add(expected.tag_number)
          seenIds.add(expected.id)
        } else {
          missing.push(expected)
        }
      }

      const unexpectedTags = [...scannedTagsSet].filter((tag) => !seenTags.has(tag))
      const unexpectedIds = [...scannedIdsSet].filter((id) => !seenIds.has(id))

      physicalAudit = {
        expectedCount: expectedInStockItems.length,
        matchedCount: matched.length,
        missingCount: missing.length,
        unexpectedCount: unexpectedTags.length + unexpectedIds.length,
        matched,
        missing,
        unexpected: {
          tagNumbers: unexpectedTags,
          itemIds: unexpectedIds,
        },
      }
    }

    const report = {
      auditedAt: new Date().toISOString(),
      auditedBy: actorId,
      balanced,
      counts,
      expectedInStockItems,
      unaccountedItems,
      physicalAudit,
    }

    await createAuditLog({
      actionType: AUDIT_ACTIONS.INVENTORY_AUDITED,
      userId: actorId,
      itemId: null,
      previousState: null,
      newState: {
        balanced,
        counts,
        unaccountedCount: unaccountedItems.length,
        physicalAuditSummary: physicalAudit
          ? {
              expectedCount: physicalAudit.expectedCount,
              matchedCount: physicalAudit.matchedCount,
              missingCount: physicalAudit.missingCount,
              unexpectedCount: physicalAudit.unexpectedCount,
            }
          : null,
        remarks: remarksCheck.value,
      },
    })

    return successResponse(report, 'Inventory reconciliation completed.')
  } catch (err) {
    return errorResponse(err, 'Unexpected error during inventory reconciliation.')
  }
}

/**
 * Lists FOUND inventory items with pagination and optional search, category, and status filters.
 *
 * @param {object} [filters={}]
 * @param {string} [filters.search]
 * @param {string} [filters.category]
 * @param {string} [filters.status]
 * @param {number} [filters.page=1]
 * @param {number} [filters.pageSize=20]
 * @returns {Promise<{ success: boolean, data?: object[], count?: number, page?: number, pageSize?: number, totalPages?: number, error?: string, code?: string }>}
 */
export async function listInventory(filters = {}) {
  try {
    const { search, category, status, page, pageSize } = filters
    if (status) {
      const statusCheck = validateEnum(status, Object.values(INVENTORY_STATUSES), 'status')
      if (!statusCheck.valid) return errorResponse(statusCheck.error, statusCheck.error, ERROR_CODES.VALIDATION_ERROR)
    }

    const pagination = normalizePagination({ page, pageSize })
    let query = supabaseAdmin
      .from('items')
      .select(
        `
        id, type, category, title, description, color, brand, location,
        status, tag_number, shelf_location, custodian_id, created_by, logged_by_staff_id, proxy_reporter_id, reporter_student_id, date_lost_or_found, created_at,
        custodian:profiles!custodian_id (id, full_name, email),
        reporter:profiles!created_by (id, full_name, email)
      `,
        { count: 'exact' }
      )
      .eq('type', 'found')
      .order('created_at', { ascending: false })
      .range(pagination.from, pagination.to)

    if (category) query = query.eq('category', category)
    if (status) query = query.eq('status', status)
    if (search) {
      const cleanSearch = String(search).replace(/[%_,()]/g, ' ').trim()
      if (cleanSearch) {
        query = query.or(
          `title.ilike.%${cleanSearch}%,tag_number.ilike.%${cleanSearch}%,description.ilike.%${cleanSearch}%`
        )
      }
    }

    const { data, count, error } = await query
    if (error) {
      return errorResponse(error, 'Failed to list inventory items.', ERROR_CODES.DATABASE_ERROR)
    }

    const enrichedData = await enrichItemsWithReporter(data || [], { isStaff: true })
    const totalCount = count ?? 0
    const totalPages = totalCount === 0 ? 0 : Math.ceil(totalCount / pagination.pageSize)
    return successResponse(enrichedData, undefined, {
      count: totalCount,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages,
    })
  } catch (err) {
    return errorResponse(err, 'Unexpected error while listing inventory.')
  }
}

/**
 * Computes dashboard summary counts and 10 recent audit rows for Admin/Custodian UI.
 *
 * @param {object} params
 * @param {string} params.actorId - UUID of the authenticated Admin or Custodian.
 * @returns {Promise<{ success: boolean, data?: object, error?: string, code?: string }>}
 */
export async function getDashboardSummary({ actorId }) {
  try {
    const authCheck = await verifyUserRole(actorId, ['admin', 'custodian'])
    if (!authCheck.authorized) return errorResponse(authCheck.error, authCheck.error, ERROR_CODES.UNAUTHORIZED)

    const [foundRes, pendingRes, approvedRes, completedRes, rejectedRes, auditRes] = await Promise.all([
      supabaseAdmin.from('items').select('id', { count: 'exact', head: true }).eq('type', 'found'),
      supabaseAdmin.from('claims').select('id', { count: 'exact', head: true }).eq('claim_status', 'pending'),
      supabaseAdmin.from('claims').select('id', { count: 'exact', head: true }).eq('claim_status', 'approved'),
      supabaseAdmin.from('claims').select('id', { count: 'exact', head: true }).eq('claim_status', 'completed'),
      supabaseAdmin.from('claims').select('id', { count: 'exact', head: true }).eq('claim_status', 'rejected'),
      supabaseAdmin
        .from('audit_logs')
        .select('id, actor_id, action, entity_type, entity_id, details, created_at')
        .order('created_at', { ascending: false })
        .limit(10),
    ])

    const anyError =
      foundRes.error ||
      pendingRes.error ||
      approvedRes.error ||
      completedRes.error ||
      rejectedRes.error ||
      auditRes.error
    if (anyError) {
      return errorResponse(anyError, 'Failed to load dashboard summary.', ERROR_CODES.DATABASE_ERROR)
    }

    return successResponse({
      counts: {
        foundItems: foundRes.count ?? 0,
        pendingClaims: pendingRes.count ?? 0,
        approvedClaims: approvedRes.count ?? 0,
        completedReturned: completedRes.count ?? 0,
        rejectedClaims: rejectedRes.count ?? 0,
      },
      recentAuditLogs: auditRes.data || [],
    })
  } catch (err) {
    return errorResponse(err, 'Unexpected error while loading dashboard summary.')
  }
}

export const inventoryService = {
  INVENTORY_STATUSES,
  receiveIntoCustody,
  updateCustodyLocation,
  updateInventoryStatus,
  getExpectedInStockItems,
  listInventory,
  getDashboardSummary,
  reconcileInventory,
}

export default inventoryService
