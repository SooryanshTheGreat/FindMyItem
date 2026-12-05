import { beforeEach, describe, expect, it, vi } from 'vitest'

const UUIDS = {
  member1: '11111111-1111-4111-8111-111111111111',
  member2: '22222222-2222-4222-8222-222222222222',
  custodian: '33333333-3333-4333-8333-333333333333',
  admin: '44444444-4444-4444-8444-444444444444',
  itemStock: '55555555-5555-4555-8555-555555555555',
  itemDisposed: '66666666-6666-4666-8666-666666666666',
  itemTransferred: '77777777-7777-4777-8777-777777777777',
  itemReturned: '88888888-8888-4888-8888-888888888888',
}

function createMockDbState() {
  return {
    profiles: [
      { id: UUIDS.member1, full_name: 'Alice Member', email: 'alice@campus.edu', role: 'member' },
      { id: UUIDS.member2, full_name: 'Bob Member', email: 'bob@campus.edu', role: 'member' },
      { id: UUIDS.custodian, full_name: 'Carl Custodian', email: 'carl@campus.edu', role: 'custodian' },
      { id: UUIDS.admin, full_name: 'Ada Admin', email: 'ada@campus.edu', role: 'admin' },
    ],
    items: [
      {
        id: UUIDS.itemStock,
        type: 'found',
        category: 'Phone',
        title: 'Black Pixel Phone',
        description: 'Found near library',
        status: 'in_stock',
        pre_claim_status: null,
        active_claim_id: null,
        hidden_details: JSON.stringify([{ question: 'Lock screen wallpaper?', answer: 'Orange cat' }]),
        shelf_location: 'B2',
        tag_number: 'LF-2026-000101',
        custodian_id: UUIDS.custodian,
        created_by: UUIDS.custodian,
        created_at: '2026-11-28T10:00:00.000Z',
      },
      {
        id: UUIDS.itemDisposed,
        type: 'found',
        category: 'Books',
        title: 'Water damaged notebook',
        status: 'disposed',
        pre_claim_status: null,
        active_claim_id: null,
        hidden_details: 'blue cover',
        created_at: '2026-11-27T10:00:00.000Z',
      },
      {
        id: UUIDS.itemTransferred,
        type: 'found',
        category: 'ID Card',
        title: 'Student ID',
        status: 'transferred',
        pre_claim_status: null,
        active_claim_id: null,
        hidden_details: 'dept cs',
        created_at: '2026-11-26T10:00:00.000Z',
      },
      {
        id: UUIDS.itemReturned,
        type: 'found',
        category: 'Keys',
        title: 'Dorm keys',
        status: 'returned',
        pre_claim_status: null,
        active_claim_id: null,
        hidden_details: 'red keychain',
        created_at: '2026-11-25T10:00:00.000Z',
      },
    ],
    claims: [],
    handovers: [],
    audit_logs: [],
    rpcMissing: false,
    rpcReturnNull: false,
  }
}

let db = createMockDbState()
let seqCounter = 1
const nextUuid = () => {
  const hex = String(seqCounter++).padStart(12, '0')
  return `cccccccc-cccc-4ccc-8ccc-${hex}`
}

