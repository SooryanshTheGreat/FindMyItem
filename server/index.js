import express from 'express'
import helmet from 'helmet'
import cors from 'cors'
import rateLimit from 'express-rate-limit'
import { createClient } from '@supabase/supabase-js'
import { findMatches } from '../src/lib/matching.js'
import { supabaseAdmin } from '../src/lib/supabaseAdmin.js'
import { auditService } from '../src/services/auditService.js'
import { claimService, CLAIM_STATUSES } from '../src/services/claimService.js'
import { handoverService } from '../src/services/handoverService.js'
import { inventoryService } from '../src/services/inventoryService.js'
import { FOUND_ORIGINALS_BUCKET, processAndUploadItemPhoto } from '../src/services/photoPipeline.js'
import { processAndUploadEvidence, getEvidenceSignedUrl } from '../src/services/evidenceService.js'
import { enrichItemsWithReporter } from '../src/services/reporterDisplay.js'
import { ERROR_CODES, validateUuid } from '../src/services/serviceUtils.js'

const PORT = Number(process.env.API_PORT || process.env.PORT || 3001)

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error('Server startup error: SUPABASE_URL and SUPABASE_ANON_KEY must be set.')
}

// Anon client used strictly to verify caller Bearer JWTs via supabase.auth.getUser(token)
const supabaseAuthVerifier = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

// Canonical public projection for items (supabase/schema.sql). `hidden_details`
// is deliberately absent, and there is no `custodian_id` column.
const SAFE_ITEM_COLUMNS =
  'id, type, category, title, description, color, brand, date_lost_or_found, location, photo_url, created_by, logged_by_staff_id, proxy_reporter_id, reporter_student_id, status, tag_number, shelf_location, reward_amount_inr, reward_note, reward_status, created_at'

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
app.set('trust proxy', 1)
app.use(helmet())

