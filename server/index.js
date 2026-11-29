import express from 'express'
import { createClient } from '@supabase/supabase-js'
import { findMatches } from '../src/lib/matching.js'
import { supabaseAdmin } from '../src/lib/supabaseAdmin.js'
import { auditService } from '../src/services/auditService.js'
import { claimService, CLAIM_STATUSES } from '../src/services/claimService.js'
import { handoverService } from '../src/services/handoverService.js'
import { inventoryService } from '../src/services/inventoryService.js'
import { ERROR_CODES } from '../src/services/serviceUtils.js'

const PORT = Number(process.env.API_PORT || process.env.PORT || 3001)
const PHOTO_REVEAL_MIN_SCORE = 50

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error('Server startup error: SUPABASE_URL and SUPABASE_ANON_KEY must be set.')
}

// Anon client used strictly to verify caller Bearer JWTs via supabase.auth.getUser(token)
const supabaseAuthVerifier = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

function createUserClient(token) {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  })
}

// Canonical public projection for items (supabase/schema.sql). `hidden_details`
// is deliberately absent, and there is no `custodian_id` column.
const SAFE_ITEM_COLUMNS =
  'id, type, category, title, description, color, brand, date_lost_or_found, location, photo_url, created_by, status, tag_number, shelf_location, created_at'

function mapErrorStatus(code) {
  switch (code) {
    case ERROR_CODES.VALIDATION_ERROR:
    case ERROR_CODES.OTP_INVALID:
    case ERROR_CODES.OTP_EXPIRED:
    case ERROR_CODES.ID_VERIFICATION_REQUIRED:
      return 400
    case ERROR_CODES.UNAUTHORIZED:
      return 403
    case ERROR_CODES.NOT_FOUND:
      return 404
    case ERROR_CODES.DUPLICATE_CLAIM:
    case ERROR_CODES.DUPLICATE_CONFLICT:
    case ERROR_CODES.INVALID_TRANSITION:
      return 409
    case ERROR_CODES.OTP_LOCKED:
      return 423
    case ERROR_CODES.RATE_LIMITED:
      return 429
    default:
      return 500
  }
}

function sendServiceResult(res, result, successStatus = 200) {
  if (result?.success) {
    return res.status(successStatus).json(result)
  }
  const status = mapErrorStatus(result?.code)
  return res.status(status).json({
    success: false,
    error: result?.error || 'Request failed.',
    code: result?.code || ERROR_CODES.INTERNAL_ERROR,
  })
}

/**
 * Verifies Bearer JWT with the anon client, then fetches the user's role from `profiles`
 * using `supabaseAdmin`. Attaches `req.auth = { userId, role, email }`.
 */
async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization || ''
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, error: 'Missing Bearer token.', code: 'UNAUTHENTICATED' })
    }

    const token = authHeader.slice('Bearer '.length).trim()
    if (!token) {
      return res.status(401).json({ success: false, error: 'Empty Bearer token.', code: 'UNAUTHENTICATED' })
    }

    const { data: authData, error: authErr } = await supabaseAuthVerifier.auth.getUser(token)
    if (authErr || !authData?.user) {
      return res.status(401).json({ success: false, error: 'Invalid or expired token.', code: 'UNAUTHENTICATED' })
    }

    const { data: profile, error: profErr } = await supabaseAdmin
      .from('profiles')
      .select('id, role, email, full_name')
      .eq('id', authData.user.id)
      .single()

    if (profErr || !profile) {
      return res.status(403).json({ success: false, error: 'User profile not found.', code: ERROR_CODES.UNAUTHORIZED })
    }

    req.auth = {
      userId: profile.id,
      token,
      // profiles.role is lowercase ('member'/'custodian'/'admin'); the route
      // guards in this server compare uppercase constants.
      role: String(profile.role || 'member').toUpperCase(),
      email: profile.email,
      fullName: profile.full_name,
    }
    return next()
  } catch (err) {
    console.error('[AuthMiddlewareError]', err?.message || err)
    return res.status(500).json({ success: false, error: 'Authentication error.', code: ERROR_CODES.INTERNAL_ERROR })
  }
}

function requireRole(allowedRoles) {
  const normalized = allowedRoles.map((r) => String(r).toLowerCase())
  return (req, res, next) => {
    const userRole = String(req.auth?.role || '').toLowerCase()
    if (!req.auth || !normalized.includes(userRole)) {
      return res.status(403).json({
        success: false,
        error: `Forbidden: requires role in [${allowedRoles.join(', ')}].`,
        code: ERROR_CODES.UNAUTHORIZED,
      })
    }
    return next()
  }
}