function buildQueryBuilder(tableName) {
  const state = {
    table: tableName,
    op: 'select',
    filters: [],
    payload: null,
    selectOpts: {},
    orderBy: null,
    rangeBounds: null,
    limitCount: null,
    singleMode: null,
  }

  const execute = async () => {
    const rows = db[state.table]
    const matchRow = (row) =>
      state.filters.every((f) => {
        const val = row[f.col]
        if (f.type === 'eq') return val === f.val
        if (f.type === 'neq') return val !== f.val
        if (f.type === 'in') return f.val.includes(val)
        if (f.type === 'gte') return String(val) >= String(f.val)
        if (f.type === 'lte') return String(val) <= String(f.val)
        if (f.type === 'ilike') {
          const needle = String(f.val).replace(/%/g, '').toLowerCase()
          return String(val ?? '').toLowerCase().includes(needle)
        }
        return true
      })

    if (state.op === 'insert') {
      const inserts = Array.isArray(state.payload) ? state.payload : [state.payload]
      const inserted = []
      for (const item of inserts) {
        if (state.table === 'claims') {
          const duplicate = db.claims.find(
            (c) =>
              c.claimant_id === item.claimant_id &&
              c.item_id === item.item_id &&
              ['pending', 'approved', 'admin_review'].includes(c.claim_status)
          )
          if (duplicate) {
            return {
              data: null,
              error: { code: '23505', message: 'duplicate key value violates unique constraint' },
            }
          }
        }
        const row = {
          id: item.id || nextUuid(),
          created_at: item.created_at || new Date().toISOString(),
          timestamp: item.timestamp || new Date().toISOString(),
          ...item,
        }
        rows.push(row)
        inserted.push(row)
      }
      const out = state.singleMode ? inserted[0] : inserted
      return { data: out, error: null }
    }

    if (state.op === 'update') {
      const matched = rows.filter(matchRow)
      for (const row of matched) {
        Object.assign(row, state.payload)
      }
      const out = state.singleMode ? matched[0] || null : matched
      if (state.singleMode === 'single' && !out) {
        return { data: null, error: { code: 'PGRST116', message: 'Row not found' } }
      }
      return { data: out, error: null }
    }

    let result = rows.filter(matchRow).map((r) => {
      if (state.table === 'claims') {
        return {
          ...r,
          item: db.items.find((i) => i.id === r.item_id) || null,
          claimant: db.profiles.find((p) => p.id === r.claimant_id) || null,
        }
      }
      return { ...r }
    })

    if (state.orderBy) {
      const { col, ascending } = state.orderBy
      result.sort((a, b) => {
        const cmp = String(a[col] ?? '').localeCompare(String(b[col] ?? ''))
        return ascending ? cmp : -cmp
      })
    }

    const totalCount = result.length
    if (state.rangeBounds) {
      result = result.slice(state.rangeBounds.from, state.rangeBounds.to + 1)
    } else if (state.limitCount !== null) {
      result = result.slice(0, state.limitCount)
    }

    if (state.singleMode === 'single') {
      if (result.length === 0) {
        return { data: null, error: { code: 'PGRST116', message: 'Row not found' } }
      }
      return { data: result[0], error: null }
    }

    if (state.singleMode === 'maybeSingle') {
      return { data: result[0] || null, error: null }
    }

    return {
      data: result,
      count: state.selectOpts?.count === 'exact' ? totalCount : undefined,
      error: null,
    }
  }

  const builder = {
    select(_cols, opts = {}) {
      state.selectOpts = opts
      return builder
    },
    insert(payload) {
      state.op = 'insert'
      state.payload = payload
      return builder
    },
    update(payload) {
      state.op = 'update'
      state.payload = payload
      return builder
    },
    eq(col, val) {
      state.filters.push({ type: 'eq', col, val })
      return builder
    },
    neq(col, val) {
      state.filters.push({ type: 'neq', col, val })
      return builder
    },
    in(col, val) {
      state.filters.push({ type: 'in', col, val })
      return builder
    },
    gte(col, val) {
      state.filters.push({ type: 'gte', col, val })
      return builder
    },
    lte(col, val) {
      state.filters.push({ type: 'lte', col, val })
      return builder
    },
    ilike(col, val) {
      state.filters.push({ type: 'ilike', col, val })
      return builder
    },
    or() {
      return builder
    },
    order(col, { ascending = true } = {}) {
      state.orderBy = { col, ascending }
      return builder
    },
    range(from, to) {
      state.rangeBounds = { from, to }
      return builder
    },
    limit(n) {
      state.limitCount = n
      return builder
    },
    single() {
      state.singleMode = 'single'
      return execute()
    },
    maybeSingle() {
      state.singleMode = 'maybeSingle'
      return execute()
    },
    then(resolve, reject) {
      return execute().then(resolve, reject)
    },
  }

  return builder
}