const DEFAULT_ALLOWED_ORIGINS = [
  'https://sooryanshthegreat.github.io',
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:4173',
]
const envOrigins = String(process.env.CORS_ALLOWLIST || process.env.CORS_ORIGIN || process.env.FRONTEND_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter((origin) => origin && origin !== '*')
const ALLOWED_ORIGINS = new Set(envOrigins.length > 0 ? envOrigins : DEFAULT_ALLOWED_ORIGINS)

app.use(
  cors({
    origin(origin, callback) {
      // Allow same-origin / server-to-server requests (no Origin header) or explicitly allowlisted origins
      if (!origin || ALLOWED_ORIGINS.has(origin.replace(/\/+$/, ''))) {
        return callback(null, true)
      }
      const err = new Error('Origin not allowed by CORS policy.')
      err.status = 403
      return callback(err)
    },
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
)

const rateWindowMs = Number(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000
const rateGeneralMax = Number(process.env.RATE_LIMIT_GENERAL_MAX) || 600
const rateAdminMax = Number(process.env.RATE_LIMIT_ADMIN_MAX) || 300
const rateSensitiveMax = Number(process.env.RATE_LIMIT_SENSITIVE_MAX) || 45

const generalLimiter = rateLimit({
  windowMs: rateWindowMs,
  max: rateGeneralMax,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) =>
    req.path.startsWith('/claims') ||
    req.path.startsWith('/handover/verify') ||
    req.path.startsWith('/admin'),
  message: { success: false, error: 'Too many requests. Please try again later.', code: ERROR_CODES.RATE_LIMITED },
})

const adminLimiter = rateLimit({
  windowMs: rateWindowMs,
  max: rateAdminMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Admin rate limit exceeded.', code: ERROR_CODES.RATE_LIMITED },
})

const strictLimiter = rateLimit({
  windowMs: rateWindowMs,
  max: rateSensitiveMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Rate limit exceeded for sensitive endpoint.', code: ERROR_CODES.RATE_LIMITED },
})

app.use('/api', generalLimiter)
app.use('/api/admin', adminLimiter)
app.use(['/api/claims', '/api/handover/verify'], strictLimiter)
app.use(express.json({ limit: '100kb' }))

app.get('/api/health', (_req, res) => {
  res.json({ ok: true })
})

app.post(
  '/api/uploads/claim-evidence',
  authenticate,
  express.raw({
    type: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'application/octet-stream'],
    limit: '5mb',
  }),
  async (req, res) => {
    try {
      const filename = String(req.query.filename || req.headers['x-filename'] || 'evidence')
      const result = await processAndUploadEvidence(req.body, {
        userId: req.auth.userId,
        filename,
      })
      return res.status(201).json({ success: true, data: result })
    } catch (err) {
      return res.status(400).json({
        success: false,
        error: err?.message || 'Failed to upload evidence.',
        code: ERROR_CODES.VALIDATION_ERROR,
      })
    }
  }
)

app.get(
  '/api/admin/evidence-url',
  authenticate,
  requireRole(['ADMIN', 'CUSTODIAN']),
  async (req, res) => {
    try {
      const path = String(req.query.path || '').trim()
      if (!path || path.includes('..') || path.startsWith('/')) {
        return res.status(400).json({ success: false, error: 'Invalid evidence path.', code: ERROR_CODES.VALIDATION_ERROR })
      }
      const signedUrl = await getEvidenceSignedUrl(path, 300)
      if (!signedUrl) {
        return res.status(404).json({ success: false, error: 'Failed to generate signed URL.', code: ERROR_CODES.NOT_FOUND })
      }
      return res.json({ success: true, data: { signedUrl } })
    } catch {
      return res.status(500).json({ success: false, error: 'Internal error signing URL.', code: ERROR_CODES.INTERNAL_ERROR })
    }
  }
)

app.post(
  '/api/uploads/item-photo',
  authenticate,
  express.raw({
    type: ['image/jpeg', 'image/png', 'image/webp', 'application/octet-stream'],
    limit: '4mb',
  }),
  async (req, res) => {
    try {
      const itemType = String(req.query.type || req.headers['x-item-type'] || 'found')
      const result = await processAndUploadItemPhoto(req.body, {
        itemType,
        userId: req.auth.userId,
      })
      return res.status(201).json({ success: true, data: result })
    } catch (err) {
      const status = err?.status === 400 ? 400 : 500
      return res.status(status).json({
        success: false,
        error: err?.message || 'Failed to process uploaded photo.',
        code: status === 400 ? ERROR_CODES.VALIDATION_ERROR : ERROR_CODES.INTERNAL_ERROR,
      })
    }
  }
)

app.get('/api/auth/me', authenticate, (req, res) => {
  res.json({ success: true, data: req.auth })
})

// Safe item list & lost-item matches for signed-in users (never exposes hidden_details)
app.get('/api/items', authenticate, async (req, res) => {
  try {
    const isStaff = ['ADMIN', 'CUSTODIAN'].includes(req.auth.role)
    let query = supabaseAdmin
      .from('items')
      .select(SAFE_ITEM_COLUMNS)
      .order('created_at', { ascending: false })
      .limit(100)
    if (req.query.type) {
      const normalizedType = String(req.query.type).trim().toLowerCase()
      if (normalizedType !== 'lost' && normalizedType !== 'found') {
        return res.status(400).json({
          success: false,
          error: 'Invalid type parameter. Must be lost or found.',
          code: ERROR_CODES.VALIDATION_ERROR,
        })
      }
      query = query.eq('type', normalizedType)
    }
    if (req.query.mine === '1') {
      if (req.query.includeProxy === '1' && isStaff) {
        query = query.or(`created_by.eq.${req.auth.userId},logged_by_staff_id.eq.${req.auth.userId}`)
      } else {
        query = query.eq('created_by', req.auth.userId)
      }
    }
    if (req.query.open === '1') {
      query = query.not('status', 'in', '("returned","disposed","transferred","removed")')
    }

    const { data, error } = await query
    if (error) {
      console.error('[GET /api/items] DB error:', error.message)
      return res.status(500).json({ success: false, error: 'Failed to load items.', code: ERROR_CODES.DATABASE_ERROR })
    }
    const enriched = await enrichItemsWithReporter(data || [], { isStaff })
    return res.json({ success: true, data: enriched })
  } catch (err) {
    console.error('[GET /api/items]', err)
    return res.status(500).json({ success: false, error: 'Failed to load items.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

app.get('/api/items/:itemId', authenticate, async (req, res) => {
  try {
    const idCheck = validateUuid(req.params.itemId, 'itemId')
    if (!idCheck.valid) {
      return res.status(400).json({ success: false, error: idCheck.error, code: ERROR_CODES.VALIDATION_ERROR })
    }
    const isStaff = ['ADMIN', 'CUSTODIAN'].includes(req.auth.role)
    const { data, error } = await supabaseAdmin
      .from('items')
      .select(SAFE_ITEM_COLUMNS)
      .eq('id', idCheck.value)
      .single()

    if (error || !data) {
      return res.status(404).json({ success: false, error: 'Item not found.', code: ERROR_CODES.NOT_FOUND })
    }
    const [enriched] = await enrichItemsWithReporter([data], { isStaff })
    return res.json({ success: true, data: enriched })
  } catch (err) {
    console.error('[GET /api/items/:itemId]', err)
    return res.status(500).json({ success: false, error: 'Failed to load item.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

app.get('/api/items/:itemId/questions', authenticate, async (req, res) => {
  const result = await claimService.getOwnershipQuestions(req.params.itemId)
  return sendServiceResult(res, result)
})

app.get('/api/items/:itemId/private-details', authenticate, async (req, res) => {
  try {
    const idCheck = validateUuid(req.params.itemId, 'itemId')
    if (!idCheck.valid) {
      return res.status(400).json({ success: false, error: idCheck.error, code: ERROR_CODES.VALIDATION_ERROR })
    }
    const itemId = idCheck.value
    const { data: item, error } = await supabaseAdmin
      .from('items')
      .select('id, created_by, hidden_details')
      .eq('id', itemId)
      .single()

    if (error || !item) {
      return res.status(404).json({ success: false, error: 'Item not found.', code: ERROR_CODES.NOT_FOUND })
    }
    const isStaff = req.auth.role === 'ADMIN' || req.auth.role === 'CUSTODIAN'
    const isReporter = item.created_by === req.auth.userId
    if (!isStaff && !isReporter) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: only the reporter or desk staff may view private verification details.',
        code: ERROR_CODES.UNAUTHORIZED,
      })
    }
    return res.json({ success: true, data: item })
  } catch (err) {
    console.error('[GET /api/items/:itemId/private-details]', err)
    return res.status(500).json({ success: false, error: 'Failed to load private details.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

app.get('/api/items/:itemId/photo', authenticate, async (req, res) => {
  res.set('Cache-Control', 'no-store, private')
  try {
    const itemId = String(req.params.itemId || '').trim()
    const { data: canView, error: rpcErr } = await supabaseAdmin.rpc('can_view_original_item_photo', {
      p_item_id: itemId,
      p_user_id: req.auth.userId,
    })

    if (rpcErr) {
      return res.status(400).json({ success: false, error: 'Invalid item ID.', code: ERROR_CODES.VALIDATION_ERROR })
    }
    if (!canView) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: you are not authorized to view the original item photo.',
        code: ERROR_CODES.UNAUTHORIZED,
      })
    }

    const { data: item, error: itemErr } = await supabaseAdmin
      .from('items')
      .select('id, type, original_photo_path')
      .eq('id', itemId)
      .single()

    if (itemErr || !item) {
      return res.status(404).json({ success: false, error: 'Item not found.', code: ERROR_CODES.NOT_FOUND })
    }
    if (!item.original_photo_path) {
      return res.status(404).json({
        success: false,
        error: 'No original photo stored for this item.',
        code: ERROR_CODES.NOT_FOUND,
      })
    }

    const { data: signedData, error: signErr } = await supabaseAdmin.storage
      .from(FOUND_ORIGINALS_BUCKET)
      .createSignedUrl(item.original_photo_path, 60)

    if (signErr || !signedData?.signedUrl) {
      return res.status(500).json({
        success: false,
        error: 'Failed to generate signed photo URL.',
        code: ERROR_CODES.INTERNAL_ERROR,
      })
    }

    return res.json({
      success: true,
      data: {
        signedUrl: signedData.signedUrl,
        expiresIn: 60,
      },
    })
  } catch (err) {
    console.error('[GET /api/items/:itemId/photo]', err)
    return res.status(500).json({ success: false, error: 'Failed to load original photo.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

// GET /api/matches?lostItemId= (owner or staff only)
app.get('/api/matches', authenticate, async (req, res) => {
  try {
    const idCheck = validateUuid(req.query.lostItemId, 'lostItemId')
    if (!idCheck.valid) {
      return res.status(400).json({
        success: false,
        error: idCheck.error || 'Valid lostItemId query parameter is required.',
        code: ERROR_CODES.VALIDATION_ERROR,
      })
    }
    const lostItemId = idCheck.value

    const { data: lostItem, error: lostErr } = await supabaseAdmin
      .from('items')
      .select(SAFE_ITEM_COLUMNS)
      .eq('id', lostItemId)
      .single()

    if (lostErr || !lostItem) {
      return res.status(404).json({ success: false, error: 'Lost item not found.', code: ERROR_CODES.NOT_FOUND })
    }

    const isStaff = ['ADMIN', 'CUSTODIAN'].includes(req.auth.role)
    if (!isStaff && lostItem.created_by !== req.auth.userId) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: you can only view matches for your own lost reports.',
        code: ERROR_CODES.UNAUTHORIZED,
      })
    }

    const { data: foundItems, error: foundErr } = await supabaseAdmin
      .from('items')
      .select(SAFE_ITEM_COLUMNS)
      .eq('type', 'found')
      .not('status', 'in', '("returned","disposed","transferred","removed","claimed")')

    if (foundErr) {
      console.error('[GET /api/matches] DB error:', foundErr.message)
      return res.status(500).json({ success: false, error: 'Failed to fetch found items.', code: ERROR_CODES.DATABASE_ERROR })
    }

    const matches = findMatches(lostItem, foundItems || [])
    const enrichedItems = await enrichItemsWithReporter(
      matches.map((m) => m.item),
      { isStaff }
    )
    const itemById = new Map(enrichedItems.map((it) => [it.id, it]))
    const enrichedMatches = matches.map((m) => ({
      ...m,
      item: itemById.get(m.item.id) || m.item,
    }))
    return res.json({ success: true, data: enrichedMatches })
  } catch (err) {
    console.error('[GET /api/matches]', err)
    return res.status(500).json({ success: false, error: 'Matching failed.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

// Claimant routes (claimantId ALWAYS from verified JWT)
app.post('/api/claims', authenticate, async (req, res) => {
  const { itemId, answers, evidence } = req.body || {}
  const result = await claimService.submitClaim({
    itemId,
    claimantId: req.auth.userId,
    answers,
    evidence,
  })
  return sendServiceResult(res, result, 201)
})

app.get('/api/claims/mine', authenticate, async (req, res) => {
  const result = await claimService.getClaimsByUser(req.auth.userId)
  return sendServiceResult(res, result)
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
  const [claimRes, evalRes] = await Promise.all([
    claimService.getClaimById(req.params.id),
    claimService.validateOwnershipAnswers(req.params.id, req.auth.userId),
  ])
  if (!claimRes.success) return sendServiceResult(res, claimRes)
  return res.json({
    success: true,
    data: {
      claim: claimRes.data,
      verification: evalRes.success ? evalRes.data : null,
    },
  })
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

// User notifications route
app.get('/api/notifications', authenticate, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('notifications')
      .select('id, type, title, message, item_id, read_at, created_at')
      .eq('user_id', req.auth.userId)
      .order('created_at', { ascending: false })
      .limit(50)
    if (error) {
      console.error('[GET /api/notifications] DB error:', error.message)
      return res.status(500).json({ success: false, error: 'Failed to load notifications.', code: ERROR_CODES.DATABASE_ERROR })
    }
    return res.json({ success: true, data: data || [] })
  } catch (err) {
    console.error('[GET /api/notifications]', err)
    return res.status(500).json({ success: false, error: 'Failed to load notifications.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

// Staff-only student lookup (never leaks email or PII)
app.get('/api/staff/student-lookup', authenticate, requireRole(['CUSTODIAN', 'ADMIN']), async (req, res) => {
  try {
    const studentId = String(req.query.studentId || '').trim()
    if (!studentId) {
      return res.status(400).json({
        success: false,
        error: 'studentId query parameter is required.',
        code: ERROR_CODES.VALIDATION_ERROR,
      })
    }

    const { data, error } = await supabaseAdmin.rpc('lookup_student_for_report', {
      p_student_id: studentId,
      p_staff_id: req.auth.userId,
    })

    if (error) {
      const msg = error.message || 'Lookup failed.'
      if (/rate limit/i.test(msg)) {
        return res.status(429).json({ success: false, error: msg, code: ERROR_CODES.RATE_LIMITED })
      }
      if (/invalid student/i.test(msg)) {
        return res.status(400).json({ success: false, error: msg, code: ERROR_CODES.VALIDATION_ERROR })
      }
      if (/only custodians|authentication required/i.test(msg)) {
        return res.status(403).json({ success: false, error: msg, code: ERROR_CODES.UNAUTHORIZED })
      }
      return res.status(500).json({ success: false, error: 'Student lookup failed.', code: ERROR_CODES.DATABASE_ERROR })
    }

    return res.json({ success: true, data })
  } catch (err) {
    console.error('[GET /api/staff/student-lookup]', err)
    return res.status(500).json({ success: false, error: 'Student lookup failed.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

// Staff-only report item on behalf of a student/member
app.post('/api/staff/items/on-behalf', authenticate, requireRole(['CUSTODIAN', 'ADMIN']), async (req, res) => {
  try {
    const b = req.body || {}
    const { data, error } = await supabaseAdmin.rpc('create_item_on_behalf', {
      p_staff_id: req.auth.userId,
      p_student_id: b.studentId ?? b.student_id ?? '',
      p_full_name: b.fullName ?? b.full_name ?? null,
      p_type: b.type ?? 'found',
      p_category: b.category ?? 'Other',
      p_title: b.title ?? '',
      p_description: b.description ?? '',
      p_color: b.color ?? b.colour ?? '',
      p_brand: b.brand ?? '',
      p_date_lost_or_found: b.dateLostOrFound ?? b.date_lost_or_found ?? b.incident_date ?? new Date().toISOString().slice(0, 10),
      p_location: b.location ?? '',
      p_hidden_details: b.hiddenDetails ?? b.hidden_details ?? b.private_details ?? '',
      p_photo_url: b.photoUrl ?? b.photo_url ?? null,
      p_reward_amount_inr:
        b.rewardAmountInr !== undefined && b.rewardAmountInr !== '' && b.rewardAmountInr !== null
          ? Number(b.rewardAmountInr)
          : (b.reward_amount_inr !== undefined && b.reward_amount_inr !== '' && b.reward_amount_inr !== null
            ? Number(b.reward_amount_inr)
            : null),
      p_reward_note: b.rewardNote ?? b.reward_note ?? null,
    })

    if (error) {
      const msg = error.message || 'Failed to create on-behalf report.'
      if (/daily on-behalf reporting limit/i.test(msg)) {
        return res.status(429).json({ success: false, error: msg, code: ERROR_CODES.RATE_LIMITED })
      }
      if (/only custodians|authentication required/i.test(msg)) {
        return res.status(403).json({ success: false, error: msg, code: ERROR_CODES.UNAUTHORIZED })
      }
      if (
        /invalid student|full name|item type|title|links and urls|description|category|location|date|regular self-report/i.test(
          msg
        )
      ) {
        return res.status(400).json({ success: false, error: msg, code: ERROR_CODES.VALIDATION_ERROR })
      }
      return res.status(500).json({ success: false, error: 'Failed to create on-behalf report.', code: ERROR_CODES.DATABASE_ERROR })
    }

    const isStaff = ['ADMIN', 'CUSTODIAN'].includes(req.auth.role)
    const [enrichedItem] = data?.item
      ? await enrichItemsWithReporter([data.item], { isStaff })
      : [null]

    return res.status(201).json({
      success: true,
      data: {
        ...data,
        item: enrichedItem || data?.item || null,
      },
    })
  } catch (err) {
    console.error('[POST /api/staff/items/on-behalf]', err)
    return res.status(500).json({ success: false, error: 'Failed to create on-behalf report.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

// Safe terminal error handler (never leaks stack traces or raw database errors)
app.use((err, _req, res, _next) => {
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ success: false, error: 'Request payload too large.', code: ERROR_CODES.VALIDATION_ERROR })
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, error: 'Invalid JSON request body.', code: ERROR_CODES.VALIDATION_ERROR })
  }
  const status = Number(err?.status) >= 400 && Number(err?.status) < 500 ? Number(err.status) : 500
  const message = status < 500 ? err.message : 'Internal server error.'
  return res.status(status).json({
    success: false,
    error: message,
    code: status === 403 ? ERROR_CODES.UNAUTHORIZED : ERROR_CODES.INTERNAL_ERROR,
  })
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
