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
import { normalizeIndianMobile } from '../src/utils/phone.js'
import { maskStudentId } from '../src/utils/maskStudentId.js'
import { OFFICE_INFO } from './config/office.js'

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
  'id, type, category, title, description, color, brand, date_lost_or_found, location, photo_url, created_by, logged_by_staff_id, proxy_reporter_id, reporter_student_id, status, tag_number, shelf_location, reward_amount_inr, reward_note, reward_status, dropoff_ref, dropoff_deadline, received_at, received_by, receipt_id, condition_notes, is_dropoff_expired, last_dropoff_note, related_lost_item_id, created_at'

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

async function hasUserPhone(userId) {
  const { data } = await supabaseAdmin
    .from('profile_contacts')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle()
  return Boolean(data?.user_id)
}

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
      if (!(await hasUserPhone(req.auth.userId))) {
        return res.status(400).json({
          success: false,
          error: 'Please add your phone number before reporting an item.',
          code: 'PHONE_REQUIRED',
        })
      }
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
      query = query.not('status', 'in', '("returned","disposed","transferred","removed")').eq('is_dropoff_expired', false)
    }

    const { data, error } = await query
    if (error) {
      console.error('[GET /api/items] DB error:', error.message)
      return res.status(500).json({ success: false, error: 'Failed to load items.', code: ERROR_CODES.DATABASE_ERROR })
    }
    const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000
    const dropoffCutoff = Date.now() - fourteenDaysMs
    const visibleRows = (data || []).filter((it) => {
      if (req.query.mine === '1') return true
      if (it.type === 'found' && it.status === 'reported') {
        if (it.is_dropoff_expired) return false
        const ts = it.created_at ? new Date(it.created_at).getTime() : NaN
        if (!Number.isNaN(ts) && ts < dropoffCutoff) return false
      }
      return true
    })
    const enriched = await enrichItemsWithReporter(visibleRows, { isStaff })
    const sanitized = enriched.map((it) => {
      if (isStaff || it.created_by === req.auth.userId) return it
      const copy = { ...it }
      delete copy.dropoff_ref
      delete copy.last_dropoff_note
      return copy
    })
    return res.json({ success: true, data: sanitized })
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
      .in('status', ['in_stock', 'in_custody'])

    if (foundErr) {
      console.error('[GET /api/matches] DB error:', foundErr.message)
      return res.status(500).json({ success: false, error: 'Failed to fetch found items.', code: ERROR_CODES.DATABASE_ERROR })
    }

    const scoredMatches = findMatches(lostItem, foundItems || [])
    const directLinked = (foundItems || []).filter((f) => f.related_lost_item_id === lostItemId)
    const scoredMap = new Map(scoredMatches.map((m) => [m.item.id, m]))
    const orderedMatches = []
    for (const linkedItem of directLinked) {
      const existing = scoredMap.get(linkedItem.id)
      orderedMatches.push({
        ...(existing || { item: linkedItem, reasons: ['Reported against your lost item'] }),
        item: linkedItem,
        score: Math.max(existing?.score || 0, 98),
        confidence: 'High',
        isDirectLostLink: true,
      })
      scoredMap.delete(linkedItem.id)
    }
    for (const m of scoredMatches) {
      if (scoredMap.has(m.item.id)) orderedMatches.push(m)
    }

    const enrichedItems = await enrichItemsWithReporter(
      orderedMatches.map((m) => m.item),
      { isStaff }
    )
    const itemById = new Map(enrichedItems.map((it) => [it.id, it]))
    const enrichedMatches = orderedMatches.map((m) => {
      let item = itemById.get(m.item.id) || m.item
      if (m.isDirectLostLink && !isStaff) {
        item = {
          ...item,
          reporter: null,
          reporter_student_id: null,
          photo_url: null,
        }
      }
      return { ...m, item }
    })
    return res.json({ success: true, data: enrichedMatches })
  } catch (err) {
    console.error('[GET /api/matches]', err)
    return res.status(500).json({ success: false, error: 'Matching failed.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

// Claimant routes (claimantId ALWAYS from verified JWT)
app.post('/api/claims', authenticate, async (req, res) => {
  if (!(await hasUserPhone(req.auth.userId))) {
    return res.status(400).json({
      success: false,
      error: 'Please add your phone number before submitting a claim.',
      code: 'PHONE_REQUIRED',
    })
  }
  const { itemId, answers, evidence } = req.body || {}
  const result = await claimService.submitClaim({
    itemId,
    claimantId: req.auth.userId,
    answers,
    evidence,
  })
  return sendServiceResult(res, result, 201)
})

// Authenticated item report API (enforces PHONE_REQUIRED)
app.post('/api/items', authenticate, async (req, res) => {
  try {
    if (!(await hasUserPhone(req.auth.userId))) {
      return res.status(400).json({
        success: false,
        error: 'Please add your phone number before reporting an item.',
        code: 'PHONE_REQUIRED',
      })
    }
    const b = req.body || {}
    const relatedLostIdRaw = b.related_lost_item_id || b.relatedLostItemId || null
    let relatedLostItemId = null
    let inheritedCategory = null
    let inheritedTitle = null

    if (relatedLostIdRaw) {
      const lostCheck = validateUuid(relatedLostIdRaw, 'related_lost_item_id')
      if (!lostCheck.valid) {
        return res.status(400).json({ success: false, error: lostCheck.error, code: ERROR_CODES.VALIDATION_ERROR })
      }
      relatedLostItemId = lostCheck.value
      const { data: lostTarget, error: lostErr } = await supabaseAdmin
        .from('items')
        .select('id, type, status, created_by, category, title')
        .eq('id', relatedLostItemId)
        .maybeSingle()

      if (lostErr || !lostTarget) {
        return res.status(404).json({ success: false, error: 'Referenced lost item not found.', code: ERROR_CODES.NOT_FOUND })
      }
      if (lostTarget.type !== 'lost') {
        return res.status(400).json({ success: false, error: 'Referenced item is not a lost report.', code: ERROR_CODES.VALIDATION_ERROR })
      }
      if (['returned', 'disposed', 'transferred', 'removed'].includes(String(lostTarget.status || '').toLowerCase())) {
        return res.status(400).json({ success: false, error: 'This lost report is already closed.', code: ERROR_CODES.VALIDATION_ERROR })
      }
      if (lostTarget.created_by && lostTarget.created_by === req.auth.userId) {
        return res.status(403).json({ success: false, error: 'You cannot report finding your own lost item.', code: ERROR_CODES.UNAUTHORIZED })
      }
      inheritedCategory = lostTarget.category
      inheritedTitle = `Found: ${lostTarget.title}`
    }

    const type = relatedLostItemId ? 'found' : String(b.type || 'lost').toLowerCase()
    if (type !== 'lost' && type !== 'found') {
      return res.status(400).json({ success: false, error: 'Invalid item type.', code: ERROR_CODES.VALIDATION_ERROR })
    }
    const title = String(b.title || inheritedTitle || '').trim()
    const description = String(b.description || '').trim()
    const location = String(b.location || '').trim()
    if (title.length < 3 || title.length > 120) {
      return res.status(400).json({ success: false, error: 'Title must be between 3 and 120 characters.', code: ERROR_CODES.VALIDATION_ERROR })
    }
    if (description.length < 10 || description.length > 2000) {
      return res.status(400).json({ success: false, error: 'Description must be between 10 and 2000 characters.', code: ERROR_CODES.VALIDATION_ERROR })
    }
    if (location.length < 2 || location.length > 120) {
      return res.status(400).json({ success: false, error: 'Location must be between 2 and 120 characters.', code: ERROR_CODES.VALIDATION_ERROR })
    }

    const { data, error } = await supabaseAdmin
      .from('items')
      .insert({
        type,
        category: String(b.category || inheritedCategory || 'Other').trim(),
        title,
        description,
        color: String(b.color || b.colour || '').trim(),
        brand: String(b.brand || '').trim(),
        location,
        date_lost_or_found: b.date_lost_or_found || b.incident_date || new Date().toISOString().slice(0, 10),
        hidden_details: type === 'found' ? String(b.hidden_details || b.private_details || '').trim() : '',
        photo_url: b.photo_url || null,
        related_lost_item_id: relatedLostItemId,
        created_by: req.auth.userId,
        status: 'reported',
      })
      .select(SAFE_ITEM_COLUMNS)
      .single()

    if (error || !data) {
      if (error?.code === '23505') {
        return res.status(409).json({
          success: false,
          error: 'You already have an active "I found this" report for this lost item.',
          code: ERROR_CODES.DUPLICATE_CONFLICT,
        })
      }
      return res.status(400).json({ success: false, error: error?.message || 'Failed to report item.', code: ERROR_CODES.VALIDATION_ERROR })
    }
    return res.status(201).json({ success: true, data })
  } catch (err) {
    console.error('[POST /api/items]', err)
    return res.status(500).json({ success: false, error: 'Failed to report item.', code: ERROR_CODES.INTERNAL_ERROR })
  }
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

// Own contact phone routes
app.get('/api/profile/contact', authenticate, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('profile_contacts')
      .select('phone, updated_at')
      .eq('user_id', req.auth.userId)
      .maybeSingle()
    if (error) {
      return res.status(500).json({ success: false, error: 'Failed to load contact.', code: ERROR_CODES.DATABASE_ERROR })
    }
    return res.json({
      success: true,
      data: {
        has_phone: Boolean(data?.phone),
        phone: data?.phone || null,
        updated_at: data?.updated_at || null,
      },
    })
  } catch (err) {
    console.error('[GET /api/profile/contact]', err)
    return res.status(500).json({ success: false, error: 'Failed to load contact.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

app.put('/api/profile/contact', authenticate, async (req, res) => {
  try {
    const normalized = normalizeIndianMobile(req.body?.phone)
    if (!normalized) {
      return res.status(400).json({
        success: false,
        error: 'Enter a valid Indian mobile number (10 digits starting 6-9, optional +91).',
        code: ERROR_CODES.VALIDATION_ERROR,
      })
    }

    const { error: upsertErr } = await supabaseAdmin
      .from('profile_contacts')
      .upsert(
        { user_id: req.auth.userId, phone: normalized, updated_at: new Date().toISOString() },
        { onConflict: 'user_id' }
      )
    if (upsertErr) {
      return res.status(400).json({ success: false, error: upsertErr.message, code: ERROR_CODES.VALIDATION_ERROR })
    }

    await supabaseAdmin.from('audit_logs').insert({
      actor_id: req.auth.userId,
      action: 'PHONE_CHANGED',
      entity_type: 'profile',
      entity_id: req.auth.userId,
      details: { changed: true },
    })

    return res.json({ success: true, data: { has_phone: true, phone: normalized } })
  } catch (err) {
    console.error('[PUT /api/profile/contact]', err)
    return res.status(500).json({ success: false, error: 'Failed to update contact.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

// Staff-only contact lookup (rate-limited; writes PHONE_VIEWED audit without phone number)
app.get('/api/staff/users/:id/contact', authenticate, requireRole(['CUSTODIAN', 'ADMIN']), strictLimiter, async (req, res) => {
  try {
    const idCheck = validateUuid(req.params.id, 'userId')
    if (!idCheck.valid) {
      return res.status(400).json({ success: false, error: idCheck.error, code: ERROR_CODES.VALIDATION_ERROR })
    }

    const { data, error } = await supabaseAdmin
      .from('profile_contacts')
      .select('user_id, phone')
      .eq('user_id', idCheck.value)
      .maybeSingle()

    if (error) {
      return res.status(500).json({ success: false, error: 'Failed to load user contact.', code: ERROR_CODES.DATABASE_ERROR })
    }

    await supabaseAdmin.from('audit_logs').insert({
      actor_id: req.auth.userId,
      action: 'PHONE_VIEWED',
      entity_type: 'profile',
      entity_id: idCheck.value,
      details: { staff_id: req.auth.userId, target_user_id: idCheck.value },
    })

    return res.json({
      success: true,
      data: {
        user_id: idCheck.value,
        phone: data?.phone || null,
      },
    })
  } catch (err) {
    console.error('[GET /api/staff/users/:id/contact]', err)
    return res.status(500).json({ success: false, error: 'Failed to load user contact.', code: ERROR_CODES.INTERNAL_ERROR })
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

// User's own reports with per-item Karma breakdown
app.get('/api/my-reports', authenticate, async (req, res) => {
  try {
    const { data: items, error: itemsErr } = await supabaseAdmin
      .from('items')
      .select(SAFE_ITEM_COLUMNS)
      .eq('created_by', req.auth.userId)
      .order('created_at', { ascending: false })
      .limit(200)

    if (itemsErr) {
      return res.status(500).json({ success: false, error: 'Failed to load your reports.', code: ERROR_CODES.DATABASE_ERROR })
    }

    const { data: events, error: eventsErr } = await supabaseAdmin
      .from('points_events')
      .select('item_id, points, reason, revoked_at, created_at')
      .eq('user_id', req.auth.userId)
      .is('revoked_at', null)

    if (eventsErr) {
      return res.status(500).json({ success: false, error: 'Failed to load karma breakdown.', code: ERROR_CODES.DATABASE_ERROR })
    }

    const karmaByItem = new Map()
    for (const ev of events || []) {
      if (!ev.item_id) continue
      const entry = karmaByItem.get(ev.item_id) || { total: 0, officeReceipt: 0, handoverVerified: 0 }
      const pts = Number(ev.points) || 0
      entry.total += pts
      if (ev.reason === 'office_receipt') entry.officeReceipt += pts
      if (ev.reason === 'handover_verified') entry.handoverVerified += pts
      karmaByItem.set(ev.item_id, entry)
    }

    const rows = (items || []).map((item) => ({
      ...item,
      karma: karmaByItem.get(item.id) || { total: 0, officeReceipt: 0, handoverVerified: 0 },
    }))

    return res.json({ success: true, data: rows })
  } catch (err) {
    console.error('[GET /api/my-reports]', err)
    return res.status(500).json({ success: false, error: 'Failed to load your reports.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

// Receipt lookup (login required; visible only to finder or staff)
app.get('/api/receipts/:receiptId', authenticate, async (req, res) => {
  try {
    const receiptId = String(req.params.receiptId || '').trim().toUpperCase()
    if (!/^FMI-\d{4}-\d{6}$/.test(receiptId)) {
      return res.status(400).json({ success: false, error: 'Invalid receipt ID format.', code: ERROR_CODES.VALIDATION_ERROR })
    }

    const { data: item, error } = await supabaseAdmin
      .from('items')
      .select(SAFE_ITEM_COLUMNS)
      .eq('receipt_id', receiptId)
      .maybeSingle()

    if (error) {
      return res.status(500).json({ success: false, error: 'Failed to load receipt.', code: ERROR_CODES.DATABASE_ERROR })
    }
    if (!item) {
      return res.status(404).json({ success: false, error: 'Receipt not found.', code: ERROR_CODES.NOT_FOUND })
    }

    const isStaff = ['ADMIN', 'CUSTODIAN'].includes(req.auth.role)
    const isFinder = item.created_by && item.created_by === req.auth.userId
    if (!isStaff && !isFinder) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: you can only view receipts for items you handed in.',
        code: ERROR_CODES.UNAUTHORIZED,
      })
    }

    let custodianName = 'Campus Custodian'
    if (item.received_by) {
      const { data: cust } = await supabaseAdmin
        .from('profiles')
        .select('full_name')
        .eq('id', item.received_by)
        .maybeSingle()
      if (cust?.full_name) custodianName = cust.full_name
    }

    const [enriched] = await enrichItemsWithReporter([item], { isStaff })
    return res.json({
      success: true,
      data: {
        receipt_id: item.receipt_id,
        received_at: item.received_at,
        custodian_name: custodianName,
        office: OFFICE_INFO,
        item: enriched || item,
      },
    })
  } catch (err) {
    console.error('[GET /api/receipts/:receiptId]', err)
    return res.status(500).json({ success: false, error: 'Failed to load receipt.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

// Staff-only: Expected drop-offs queue (awaiting items)
app.get('/api/staff/dropoffs', authenticate, requireRole(['CUSTODIAN', 'ADMIN']), async (req, res) => {
  try {
    const filter = String(req.query.filter || 'all').toLowerCase()
    const search = String(req.query.search || '').trim().toLowerCase()

    const { data: items, error } = await supabaseAdmin
      .from('items')
      .select(SAFE_ITEM_COLUMNS)
      .eq('type', 'found')
      .eq('status', 'reported')
      .eq('is_dropoff_expired', false)
      .order('dropoff_deadline', { ascending: true })
      .limit(200)

    if (error) {
      return res.status(500).json({ success: false, error: 'Failed to load expected drop-offs.', code: ERROR_CODES.DATABASE_ERROR })
    }

    const enriched = await enrichItemsWithReporter(items || [], { isStaff: true })
    const now = Date.now()
    const todayStart = new Date()
    todayStart.setHours(0, 0, 0, 0)
    const todayEnd = new Date()
    todayEnd.setHours(23, 59, 59, 999)

    const mapped = enriched.map((it) => {
      const deadlineTs = it.dropoff_deadline ? new Date(it.dropoff_deadline).getTime() : null
      const overdue = Boolean(deadlineTs && deadlineTs < now)
      const dueToday = Boolean(deadlineTs && deadlineTs >= todayStart.getTime() && deadlineTs <= todayEnd.getTime())
      const rawStudentId = it.reporter?.student_id || it.reporter_student_id || ''
      const finderName = it.reporter?.full_name || 'Campus Member'
      return {
        ...it,
        overdue,
        due_today: dueToday,
        finder_name: finderName,
        masked_student_id: rawStudentId ? maskStudentId(rawStudentId) : '-',
        _raw_student_id: rawStudentId,
      }
    })

    const filtered = mapped.filter((row) => {
      if (filter === 'overdue' && !row.overdue) return false
      if (filter === 'today' && !row.due_today) return false
      if (search) {
        const hay = [
          row.dropoff_ref,
          row.title,
          row.finder_name,
          row.masked_student_id,
          row._raw_student_id,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!hay.includes(search)) return false
      }
      return true
    })

    const cleaned = filtered.map(({ _raw_student_id, ...rest }) => rest)
    return res.json({ success: true, data: cleaned })
  } catch (err) {
    console.error('[GET /api/staff/dropoffs]', err)
    return res.status(500).json({ success: false, error: 'Failed to load expected drop-offs.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

// Staff-only: Mark an expected drop-off as received at the office (single transaction RPC)
app.post('/api/staff/dropoffs/:id/receive', authenticate, requireRole(['CUSTODIAN', 'ADMIN']), async (req, res) => {
  try {
    const idCheck = validateUuid(req.params.id, 'itemId')
    if (!idCheck.valid) {
      return res.status(400).json({ success: false, error: idCheck.error, code: ERROR_CODES.VALIDATION_ERROR })
    }

    const b = req.body || {}
    const shelfLocation = String(b.shelfLocation ?? b.shelf_location ?? '').trim()
    const tagNumber = b.tagNumber ?? b.tag_number ?? null
    const conditionNotes = b.conditionNotes ?? b.condition_notes ?? null
    const photoUrl = b.photoUrl ?? b.photo_url ?? null
    const hasPhysicalItem = b.hasPhysicalItem ?? b.has_physical_item

    if (hasPhysicalItem !== true) {
      return res.status(400).json({
        success: false,
        error: 'Please confirm "I have the physical item" before receiving.',
        code: ERROR_CODES.VALIDATION_ERROR,
      })
    }
    if (!shelfLocation) {
      return res.status(400).json({
        success: false,
        error: 'Shelf location is required.',
        code: ERROR_CODES.VALIDATION_ERROR,
      })
    }

    const { data, error } = await supabaseAdmin.rpc('receive_item_at_office', {
      p_item_id: idCheck.value,
      p_staff_id: req.auth.userId,
      p_shelf_location: shelfLocation,
      p_tag_number: tagNumber ? String(tagNumber).trim() : null,
      p_condition_notes: conditionNotes ? String(conditionNotes).trim() : null,
      p_photo_url: photoUrl ? String(photoUrl).trim() : null,
    })

    if (error) {
      const msg = error.message || 'Failed to receive item.'
      if (/cannot receive an item they reported themselves/i.test(msg)) {
        return res.status(403).json({ success: false, error: msg, code: ERROR_CODES.UNAUTHORIZED })
      }
      if (/only custodians|admins/i.test(msg)) {
        return res.status(403).json({ success: false, error: msg, code: ERROR_CODES.UNAUTHORIZED })
      }
      if (/not found/i.test(msg)) {
        return res.status(404).json({ success: false, error: msg, code: ERROR_CODES.NOT_FOUND })
      }
      if (/duplicate key|tag_number/i.test(msg)) {
        return res.status(409).json({ success: false, error: 'Tag number is already in use.', code: ERROR_CODES.DUPLICATE_CONFLICT })
      }
      return res.status(400).json({ success: false, error: msg, code: ERROR_CODES.VALIDATION_ERROR })
    }

    return res.json({ success: true, data })
  } catch (err) {
    console.error('[POST /api/staff/dropoffs/:id/receive]', err)
    return res.status(500).json({ success: false, error: 'Failed to receive item.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

// Staff-only: Record "Not arrived" note while keeping item awaiting drop-off
app.post('/api/staff/dropoffs/:id/not-arrived', authenticate, requireRole(['CUSTODIAN', 'ADMIN']), async (req, res) => {
  try {
    const idCheck = validateUuid(req.params.id, 'itemId')
    if (!idCheck.valid) {
      return res.status(400).json({ success: false, error: idCheck.error, code: ERROR_CODES.VALIDATION_ERROR })
    }
    const note = String(req.body?.note || 'Not arrived at office yet').trim().slice(0, 500)

    const { data: item, error: updateErr } = await supabaseAdmin
      .from('items')
      .update({ last_dropoff_note: note, updated_at: new Date().toISOString() })
      .eq('id', idCheck.value)
      .eq('type', 'found')
      .eq('status', 'reported')
      .select('id, dropoff_ref, last_dropoff_note')
      .maybeSingle()

    if (updateErr) {
      return res.status(500).json({ success: false, error: 'Failed to save note.', code: ERROR_CODES.DATABASE_ERROR })
    }
    if (!item) {
      return res.status(404).json({ success: false, error: 'Awaiting drop-off item not found.', code: ERROR_CODES.NOT_FOUND })
    }

    await auditService.recordAuditLog({
      actorId: req.auth.userId,
      action: 'DROPOFF_NOT_ARRIVED',
      entityType: 'item',
      entityId: item.id,
      details: { dropoff_ref: item.dropoff_ref, note },
    })

    return res.json({ success: true, data: item })
  } catch (err) {
    console.error('[POST /api/staff/dropoffs/:id/not-arrived]', err)
    return res.status(500).json({ success: false, error: 'Failed to save note.', code: ERROR_CODES.INTERNAL_ERROR })
  }
})

// Staff-only: Receive walk-in found item without reference code (on-behalf + immediate receive)
app.post('/api/staff/dropoffs/receive-walkin', authenticate, requireRole(['CUSTODIAN', 'ADMIN']), async (req, res) => {
  try {
    const b = req.body || {}
    const shelfLocation = String(b.shelfLocation ?? b.shelf_location ?? '').trim()
    if (!shelfLocation) {
      return res.status(400).json({ success: false, error: 'Shelf location is required.', code: ERROR_CODES.VALIDATION_ERROR })
    }
    if (b.hasPhysicalItem !== true && b.has_physical_item !== true) {
      return res.status(400).json({
        success: false,
        error: 'Please confirm "I have the physical item" before receiving.',
        code: ERROR_CODES.VALIDATION_ERROR,
      })
    }

    const { data: created, error: createErr } = await supabaseAdmin.rpc('create_item_on_behalf', {
      p_staff_id: req.auth.userId,
      p_student_id: b.studentId ?? b.student_id ?? '',
      p_full_name: b.fullName ?? b.full_name ?? null,
      p_type: 'found',
      p_category: b.category ?? 'Other',
      p_title: b.title ?? '',
      p_description: b.description ?? '',
      p_color: b.color ?? b.colour ?? '',
      p_brand: b.brand ?? '',
      p_date_lost_or_found: b.dateLostOrFound ?? b.date_lost_or_found ?? b.incident_date ?? new Date().toISOString().slice(0, 10),
      p_location: b.location ?? '',
      p_hidden_details: b.hiddenDetails ?? b.hidden_details ?? b.private_details ?? '',
      p_photo_url: b.photoUrl ?? b.photo_url ?? null,
      p_reward_amount_inr: null,
      p_reward_note: null,
    })

    if (createErr || !created?.item?.id) {
      const msg = createErr?.message || 'Failed to create walk-in item.'
      return res.status(400).json({ success: false, error: msg, code: ERROR_CODES.VALIDATION_ERROR })
    }

    const { data: received, error: recErr } = await supabaseAdmin.rpc('receive_item_at_office', {
      p_item_id: created.item.id,
      p_staff_id: req.auth.userId,
      p_shelf_location: shelfLocation,
      p_tag_number: b.tagNumber ?? b.tag_number ?? null,
      p_condition_notes: b.conditionNotes ?? b.condition_notes ?? null,
      p_photo_url: b.photoUrl ?? b.photo_url ?? null,
    })

    if (recErr) {
      return res.status(400).json({ success: false, error: recErr.message || 'Failed to receive walk-in item.', code: ERROR_CODES.VALIDATION_ERROR })
    }

    return res.status(201).json({
      success: true,
      data: {
        ...received,
        proxy_linked: created.proxy_linked,
      },
    })
  } catch (err) {
    console.error('[POST /api/staff/dropoffs/receive-walkin]', err)
    return res.status(500).json({ success: false, error: 'Failed to receive walk-in item.', code: ERROR_CODES.INTERNAL_ERROR })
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