async function mockRpc(fnName, params) {
  if (db.rpcMissing) {
    return { data: null, error: { code: 'PGRST202', message: `Could not find the function ${fnName}` } }
  }
  if (db.rpcReturnNull) {
    return { data: null, error: null }
  }

  if (fnName === 'approve_claim_atomically') {
    const reviewer = db.profiles.find((p) => p.id === params.p_reviewer_id)
    if (!reviewer || !['admin', 'custodian'].includes(reviewer.role)) {
      return { data: null, error: { code: 'P0001', message: 'Unauthorized reviewer' } }
    }
    const claim = db.claims.find((c) => c.id === params.p_claim_id)
    if (!claim) return { data: null, error: { code: 'P0001', message: 'Claim not found' } }
    if (!['pending', 'admin_review'].includes(claim.claim_status)) {
      return { data: null, error: { code: 'P0001', message: 'Claim cannot be approved' } }
    }
    if (claim.claim_status === 'admin_review' && reviewer.role !== 'admin') {
      return { data: null, error: { code: 'P0001', message: 'Unauthorized: ADMIN required' } }
    }
    const item = db.items.find((i) => i.id === claim.item_id)
    if (['transferred', 'disposed', 'returned'].includes(item.status)) {
      return { data: null, error: { code: 'P0001', message: 'Item in terminal status' } }
    }
    if (item.status === 'claimed') {
      if (item.active_claim_id !== claim.id || claim.claim_status !== 'admin_review') {
        return { data: null, error: { code: 'P0001', message: 'Item already claimed' } }
      }
    }

    const prevClaimStatus = claim.claim_status
    const prevItemStatus = item.status
    if (item.status !== 'claimed') item.pre_claim_status = item.status
    item.status = 'claimed'
    item.active_claim_id = claim.id
    claim.claim_status = 'approved'
    claim.admin_remarks = params.p_admin_remarks || claim.admin_remarks

    if (params.p_reject_competing) {
      for (const comp of db.claims) {
        if (
          comp.item_id === item.id &&
          comp.id !== claim.id &&
          ['pending', 'admin_review'].includes(comp.status)
        ) {
          db.audit_logs.push({
            id: nextUuid(),
            action: 'CLAIM_REJECTED',
            user_id: params.p_reviewer_id,
            item_id: item.id,
            claim_id: comp.id,
            previous_state: { status: comp.status },
            new_state: { status: 'rejected' },
            created_at: new Date().toISOString(),
          })
          comp.status = 'rejected'
          comp.admin_remarks = 'Another claim was approved for this item.'
        }
      }
    }

    for (const h of db.handovers) {
      if (h.claim_id === claim.id && h.handover_status === 'pending') h.handover_status = 'SUPERSEDED'
    }

    let handover = null
    if (params.p_handover_code_hash) {
      handover = {
        id: nextUuid(),
        item_id: item.id,
        claim_id: claim.id,
        custodian_id: params.p_reviewer_id,
        recipient_id: claim.claimant_id,
        handover_code_hash: params.p_handover_code_hash,
        hash_version: params.p_hash_version ?? 1,
        handover_status: 'pending',
        used: false,
        id_verified: false,
        failed_attempts: 0,
        is_locked: false,
        expires_at: params.p_expires_at,
        timestamp: new Date().toISOString(),
      }
      db.handovers.push(handover)
    }

    db.audit_logs.push({
      id: nextUuid(),
      action: 'CLAIM_APPROVED',
      user_id: params.p_reviewer_id,
      item_id: item.id,
      claim_id: claim.id,
      previous_state: { claim_status: prevClaimStatus, item_status: prevItemStatus },
      new_state: { claim_status: 'approved', item_status: 'claimed', active_claim_id: claim.id },
      created_at: new Date().toISOString(),
    })

    return { data: { claim: { ...claim }, item: { ...item }, handover }, error: null }
  }

  if (fnName === 'resolve_admin_review_claim') {
    const admin = db.profiles.find((p) => p.id === params.p_admin_id)
    if (!admin || admin.role !== 'admin') {
      return { data: null, error: { code: 'P0001', message: 'Unauthorized: ADMIN only' } }
    }
    const claim = db.claims.find((c) => c.id === params.p_claim_id)
    if (!claim) return { data: null, error: { code: 'P0001', message: 'Claim not found' } }
    if (claim.claim_status !== 'admin_review') {
      return { data: null, error: { code: 'P0001', message: 'Claim is not in ADMIN_REVIEW' } }
    }
    const item = db.items.find((i) => i.id === claim.item_id)

    for (const h of db.handovers) {
      if (h.claim_id === claim.id && h.handover_status === 'pending') h.handover_status = 'SUPERSEDED'
    }

    if (params.p_action === 'REISSUE_OTP') {
      claim.claim_status = 'approved'
      claim.admin_remarks = params.p_remarks || 'Reissued by Admin'
      item.status = 'claimed'
      item.active_claim_id = claim.id
      const handover = {
        id: nextUuid(),
        item_id: item.id,
        claim_id: claim.id,
        custodian_id: params.p_admin_id,
        recipient_id: claim.claimant_id,
        handover_code_hash: params.p_handover_code_hash,
        hash_version: params.p_hash_version ?? 1,
        handover_status: 'pending',
        used: false,
        id_verified: false,
        failed_attempts: 0,
        is_locked: false,
        expires_at: params.p_expires_at,
        timestamp: new Date().toISOString(),
      }
      db.handovers.push(handover)
      db.audit_logs.push({
        id: nextUuid(),
        action: 'CLAIM_APPROVED',
        user_id: params.p_admin_id,
        item_id: item.id,
        claim_id: claim.id,
        created_at: new Date().toISOString(),
      })
      return { data: { action: 'REISSUE_OTP', claim: { ...claim }, item: { ...item }, handover }, error: null }
    }

    if (params.p_action === 'REJECT_AND_RELEASE') {
      claim.claim_status = 'rejected'
      claim.admin_remarks = params.p_remarks
      if (item.status === 'claimed' && item.active_claim_id === claim.id) {
        item.status = item.pre_claim_status || 'in_stock'
        item.active_claim_id = null
        item.pre_claim_status = null
      }
      db.audit_logs.push({
        id: nextUuid(),
        action: 'CLAIM_REJECTED',
        user_id: params.p_admin_id,
        item_id: item.id,
        claim_id: claim.id,
        created_at: new Date().toISOString(),
      })
      return { data: { action: 'REJECT_AND_RELEASE', claim: { ...claim }, item: { ...item } }, error: null }
    }
  }

  if (fnName === 'issue_handover_otp_atomically') {
    const claim = db.claims.find((c) => c.id === params.p_claim_id)
    if (!claim) return { data: null, error: { code: 'P0001', message: 'Claim not found' } }
    if (claim.claim_status !== 'approved') {
      return { data: null, error: { code: 'P0001', message: 'Claim must be APPROVED' } }
    }
    for (const h of db.handovers) {
      if (h.claim_id === claim.id && h.handover_status === 'pending') h.handover_status = 'SUPERSEDED'
    }
    const handover = {
      id: nextUuid(),
      item_id: claim.item_id,
      claim_id: claim.id,
      custodian_id: params.p_generated_by,
      recipient_id: claim.claimant_id,
      handover_code_hash: params.p_handover_code_hash,
      hash_version: params.p_hash_version ?? 1,
      handover_status: 'pending',
      used: false,
      id_verified: false,
      failed_attempts: 0,
      is_locked: false,
      expires_at: params.p_expires_at,
      timestamp: new Date().toISOString(),
    }
    db.handovers.push(handover)
    return { data: { handover }, error: null }
  }

  if (fnName === 'verify_handover_otp_atomically') {
    const claim = db.claims.find((c) => c.id === params.p_claim_id)
    if (!claim) return { data: { status: 'NOT_FOUND', attempts_remaining: 0 }, error: null }
    if (claim.claim_status === 'admin_review') {
      return { data: { status: 'LOCKED', attempts_remaining: 0, claim_status: 'admin_review' }, error: null }
    }
    if (claim.claim_status !== 'approved') {
      return { data: { status: 'INVALID', attempts_remaining: 0 }, error: null }
    }

    // Prioritize ACTIVE handover over LOCKED rows (matches SQL ORDER BY (status = 'pending') DESC, timestamp DESC)
    const candidates = db.handovers
      .filter((h) => h.claim_id === claim.id && ['pending', 'LOCKED'].includes(h.handover_status))
      .sort((a, b) => {
        const aActive = a.handover_status === 'pending' ? 1 : 0
        const bActive = b.handover_status === 'pending' ? 1 : 0
        if (aActive !== bActive) return bActive - aActive
        return String(b.timestamp).localeCompare(String(a.timestamp))
      })
    const handover = candidates[0]
    if (!handover) return { data: { status: 'INVALID', attempts_remaining: 0 }, error: null }

    if (handover.handover_status === 'LOCKED' || handover.is_locked || handover.failed_attempts >= 3) {
      return {
        data: { status: 'LOCKED', attempts_remaining: 0, failed_attempts: handover.failed_attempts },
        error: null,
      }
    }

    if (handover.expires_at && new Date(handover.expires_at).getTime() < Date.now()) {
      handover.handover_status = 'expired'
      return { data: { status: 'EXPIRED', attempts_remaining: 3 - handover.failed_attempts }, error: null }
    }

    if (handover.handover_code_hash !== params.p_otp_hash) {
      handover.failed_attempts += 1
      if (handover.failed_attempts >= 3) {
        handover.is_locked = true
        handover.is_locked = true
        claim.claim_status = 'admin_review'
        db.audit_logs.push({
          id: nextUuid(),
          action: 'OTP_LOCKED_ADMIN_REVIEW',
          user_id: params.p_custodian_id,
          item_id: claim.item_id,
          claim_id: claim.id,
          new_state: { failed_attempts: handover.failed_attempts, claim_status: 'admin_review' },
          created_at: new Date().toISOString(),
        })
        return {
          data: { status: 'LOCKED', attempts_remaining: 0, failed_attempts: handover.failed_attempts },
          error: null,
        }
      }
      db.audit_logs.push({
        id: nextUuid(),
        action: 'OTP_VERIFICATION_FAILED',
        user_id: params.p_custodian_id,
        item_id: claim.item_id,
        claim_id: claim.id,
        created_at: new Date().toISOString(),
      })
      return {
        data: {
          status: 'INVALID',
          attempts_remaining: 3 - handover.failed_attempts,
          failed_attempts: handover.failed_attempts,
        },
        error: null,
      }
    }

    handover.handover_status = 'VERIFIED'
    handover.id_verified = true
    claim.claim_status = 'completed'
    const item = db.items.find((i) => i.id === claim.item_id)
    item.status = 'returned'
    item.active_claim_id = null
    item.pre_claim_status = null
    db.audit_logs.push({
      id: nextUuid(),
      action: 'ITEM_HANDED_OVER',
      user_id: params.p_custodian_id,
      item_id: item.id,
      claim_id: claim.id,
      created_at: new Date().toISOString(),
    })

    return {
      data: { status: 'VERIFIED', attempts_remaining: 3 - handover.failed_attempts, handover, claim, item },
      error: null,
    }
  }

  if (fnName === 'update_inventory_status_atomically') {
    const item = db.items.find((i) => i.id === params.p_item_id)
    if (!item) return { data: null, error: { code: 'P0001', message: 'Item not found' } }
    const allowed = {
      reported: ['in_stock', 'in_custody', 'transferred', 'disposed'],
      in_stock: ['claimed', 'returned', 'transferred', 'disposed'],
      in_custody: ['in_stock', 'claimed', 'returned', 'transferred', 'disposed'],
      claimed: ['in_stock', 'returned', 'transferred', 'disposed'],
    }
    if (!(allowed[item.status] || []).includes(params.p_new_status)) {
      return {
        data: null,
        error: { code: 'P0001', message: `Invalid status transition from ${item.status} to ${params.p_new_status}` },
      }
    }
    item.status = params.p_new_status
    if (['in_stock', 'returned', 'transferred', 'disposed'].includes(params.p_new_status)) {
      item.active_claim_id = null
      item.pre_claim_status = null
    }
    let rejectedCount = 0
    if (['disposed', 'transferred'].includes(params.p_new_status)) {
      for (const c of db.claims) {
        if (c.item_id === item.id && ['pending', 'admin_review'].includes(c.claim_status)) {
          c.claim_status = 'rejected'
          c.admin_remarks = `System: Claim automatically rejected because item was marked ${params.p_new_status}.`
          rejectedCount += 1
        }
      }
    }
    return { data: { item: { ...item }, auto_rejected_claims_count: rejectedCount }, error: null }
  }

  if (fnName === 'expire_stale_handovers') {
    const expired = []
    for (const h of db.handovers) {
      if (h.handover_status === 'pending' && !h.id_verified && h.expires_at && new Date(h.expires_at).getTime() < Date.now()) {
        h.handover_status = 'expired'
        expired.push(h.id)
        const claim = db.claims.find((c) => c.id === h.claim_id)
        if (claim && claim.claim_status === 'approved') {
          claim.claim_status = 'pending'
          const item = db.items.find((i) => i.id === claim.item_id)
          if (item && item.status === 'claimed' && item.active_claim_id === claim.id) {
            item.status = item.pre_claim_status || 'in_stock'
            item.active_claim_id = null
            item.pre_claim_status = null
          }
        }
      }
    }
    return { data: { expired_count: expired.length, handover_ids: expired }, error: null }
  }

  return { data: null, error: { code: 'PGRST202', message: 'Unknown RPC' } }
}