export const app = express()
const DEFAULT_ALLOWED_ORIGINS = [
  'https://sooryanshthegreat.github.io',
  'http://localhost:5173',
  'http://localhost:4173',
]
const extraOrigins = String(process.env.CORS_ORIGIN || process.env.FRONTEND_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean)
const ALLOWED_ORIGINS = new Set([...DEFAULT_ALLOWED_ORIGINS, ...extraOrigins])

app.use((req, res, next) => {
  const origin = req.headers.origin
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  }
  if (req.method === 'OPTIONS') {
    return res.status(204).end()
  }
  return next()
})

app.use(express.json({ limit: '256kb' }))

app.get('/api/health', (_req, res) => {
  res.json({ ok: true })
})

app.get('/api/auth/me', authenticate, (req, res) => {
  res.json({ success: true, data: req.auth })
})

// Safe item list & lost-item matches for signed-in users (never exposes hidden_details)
app.get('/api/items', authenticate, async (req, res) => {
  try {
    let query = supabaseAdmin
      .from('items')
      .select(SAFE_ITEM_COLUMNS)
      .order('created_at', { ascending: false })
      .limit(100)
    if (req.query.type) query = query.eq('type', String(req.query.type).toLowerCase())
    if (req.query.mine === '1') query = query.eq('created_by', req.auth.userId)

    const { data, error } = await query
    if (error) {
      return res.status(500).json({ success: false, error: 'Failed to load items.', code: ERROR_CODES.DATABASE_ERROR })
    }
    return res.json({ success: true, data: data || [] })
  } catch (err) {
    console.error('[GET /api/items]', err)
    return res.status(500).json({ success: false, error: 'Failed to load items.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

app.get('/api/items/:itemId/questions', authenticate, async (req, res) => {
  const result = await claimService.getOwnershipQuestions(req.params.itemId)
  return sendServiceResult(res, result)
})

// GET /api/matches?lostItemId= (any signed-in user)
app.get('/api/matches', authenticate, async (req, res) => {
  try {
    const lostItemId = String(req.query.lostItemId || '').trim()
    if (!lostItemId) {
      return res.status(400).json({
        success: false,
        error: 'lostItemId query parameter is required.',
        code: ERROR_CODES.VALIDATION_ERROR,
      })
    }

    const { data: lostItem, error: lostErr } = await supabaseAdmin
      .from('items')
      .select(SAFE_ITEM_COLUMNS)
      .eq('id', lostItemId)
      .single()

    if (lostErr || !lostItem) {
      return res.status(404).json({ success: false, error: 'Lost item not found.', code: ERROR_CODES.NOT_FOUND })
    }

    const { data: foundItems, error: foundErr } = await supabaseAdmin
      .from('items')
      .select(SAFE_ITEM_COLUMNS)
      .eq('type', 'found')
      .not('status', 'in', '("returned","disposed","transferred","claimed")')

    if (foundErr) {
      return res.status(500).json({ success: false, error: 'Failed to fetch found items.', code: ERROR_CODES.DATABASE_ERROR })
    }

    const matches = findMatches(lostItem, foundItems || [])
    return res.json({ success: true, data: matches })
  } catch (err) {
    console.error('[GET /api/matches]', err)
    return res.status(500).json({ success: false, error: 'Matching failed.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

// Claimant routes (claimantId ALWAYS from verified JWT)
app.post('/api/claims', authenticate, async (req, res) => {
  const { itemId, answers, proofUrl } = req.body || {}
  const result = await claimService.submitClaim({
    itemId,
    claimantId: req.auth.userId,
    answers,
    proofUrl,
  })
  return sendServiceResult(res, result, 201)
})

app.get('/api/items/:itemId/photo-url', authenticate, async (req, res) => {
  const itemId = String(req.params.itemId || '').trim()
  const { data: allowed, error: permErr } = await supabaseAdmin.rpc(
    'can_view_original_item_photo',
    { p_item_id: itemId, p_user_id: req.auth.userId }
  )
  if (permErr) {
    return res.status(400).json({ success: false, error: permErr.message })
  }
  if (!allowed) {
    return res.status(403).json({
      success: false,
      error: 'You are not authorized to view the original photo for this item.',
      code: ERROR_CODES.UNAUTHORIZED,
    })
  }

  const { data: item, error: itemErr } = await supabaseAdmin
    .from('items')
    .select('id, type, photo_url, original_photo_path')
    .eq('id', itemId)
    .single()
  if (itemErr || !item) {
    return res.status(404).json({ success: false, error: 'Item not found.', code: ERROR_CODES.NOT_FOUND })
  }

  if (item.type === 'lost') {
    return res.json({ success: true, data: { url: item.photo_url || null, signed: false } })
  }

  const origPath = item.original_photo_path
  if (!origPath) {
    return res.json({ success: true, data: { url: null, signed: false } })
  }
  if (/^https?:\/\//i.test(origPath)) {
    return res.json({ success: true, data: { url: origPath, signed: false } })
  }

  const { data: signedData, error: signErr } = await supabaseAdmin.storage
    .from('found-item-originals')
    .createSignedUrl(origPath, 60)

  if (signErr || !signedData?.signedUrl) {
    return res.status(500).json({
      success: false,
      error: signErr?.message || 'Failed to generate signed photo URL.',
    })
  }

  return res.json({ success: true, data: { url: signedData.signedUrl, signed: true, expiresIn: 60 } })
})

app.get('/api/claims/mine', authenticate, async (req, res) => {
  const result = await claimService.getClaimsByUser(req.auth.userId)
  if (result.success && Array.isArray(result.data) && result.data.length > 0) {
    const claimIds = result.data.map((c) => c.id)
    const { data: reveals } = await supabaseAdmin
      .from('photo_reveals')
      .select('id, claim_id, item_id, revealed_at, expires_at, claimant_response, responded_at')
      .in('claim_id', claimIds)
      .order('revealed_at', { ascending: false })
    if (Array.isArray(reveals)) {
      const latestByClaim = {}
      for (const r of reveals) {
        if (!latestByClaim[r.claim_id]) latestByClaim[r.claim_id] = r
      }
      result.data = result.data.map((c) => ({ ...c, photo_reveal: latestByClaim[c.id] || null }))
    }
  }
  return sendServiceResult(res, result)
})

app.post('/api/claims/:id/photo-reveal/respond', authenticate, async (req, res) => {
  const userClient = createUserClient(req.auth.token)
  const { data, error } = await userClient.rpc('respond_to_photo_reveal', {
    p_claim_id: req.params.id,
    p_confirmed: Boolean(req.body?.confirmed),
  })
  if (error) {
    return res.status(400).json({ success: false, error: error.message })
  }
  return res.json({ success: true, data })
})

// Admin/Custodian claim routes (reviewerId/adminId ALWAYS from verified JWT)
app.get('/api/admin/claims', authenticate, requireRole(['ADMIN', 'CUSTODIAN']), async (req, res) => {
  const status = req.query.status ? String(req.query.status) : null
  const result = await claimService.listClaims({
    reviewerId: req.auth.userId,
    status,
  })
  return sendServiceResult(res, result)
})

app.get('/api/admin/claims/:id', authenticate, requireRole(['ADMIN', 'CUSTODIAN']), async (req, res) => {
  const [claimRes, evalRes, revealRes] = await Promise.all([
    claimService.getClaimById(req.params.id),
    claimService.validateOwnershipAnswers(req.params.id, req.auth.userId),
    supabaseAdmin
      .from('photo_reveals')
      .select('id, claim_id, item_id, revealed_at, expires_at, claimant_response, responded_at')
      .eq('claim_id', req.params.id)
      .order('revealed_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ])
  if (!claimRes.success) return sendServiceResult(res, claimRes)
  return res.json({
    success: true,
    data: {
      claim: claimRes.data,
      verification: evalRes.success ? evalRes.data : null,
      photo_reveal: revealRes?.data || null,
      revealMinScore: PHOTO_REVEAL_MIN_SCORE,
    },
  })
})

app.post('/api/admin/claims/:id/reveal-photo', authenticate, requireRole(['ADMIN', 'CUSTODIAN']), async (req, res) => {
  const evalRes = await claimService.validateOwnershipAnswers(req.params.id, req.auth.userId)
  if (!evalRes.success) {
    return sendServiceResult(res, evalRes)
  }
  const matchScore = Number(evalRes.data?.evaluation?.matchScore ?? 0)
  if (matchScore < PHOTO_REVEAL_MIN_SCORE) {
    return res.status(400).json({
      success: false,
      error: `Match score (${matchScore}%) is below the ${PHOTO_REVEAL_MIN_SCORE}% threshold required to reveal the photo.`,
      code: ERROR_CODES.VALIDATION_ERROR,
    })
  }

  const userClient = createUserClient(req.auth.token)
  const { data, error } = await userClient.rpc('reveal_photo_to_claimant', {
    p_claim_id: req.params.id,
    p_match_score: Math.round(matchScore),
  })
  if (error) {
    return res.status(400).json({ success: false, error: error.message })
  }
  return res.json({ success: true, data })
})

app.post('/api/admin/claims/:id/review', authenticate, requireRole(['ADMIN', 'CUSTODIAN']), async (req, res) => {
  const { action, remarks } = req.body || {}
  const normalizedAction = String(action || '').toLowerCase()
  let decision
  if (normalizedAction === 'approve' || normalizedAction === 'approved') {
    decision = CLAIM_STATUSES.APPROVED
  } else if (normalizedAction === 'reject' || normalizedAction === 'rejected') {
    decision = CLAIM_STATUSES.REJECTED
  } else {
    return res.status(400).json({
      success: false,
      error: "action must be 'approve' or 'reject'.",
      code: ERROR_CODES.VALIDATION_ERROR,
    })
  }

  const result = await claimService.reviewClaim({
    claimId: req.params.id,
    reviewerId: req.auth.userId,
    decision,
    adminRemarks: remarks || '',
    autoGenerateOtp: true,
    rejectCompetingClaims: true,
  })
  return sendServiceResult(res, result)
})

app.post('/api/admin/claims/:id/resolve', authenticate, requireRole(['ADMIN']), async (req, res) => {
  const { action, remarks } = req.body || {}
  const result = await claimService.resolveAdminReviewClaim({
    claimId: req.params.id,
    adminId: req.auth.userId,
    action,
    remarks: remarks || '',
  })
  return sendServiceResult(res, result)
})

// Handover route (custodianId ALWAYS from verified JWT)
app.post('/api/handover/verify', authenticate, requireRole(['CUSTODIAN', 'ADMIN']), async (req, res) => {
  const { claimId, otp, idVerified = true, remarks = '' } = req.body || {}
  const result = await handoverService.verifyHandoverOtp({
    claimId,
    otp,
    custodianId: req.auth.userId,
    idVerified,
    ipAddress: req.ip || null,
    remarks,
  })
  return sendServiceResult(res, result)
})

// Inventory routes (actorId ALWAYS from verified JWT)
app.get('/api/admin/inventory', authenticate, requireRole(['CUSTODIAN', 'ADMIN']), async (req, res) => {
  const result = await inventoryService.listInventory({
    search: req.query.search ? String(req.query.search) : undefined,
    category: req.query.category ? String(req.query.category) : undefined,
    status: req.query.status ? String(req.query.status) : undefined,
    page: req.query.page,
    pageSize: req.query.pageSize,
  })
  return sendServiceResult(res, result)
})

app.post('/api/admin/inventory/:id/status', authenticate, requireRole(['CUSTODIAN', 'ADMIN']), async (req, res) => {
  const { status, remarks, transferDestination } = req.body || {}
  const result = await inventoryService.updateInventoryStatus({
    itemId: req.params.id,
    newStatus: status,
    actorId: req.auth.userId,
    remarks: remarks || '',
    transferDestination: transferDestination || null,
  })
  return sendServiceResult(res, result)
})

// Audit route (ADMIN only; adminId ALWAYS from verified JWT)
app.get('/api/admin/audit', authenticate, requireRole(['ADMIN']), async (req, res) => {
  const result = await auditService.getAuditLogs({
    adminId: req.auth.userId,
    page: req.query.page,
    pageSize: req.query.pageSize || 20,
    itemId: req.query.itemId ? String(req.query.itemId) : undefined,
    actionType: req.query.actionType ? String(req.query.actionType) : undefined,
  })
  return sendServiceResult(res, result)
})

// Dashboard summary route (ADMIN/CUSTODIAN)
app.get('/api/admin/dashboard', authenticate, requireRole(['ADMIN', 'CUSTODIAN']), async (req, res) => {
  const result = await inventoryService.getDashboardSummary({ actorId: req.auth.userId })
  return sendServiceResult(res, result)
})

const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('index.js')

if (isDirectRun) {
  app.listen(PORT, () => {
    console.log(`[API] Member 3 API server listening on http://localhost:${PORT}`)
  })
}

export default app