vi.mock('../src/lib/supabaseAdmin', () => ({
  supabaseAdmin: {
    from: (table) => buildQueryBuilder(table),
    rpc: (fnName, params) => mockRpc(fnName, params),
  },
}))

import { auditService } from '../src/services/auditService'
import { claimService, CLAIM_STATUSES, ADMIN_REVIEW_ACTIONS } from '../src/services/claimService'
import { handoverService } from '../src/services/handoverService'
import { inventoryService, INVENTORY_STATUSES } from '../src/services/inventoryService'
import { ERROR_CODES } from '../src/services/serviceUtils'
import { runExpireStaleHandovers } from '../src/jobs/expireHandovers'
import { closeRedisClient } from '../src/lib/redis'
import { checkRateLimit } from '../src/lib/rateLimiter'

beforeEach(() => {
  db = createMockDbState()
  seqCounter = 1
})

describe('Member 3 Unit Tests (Mocked DB)', () => {
  it('blocks duplicate active claims from the same claimant on the same item', async () => {
    const first = await claimService.submitClaim({
      itemId: UUIDS.itemStock,
      claimantId: UUIDS.member1,
      answers: [{ question: 'Lock screen wallpaper?', answer: 'Orange cat' }],
    })
    expect(first.success).toBe(true)

    const duplicate = await claimService.submitClaim({
      itemId: UUIDS.itemStock,
      claimantId: UUIDS.member1,
      answers: [{ question: 'Lock screen wallpaper?', answer: 'Orange cat' }],
    })
    expect(duplicate.success).toBe(false)
    expect(duplicate.code).toBe(ERROR_CODES.DUPLICATE_CLAIM)
  })

  it('blocks claims on TRANSFERRED, DISPOSED, and RETURNED items', async () => {
    for (const terminalItemId of [UUIDS.itemTransferred, UUIDS.itemDisposed, UUIDS.itemReturned]) {
      const res = await claimService.submitClaim({
        itemId: terminalItemId,
        claimantId: UUIDS.member1,
        answers: 'details',
      })
      expect(res.success).toBe(false)
      expect(res.code).toBe(ERROR_CODES.INVALID_TRANSITION)
    }
  })

  it('records hash_version and locks OTP after 3 sequential invalid attempts (mocked RPC)', async () => {
    const submitted = await claimService.submitClaim({
      itemId: UUIDS.itemStock,
      claimantId: UUIDS.member1,
      answers: [{ question: 'Lock screen wallpaper?', answer: 'Orange cat' }],
    })
    const approved = await claimService.reviewClaim({
      claimId: submitted.data.id,
      reviewerId: UUIDS.custodian,
      decision: CLAIM_STATUSES.APPROVED,
      adminRemarks: 'Verified wallpaper',
    })
    expect(approved.success).toBe(true)
    expect(approved.data.handover.otp).toMatch(/^\d{6}$/)
    expect(approved.data.handover.hashVersion).toBe(1)
    expect(db.handovers[0].handover_code_hash).toHaveLength(64)
    expect(db.handovers[0].hash_version).toBe(1)
    expect(db.handovers[0].handover_code).toBeUndefined()

    const wrongOtp = approved.data.handover.otp === '000000' ? '999999' : '000000'

    const fail1 = await handoverService.verifyHandoverOtp({
      claimId: submitted.data.id,
      otp: wrongOtp,
      custodianId: UUIDS.custodian,
    })
    expect(fail1.success).toBe(false)
    expect(fail1.code).toBe(ERROR_CODES.OTP_INVALID)
    expect(fail1.error).toContain('2 attempt(s) remaining')

    const fail2 = await handoverService.verifyHandoverOtp({
      claimId: submitted.data.id,
      otp: wrongOtp,
      custodianId: UUIDS.custodian,
    })
    expect(fail2.success).toBe(false)
    expect(fail2.code).toBe(ERROR_CODES.OTP_INVALID)
    expect(fail2.error).toContain('1 attempt(s) remaining')

    const fail3 = await handoverService.verifyHandoverOtp({
      claimId: submitted.data.id,
      otp: wrongOtp,
      custodianId: UUIDS.custodian,
    })
    expect(fail3.success).toBe(false)
    expect(fail3.code).toBe(ERROR_CODES.OTP_LOCKED)
    expect(db.claims[0].claim_status).toBe('admin_review')
    expect(db.handovers[0].is_locked).toBe(true)
    expect(db.audit_logs.some((l) => l.action === 'OTP_LOCKED_ADMIN_REVIEW')).toBe(true)
  })

  it('allows ADMIN to re-approve an ADMIN_REVIEW claim and reissue OTP', async () => {
    const submitted = await claimService.submitClaim({
      itemId: UUIDS.itemStock,
      claimantId: UUIDS.member1,
      answers: [{ question: 'Lock screen wallpaper?', answer: 'Orange cat' }],
    })
    await claimService.reviewClaim({
      claimId: submitted.data.id,
      reviewerId: UUIDS.custodian,
      decision: CLAIM_STATUSES.APPROVED,
    })

    for (let i = 0; i < 3; i += 1) {
      await handoverService.verifyHandoverOtp({
        claimId: submitted.data.id,
        otp: '000001',
        custodianId: UUIDS.custodian,
      })
    }
    expect(db.claims[0].claim_status).toBe('admin_review')

    const custodianTry = await claimService.resolveAdminReviewClaim({
      claimId: submitted.data.id,
      adminId: UUIDS.custodian,
      action: ADMIN_REVIEW_ACTIONS.REISSUE_OTP,
      remarks: 'Attempted by custodian',
    })
    expect(custodianTry.success).toBe(false)
    expect(custodianTry.code).toBe(ERROR_CODES.UNAUTHORIZED)

    const resolved = await claimService.resolveAdminReviewClaim({
      claimId: submitted.data.id,
      adminId: UUIDS.admin,
      action: ADMIN_REVIEW_ACTIONS.REISSUE_OTP,
      remarks: 'Verified student ID in person; reissuing OTP',
    })
    expect(resolved.success).toBe(true)
    expect(resolved.data.claim.claim_status).toBe('approved')
    expect(resolved.data.handover.otp).toMatch(/^\d{6}$/)

    const verified = await handoverService.verifyHandoverOtp({
      claimId: submitted.data.id,
      otp: resolved.data.handover.otp,
      custodianId: UUIDS.custodian,
    })
    expect(verified.success).toBe(true)
    expect(verified.data.claim.claim_status).toBe('completed')
    expect(verified.data.item.status).toBe('returned')
  })

  it('allows ADMIN to resolve ADMIN_REVIEW via REJECT_AND_RELEASE returning item to IN_STOCK', async () => {
    const submitted = await claimService.submitClaim({
      itemId: UUIDS.itemStock,
      claimantId: UUIDS.member1,
      answers: [{ question: 'Lock screen wallpaper?', answer: 'Orange cat' }],
    })
    await claimService.reviewClaim({
      claimId: submitted.data.id,
      reviewerId: UUIDS.custodian,
      decision: CLAIM_STATUSES.APPROVED,
    })

    for (let i = 0; i < 3; i += 1) {
      await handoverService.verifyHandoverOtp({
        claimId: submitted.data.id,
        otp: '000002',
        custodianId: UUIDS.custodian,
      })
    }

    const released = await claimService.resolveAdminReviewClaim({
      claimId: submitted.data.id,
      adminId: UUIDS.admin,
      action: ADMIN_REVIEW_ACTIONS.REJECT_AND_RELEASE,
      remarks: 'Impostor failed desk verification',
    })
    expect(released.success).toBe(true)
    expect(released.data.claim.claim_status).toBe('rejected')
    expect(released.data.item.status).toBe('in_stock')
  })

  it('rejects invalid inventory status transitions and auto-rejects pending claims on DISPOSED', async () => {
    const invalid = await inventoryService.updateInventoryStatus({
      itemId: UUIDS.itemDisposed,
      newStatus: INVENTORY_STATUSES.IN_STOCK,
      actorId: UUIDS.admin,
      remarks: 'Try resurrect',
    })
    expect(invalid.success).toBe(false)
    expect(invalid.code).toBe(ERROR_CODES.INVALID_TRANSITION)

    const pendingClaim = await claimService.submitClaim({
      itemId: UUIDS.itemStock,
      claimantId: UUIDS.member2,
      answers: 'guess',
    })
    expect(pendingClaim.success).toBe(true)

    const disposeRes = await inventoryService.updateInventoryStatus({
      itemId: UUIDS.itemStock,
      newStatus: INVENTORY_STATUSES.DISPOSED,
      actorId: UUIDS.admin,
      remarks: 'Holding period expired',
    })
    expect(disposeRes.success).toBe(true)
    expect(disposeRes.autoRejectedClaimsCount).toBe(1)
    expect(db.claims[0].claim_status).toBe('rejected')
  })

  it('handles expired OTP during verification and expires stale handovers via job', async () => {
    const submitted = await claimService.submitClaim({
      itemId: UUIDS.itemStock,
      claimantId: UUIDS.member1,
      answers: [{ question: 'Lock screen wallpaper?', answer: 'Orange cat' }],
    })
    const approved = await claimService.reviewClaim({
      claimId: submitted.data.id,
      reviewerId: UUIDS.custodian,
      decision: CLAIM_STATUSES.APPROVED,
    })

    db.handovers[0].expires_at = new Date(Date.now() - 60_000).toISOString()

    const verifyExpired = await handoverService.verifyHandoverOtp({
      claimId: submitted.data.id,
      otp: approved.data.handover.otp,
      custodianId: UUIDS.custodian,
    })
    expect(verifyExpired.success).toBe(false)
    expect(verifyExpired.code).toBe(ERROR_CODES.OTP_EXPIRED)
    expect(db.handovers[0].handover_status).toBe('expired')

    db.handovers[0].handover_status = 'pending'
    const jobRes = await runExpireStaleHandovers()
    expect(jobRes.success).toBe(true)
    expect(jobRes.data.expired_count).toBe(1)
    expect(db.claims[0].claim_status).toBe('pending')
    expect(db.items[0].status).toBe('in_stock')
  })

  it('enforces pagination bounds and returns metadata for getAuditLogs and getExpectedInStockItems', async () => {
    for (let i = 0; i < 25; i += 1) {
      db.audit_logs.push({
        id: nextUuid(),
        action: 'CLAIM_SUBMITTED',
        user_id: UUIDS.member1,
        item_id: UUIDS.itemStock,
        created_at: new Date(Date.now() + i * 1000).toISOString(),
      })
    }

    const page2 = await auditService.getAuditLogs({
      adminId: UUIDS.admin,
      page: 2,
      pageSize: 10,
    })
    expect(page2.success).toBe(true)
    expect(page2.data).toHaveLength(10)
    expect(page2.count).toBe(25)
    expect(page2.page).toBe(2)
    expect(page2.totalPages).toBe(3)

    const clampedInv = await inventoryService.getExpectedInStockItems({
      page: -5,
      pageSize: 9999,
    })
    expect(clampedInv.success).toBe(true)
    expect(clampedInv.page).toBe(1)
    expect(clampedInv.pageSize).toBe(100)
    expect(clampedInv.count).toBe(1)
    expect(clampedInv.totalPages).toBe(1)
  })

  it('invokes approve_claim_atomically even when autoGenerateOtp is false and fails loudly when RPC is missing or null', async () => {
    const submitted = await claimService.submitClaim({
      itemId: UUIDS.itemStock,
      claimantId: UUIDS.member1,
      answers: [{ question: 'Lock screen wallpaper?', answer: 'Orange cat' }],
    })

    const noOtpApproval = await claimService.reviewClaim({
      claimId: submitted.data.id,
      reviewerId: UUIDS.admin,
      decision: CLAIM_STATUSES.APPROVED,
      autoGenerateOtp: false,
    })
    expect(noOtpApproval.success).toBe(true)
    expect(noOtpApproval.data.claim.claim_status).toBe('approved')
    expect(noOtpApproval.data.handover).toBeNull()

    const submitted2 = await claimService.submitClaim({
      itemId: UUIDS.itemStock,
      claimantId: UUIDS.member2,
      answers: 'test',
    })
    expect(submitted2.success).toBe(false) // item is CLAIMED now

    // Reset item & claim for missing/null RPC checks
    db.items[0].status = 'in_stock'
    db.items[0].active_claim_id = null
    db.claims[0].claim_status = 'pending'

    db.rpcMissing = true
    const missingRes = await claimService.reviewClaim({
      claimId: db.claims[0].id,
      reviewerId: UUIDS.admin,
      decision: CLAIM_STATUSES.APPROVED,
    })
    expect(missingRes.success).toBe(false)
    expect(missingRes.code).toBe(ERROR_CODES.RPC_UNAVAILABLE)

    db.rpcMissing = false
    db.rpcReturnNull = true
    const nullRes = await claimService.reviewClaim({
      claimId: db.claims[0].id,
      reviewerId: UUIDS.admin,
      decision: CLAIM_STATUSES.APPROVED,
    })
    expect(nullRes.success).toBe(false)
    expect(nullRes.code).toBe(ERROR_CODES.RPC_UNAVAILABLE)
  })

  it('fails fast at startup when HANDOVER_OTP_PEPPER is missing or shorter than 32 chars', async () => {
    const prevPepper = process.env.HANDOVER_OTP_PEPPER
    try {
      vi.resetModules()
      delete process.env.HANDOVER_OTP_PEPPER
      await expect(import('../src/services/handoverService.js?missing=1')).rejects.toThrow(
        /HANDOVER_OTP_PEPPER/
      )

      vi.resetModules()
      process.env.HANDOVER_OTP_PEPPER = 'short-pepper'
      await expect(import('../src/services/handoverService.js?short=1')).rejects.toThrow(
        /at least 32 characters/
      )
    } finally {
      process.env.HANDOVER_OTP_PEPPER = prevPepper
      vi.resetModules()
    }
  })

  it('fails open with warning and minimal latency when REDIS_URL is unset or Redis is stopped', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const prevUrl = process.env.REDIS_URL
    const prevHost = process.env.REDIS_HOST

    try {
      await closeRedisClient()
      delete process.env.REDIS_URL
      delete process.env.REDIS_HOST

      const unsetRes = await checkRateLimit({ key: 'rl:test:unset', max: 5, windowSec: 60 })
      expect(unsetRes.allowed).toBe(true)
      expect(unsetRes.bypassed).toBe(true)
      expect(warnSpy).toHaveBeenCalled()

      // Stopped/unreachable Redis port with short timeouts must fail open without hanging
      await closeRedisClient()
      process.env.REDIS_URL = 'redis://127.0.0.1:6399'
      process.env.REDIS_CONNECT_TIMEOUT_MS = '200'
      process.env.REDIS_COMMAND_TIMEOUT_MS = '200'

      const started = Date.now()
      const downRes = await checkRateLimit({ key: 'rl:test:down', max: 5, windowSec: 60 })
      const elapsed = Date.now() - started

      expect(downRes.allowed).toBe(true)
      expect(downRes.bypassed).toBe(true)
      expect(elapsed).toBeLessThan(2500)
    } finally {
      await closeRedisClient()
      if (prevUrl === undefined) delete process.env.REDIS_URL
      else process.env.REDIS_URL = prevUrl
      if (prevHost === undefined) delete process.env.REDIS_HOST
      else process.env.REDIS_HOST = prevHost
      warnSpy.mockRestore()
    }
  })

  it('blocks a reporter from claiming their own found item', async () => {
    const ownClaimRes = await claimService.submitClaim({
      itemId: UUIDS.itemStock,
      claimantId: UUIDS.custodian,
      answers: { answer: 'Orange cat' },
    })
    expect(ownClaimRes.success).toBe(false)
    expect(ownClaimRes.code).toBe(ERROR_CODES.UNAUTHORIZED)
  })
})
