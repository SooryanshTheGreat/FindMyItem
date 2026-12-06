import { supabase } from '../lib/supabase.js'
import { api, buildApiUrl } from '../lib/api.js'
import { compressImageForUpload } from '../utils/imageCompress.js'
import {
  ITEM_COLUMNS,
  ITEM_IMAGES_BUCKET as CONTRACT_ITEM_IMAGES_BUCKET,
  ITEM_OWNER_COLUMN,
  ITEM_OWNER_EMBED,
  ITEM_STATUSES,
  ITEM_TYPES,
  TABLES,
  normalizeEnum,
} from '../utils/dbContract.js'
import { DEMO_MODE } from '../demo/demoMode.js'
import * as demoStore from '../demo/demoStore.js'

/**
 * Item type and status values live in `src/utils/dbContract.js`; they are
 * re-exported here so existing `import { ITEM_TYPES } from './itemService.js'`
 * call sites keep working and the contract stays a one-file edit.
 */
export { ITEM_TYPES, ITEM_STATUSES }

/**
 * Default Supabase Storage bucket for item photos.
 */
export const ITEM_IMAGES_BUCKET = CONTRACT_ITEM_IMAGES_BUCKET

/**
 * Maximum allowed image upload size in bytes (5 MB).
 */
export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024

/**
 * Allowed MIME types for item image uploads (JPEG, PNG, WebP only).
 */
export const ALLOWED_IMAGE_MIME_TYPES = Object.freeze([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
])

const ALLOWED_IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp'])

/**
 * Publicly selectable item columns (explicitly excludes `hidden_details`).
 */
export const PUBLIC_COLUMNS = [
  ITEM_COLUMNS.ID,
  ITEM_COLUMNS.TYPE,
  ITEM_COLUMNS.CATEGORY,
  ITEM_COLUMNS.TITLE,
  ITEM_COLUMNS.DESCRIPTION,
  ITEM_COLUMNS.COLOR,
  ITEM_COLUMNS.BRAND,
  ITEM_COLUMNS.DATE_REPORTED,
  ITEM_COLUMNS.LOCATION,
  ITEM_COLUMNS.IMAGE_URL,
  ITEM_COLUMNS.OWNER,
  ITEM_COLUMNS.STATUS,
  ITEM_COLUMNS.TAG_NUMBER,
  ITEM_COLUMNS.REWARD_AMOUNT,
  ITEM_COLUMNS.REWARD_NOTE,
  ITEM_COLUMNS.REWARD_STATUS,
  'dropoff_ref',
  'dropoff_deadline',
  'received_at',
  'receipt_id',
  'is_dropoff_expired',
  ITEM_COLUMNS.CREATED_AT,
  ITEM_COLUMNS.UPDATED_AT,
].join(', ')

const OWNER_COLUMNS = `${PUBLIC_COLUMNS}, ${ITEM_COLUMNS.SHELF_LOCATION}`

const ACTIVE_ITEM_STATUSES = [
  ITEM_STATUSES.REPORTED,
  ITEM_STATUSES.IN_STOCK,
  ITEM_STATUSES.IN_CUSTODY,
  ITEM_STATUSES.CLAIMED,
]

const CLOSED_ITEM_STATUSES = new Set([
  ITEM_STATUSES.RETURNED,
  ITEM_STATUSES.DISPOSED,
  ITEM_STATUSES.TRANSFERRED,
  ITEM_STATUSES.REMOVED,
])

const STATUS_ALIASES = {
  open: ITEM_STATUSES.REPORTED,
  pending: ITEM_STATUSES.REPORTED,
  reported: ITEM_STATUSES.REPORTED,
  in_stock: ITEM_STATUSES.IN_STOCK,
  'in stock': ITEM_STATUSES.IN_STOCK,
  'in-stock': ITEM_STATUSES.IN_STOCK,
  in_custody: ITEM_STATUSES.IN_CUSTODY,
  'in-custody': ITEM_STATUSES.IN_CUSTODY,
  'in custody': ITEM_STATUSES.IN_CUSTODY,
  custody: ITEM_STATUSES.IN_CUSTODY,
  claimed: ITEM_STATUSES.CLAIMED,
  returned: ITEM_STATUSES.RETURNED,
  closed: ITEM_STATUSES.RETURNED,
  disposed: ITEM_STATUSES.DISPOSED,
  archived: ITEM_STATUSES.DISPOSED,
  transferred: ITEM_STATUSES.TRANSFERRED,
  removed: ITEM_STATUSES.REMOVED,
}

const VALID_SORT_COLUMNS = new Set([
  ITEM_COLUMNS.CREATED_AT,
  ITEM_COLUMNS.UPDATED_AT,
  ITEM_COLUMNS.DATE_REPORTED,
  ITEM_COLUMNS.TITLE,
  ITEM_COLUMNS.STATUS,
  ITEM_COLUMNS.CATEGORY,
])

const ALLOWED_TRANSITIONS = Object.freeze({
  [ITEM_STATUSES.REPORTED]: [
    ITEM_STATUSES.IN_CUSTODY,
    ITEM_STATUSES.CLAIMED,
    ITEM_STATUSES.RETURNED,
    ITEM_STATUSES.DISPOSED,
  ],
  [ITEM_STATUSES.IN_CUSTODY]: [
    ITEM_STATUSES.CLAIMED,
    ITEM_STATUSES.RETURNED,
    ITEM_STATUSES.DISPOSED,
    ITEM_STATUSES.REPORTED,
  ],
  [ITEM_STATUSES.CLAIMED]: [
    ITEM_STATUSES.RETURNED,
    ITEM_STATUSES.IN_CUSTODY,
    ITEM_STATUSES.REPORTED,
    ITEM_STATUSES.DISPOSED,
  ],
  [ITEM_STATUSES.RETURNED]: [ITEM_STATUSES.IN_CUSTODY, ITEM_STATUSES.DISPOSED],
  [ITEM_STATUSES.DISPOSED]: [ITEM_STATUSES.IN_CUSTODY],
})

/**
 * Normalize an arbitrary error into a consistent serializable error object.
 * @param {unknown} error
 * @param {string} [fallbackMessage='An unexpected error occurred']
 * @returns {{ message: string, code?: string, details?: unknown }}
 */
export function toServiceError(error, fallbackMessage = 'An unexpected error occurred') {
  if (!error) return { message: fallbackMessage }
  if (typeof error === 'string') return { message: error }
  return {
    message: error.message || fallbackMessage,
    ...(error.code ? { code: error.code } : {}),
    ...(error.details ? { details: error.details } : {}),
  }
}

/**
 * Normalize item type ('lost' / 'LOST' / 'found' / 'FOUND').
 * @param {string|null|undefined} type
 * @returns {'LOST'|'FOUND'|null}
 */
export function normalizeItemType(type) {
  return normalizeEnum(type, ITEM_TYPES)
}

/**
 * Normalize item status strings/aliases to canonical database values.
 * @param {string|null|undefined} status
 * @returns {string|null}
 */
export function normalizeItemStatus(status) {
  if (!status) return null
  const key = String(status).trim().toLowerCase().replace(/\s+/g, ' ')
  return STATUS_ALIASES[key] || normalizeEnum(status, ITEM_STATUSES)
}

/**
 * Return allowed next statuses for a given current status.
 * @param {string} currentStatus
 * @returns {string[]}
 */
export function getAllowedStatusTransitions(currentStatus) {
  const normalized = normalizeItemStatus(currentStatus)
  if (!normalized) return Object.values(ITEM_STATUSES)
  return ALLOWED_TRANSITIONS[normalized] || Object.values(ITEM_STATUSES)
}

/**
 * Sanitize a string value by trimming; returns null if empty.
 * @param {unknown} value
 * @returns {string|null}
 */
function cleanString(value) {
  if (value === null || value === undefined) return null
  const trimmed = String(value).trim()
  return trimmed.length > 0 ? trimmed : null
}

/**
 * Parse and validate an optional date value to ISO string.
 * @param {string|Date|number|null|undefined} rawDate
 * @param {{ endOfDay?: boolean }} [options]
 * @returns {{ iso: string|null, error: string|null }}
 */
function parseDateToIso(rawDate, { endOfDay = false } = {}) {
  if (rawDate === null || rawDate === undefined || rawDate === '') {
    return { iso: null, error: null }
  }
  const str = typeof rawDate === 'string' ? rawDate.trim() : ''
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(str)
  const normalizedInput = isDateOnly && endOfDay ? `${str}T23:59:59.999Z` : rawDate

  const parsed = new Date(normalizedInput)
  if (Number.isNaN(parsed.getTime())) {
    return { iso: null, error: 'Invalid date format provided.' }
  }
  return { iso: parsed.toISOString(), error: null }
}

/**
 * Escape characters that interfere with PostgREST `.or()` filter syntax.
 * @param {string} term
 * @returns {string}
 */
function sanitizeSearchTerm(term) {
  return String(term)
    .trim()
    .replace(/[%_,()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Resolve the currently authenticated user ID from Supabase Auth.
 * @returns {Promise<string|null>}
 */
async function getCurrentAuthUserId() {
  try {
    const { data } = await supabase.auth.getUser()
    return data?.user?.id || null
  } catch {
    return null
  }
}

/**
 * Extract the file extension from a File/Blob or filename.
 * @param {File|{ name?: string, type?: string }} file
 * @returns {string}
 */
function getFileExtension(file) {
  const name = file?.name ? String(file.name) : ''
  const dotIdx = name.lastIndexOf('.')
  if (dotIdx !== -1 && dotIdx < name.length - 1) {
    const ext = name.slice(dotIdx + 1).toLowerCase().replace(/[^a-z0-9]/g, '')
    if (ext) return ext
  }
  const mime = file?.type ? String(file.type).toLowerCase() : ''
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'jpg'
  if (mime === 'image/png') return 'png'
  if (mime === 'image/webp') return 'webp'
  return ''
}

/**
 * Re-encodes an image File/Blob through a browser canvas so EXIF, GPS, and
 * embedded camera metadata are stripped prior to uploading to Supabase Storage.
 * Returns the original input unchanged outside browser environments.
 */
export async function stripImageExif(file) {
  if (typeof document === 'undefined' || !file) return file

  const mime = String(file.type || '').toLowerCase()
  const outMime = mime === 'image/png' ? 'image/png' : mime === 'image/webp' ? 'image/webp' : 'image/jpeg'
  const outExt = outMime === 'image/png' ? 'png' : outMime === 'image/webp' ? 'webp' : 'jpg'

  let source
  let width
  let height
  let cleanup = () => {}

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file)
    source = bitmap
    width = bitmap.width
    height = bitmap.height
    cleanup = () => {
      if (typeof bitmap.close === 'function') bitmap.close()
    }
  } else {
    const objectUrl = URL.createObjectURL(file)
    try {
      const img = new Image()
      img.src = objectUrl
      if (typeof img.decode === 'function') {
        await img.decode()
      } else {
        await new Promise((resolve, reject) => {
          img.onload = () => resolve()
          img.onerror = () => reject(new Error('Image load failed'))
        })
      }
      source = img
      width = img.naturalWidth || img.width
      height = img.naturalHeight || img.height
    } finally {
      URL.revokeObjectURL(objectUrl)
    }
  }

  try {
    if (!width || !height) {
      throw new Error('Decoded image has invalid dimensions.')
    }
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('Could not initialize canvas to sanitize image.')
    }
    ctx.drawImage(source, 0, 0, width, height)

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Image re-encoding failed.'))),
        outMime,
        outMime === 'image/png' ? undefined : 0.9
      )
    })
    const randomName =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? `${crypto.randomUUID()}.${outExt}`
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${outExt}`
    return new File([blob], randomName, { type: outMime })
  } finally {
    cleanup()
  }
}

/**
 * Extract storage object path from either a raw bucket path or a Supabase public/signed URL.
 * @param {string} pathOrUrl
 * @param {string} [bucket=ITEM_IMAGES_BUCKET]
 * @returns {string|null}
 */
export function extractStoragePath(pathOrUrl, bucket = ITEM_IMAGES_BUCKET) {
  const raw = cleanString(pathOrUrl)
  if (!raw) return null

  if (!raw.startsWith('http://') && !raw.startsWith('https://')) {
    return raw.replace(/^\/+/, '')
  }

  try {
    const url = new URL(raw)
    const markers = [
      `/storage/v1/object/public/${bucket}/`,
      `/storage/v1/object/sign/${bucket}/`,
      `/storage/v1/object/authenticated/${bucket}/`,
      `/${bucket}/`,
    ]
    for (const marker of markers) {
      const idx = url.pathname.indexOf(marker)
      if (idx !== -1) {
        return decodeURIComponent(url.pathname.slice(idx + marker.length))
      }
    }
  } catch {
    return null
  }

  return null
}

/**
 * Validate an image file prior to uploading to Supabase Storage.
 *
 * @param {File|Blob} file
 * @param {object} [options]
 * @param {number} [options.maxSizeBytes=MAX_IMAGE_SIZE_BYTES]
 * @param {string[]} [options.allowedTypes=ALLOWED_IMAGE_MIME_TYPES]
 * @returns {{ valid: boolean, error: { message: string } | null }}
 */
export function validateImageFile(file, options = {}) {
  const {
    maxSizeBytes = MAX_IMAGE_SIZE_BYTES,
    allowedTypes = ALLOWED_IMAGE_MIME_TYPES,
  } = options

  if (!file || typeof file !== 'object') {
    return { valid: false, error: { message: 'No image file provided.' } }
  }

  const size = Number(file.size)
  if (!Number.isFinite(size) || size <= 0) {
    return { valid: false, error: { message: 'Image file appears to be empty.' } }
  }

  if (size > maxSizeBytes) {
    const maxMb = (maxSizeBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')
    return {
      valid: false,
      error: { message: `Image exceeds maximum allowed size of ${maxMb} MB.` },
    }
  }

  const mime = file.type ? String(file.type).toLowerCase().trim() : ''
  const ext = getFileExtension(file)
  const hasValidMime = mime ? allowedTypes.includes(mime) : false
  const hasValidExt = ext ? ALLOWED_IMAGE_EXTENSIONS.has(ext) : false

  if (!hasValidMime && !hasValidExt) {
    return {
      valid: false,
      error: {
        message: 'Unsupported image format. Please upload a JPEG, PNG, or WebP image.',
      },
    }
  }

  if (mime && !hasValidMime) {
    return {
      valid: false,
      error: {
        message: `Unsupported file type "${mime}". Allowed types: JPEG, PNG, WebP.`,
      },
    }
  }

  return { valid: true, error: null }
}

/**
 * Upload an item image to Supabase Storage and return its public (or signed) URL.
 *
 * @param {File|Blob} file
 * @param {object} [options]
 * @param {string} [options.bucket=ITEM_IMAGES_BUCKET]
 * @param {string} [options.folder='items']
 * @param {string} [options.userId]
 * @param {number} [options.maxSizeBytes=MAX_IMAGE_SIZE_BYTES]
 * @param {boolean} [options.signed=false] - Force signed URL instead of public URL
 * @param {number} [options.expiresIn=3600] - Signed URL TTL in seconds
 * @returns {Promise<{
 *   data: { path: string, bucket: string, publicUrl: string, url: string } | null,
 *   error: { message: string, code?: string, details?: unknown } | null
 * }>}
 */
export async function uploadItemImage(file, options = {}) {
  // Demo mode: keep the chosen file as a local object URL, never touch Storage.
  if (DEMO_MODE) {
    const validation = validateImageFile(file, { maxSizeBytes: options.maxSizeBytes })
    if (!validation.valid) return { data: null, error: validation.error }
    return demoStore.uploadItemImage(file, options)
  }

  const {
    bucket = ITEM_IMAGES_BUCKET,
    folder = 'items',
    userId,
    maxSizeBytes = MAX_IMAGE_SIZE_BYTES,
    signed = false,
    expiresIn = 3600,
    skipUrlResolution = false,
  } = options

  const validation = validateImageFile(file, { maxSizeBytes })
  if (!validation.valid) {
    return { data: null, error: validation.error }
  }

  try {
    const cleanFile = await stripImageExif(file)
    const ext = getFileExtension(cleanFile) || 'jpg'
    const rawOwner = cleanString(userId) || (await getCurrentAuthUserId())
    if (!rawOwner) {
      return {
        data: null,
        error: { message: 'User authentication is required to upload item images.' },
      }
    }
    const ownerSegment = rawOwner.replace(/[^a-zA-Z0-9_-]/g, '')
    const uniqueSuffix = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    const safeFolder = String(folder).replace(/^\/+|\/+$/g, '') || 'items'
    // User ID first so Storage RLS `(storage.foldername(name))[1] = auth.uid()::text` matches cleanly
    const filePath = `${ownerSegment}/${safeFolder}/${Date.now()}-${uniqueSuffix}.${ext}`

    const { data: uploadData, error: uploadError } = await supabase.storage
      .from(bucket)
      .upload(filePath, cleanFile, {
        cacheControl: '3600',
        upsert: false,
        contentType: cleanFile.type || `image/${ext === 'jpg' ? 'jpeg' : ext}`,
      })

    if (uploadError) {
      return {
        data: null,
        error: toServiceError(uploadError, 'Failed to upload image to storage.'),
      }
    }

    const storedPath = uploadData?.path || filePath
    let resolvedUrl = null

    if (!skipUrlResolution) {
      if (!signed) {
        const { data: publicData } = supabase.storage
          .from(bucket)
          .getPublicUrl(storedPath)
        resolvedUrl = publicData?.publicUrl || null
      }

      if (!resolvedUrl) {
        const { data: signedData, error: signedError } = await supabase.storage
          .from(bucket)
          .createSignedUrl(storedPath, expiresIn)
        if (signedError) {
          return {
            data: null,
            error: toServiceError(signedError, 'Image uploaded, but failed to generate access URL.'),
          }
        }
        resolvedUrl = signedData?.signedUrl || null
      }
    }

    return {
      data: {
        path: storedPath,
        bucket,
        publicUrl: resolvedUrl,
        url: resolvedUrl,
      },
      error: null,
    }
  } catch (err) {
    return {
      data: null,
      error: toServiceError(err, 'Unexpected error during image upload.'),
    }
  }
}

/**
 * Delete an item image from Supabase Storage by path or URL.
 *
 * @param {string} pathOrUrl
 * @param {object} [options]
 * @param {string} [options.bucket=ITEM_IMAGES_BUCKET]
 * @returns {Promise<{ data: { removed: boolean, path: string } | null, error: object | null }>}
 */
export async function deleteItemImage(pathOrUrl, options = {}) {
  const bucket = options.bucket || ITEM_IMAGES_BUCKET
  const storagePath = extractStoragePath(pathOrUrl, bucket)

  if (!storagePath) {
    return {
      data: null,
      error: { message: 'Invalid or empty storage path/URL.' },
    }
  }

  try {
    const { error } = await supabase.storage.from(bucket).remove([storagePath])
    if (error) {
      return {
        data: null,
        error: toServiceError(error, 'Failed to delete image from storage.'),
      }
    }
    return { data: { removed: true, path: storagePath }, error: null }
  } catch (err) {
    return {
      data: null,
      error: toServiceError(err, 'Unexpected error deleting image.'),
    }
  }
}

/**
 * Replace an existing item image in Supabase Storage with a new file.
 * Uploads the new file first and removes the previous file afterward.
 *
 * @param {File|Blob} newFile
 * @param {string|null|undefined} previousPathOrUrl
 * @param {object} [options]
 * @returns {Promise<{ data: { path: string, bucket: string, publicUrl: string, url: string } | null, error: object | null }>}
 */
export async function replaceItemImage(newFile, previousPathOrUrl, options = {}) {
  const uploadResult = await uploadItemImage(newFile, options)
  if (uploadResult.error) return uploadResult

  if (previousPathOrUrl) {
    await deleteItemImage(previousPathOrUrl, options)
  }
  return uploadResult
}

/**
 * Validate and normalize an item payload for creation or update.
 *
 * @param {object} itemData
 * @param {{ isUpdate?: boolean, requireReporter?: boolean }} [options]
 * @returns {{ payload: object | null, error: { message: string } | null }}
 */
export function validateAndNormalizeItemInput(
  itemData,
  { isUpdate = false, requireReporter = false } = {}
) {
  if (!itemData || typeof itemData !== 'object') {
    return { payload: null, error: { message: 'Item payload must be an object.' } }
  }

  const payload = {}

  if (!isUpdate || itemData.type !== undefined) {
    const normalizedType = normalizeItemType(itemData.type)
    if (!normalizedType) {
      return {
        payload: null,
        error: { message: 'Item type is required and must be either "LOST" or "FOUND".' },
      }
    }
    payload[ITEM_COLUMNS.TYPE] = normalizedType
  }

  if (!isUpdate || itemData.title !== undefined) {
    const title = cleanString(itemData.title)
    if (!title || title.length < 2) {
      return {
        payload: null,
        error: { message: 'Item title is required and must be at least 2 characters.' },
      }
    }
    payload[ITEM_COLUMNS.TITLE] = title
  }

  if (!isUpdate || itemData.category !== undefined) {
    const category = cleanString(itemData.category)
    if (!category) {
      return {
        payload: null,
        error: { message: 'Item category is required.' },
      }
    }
    payload[ITEM_COLUMNS.CATEGORY] = category
  }

  if (itemData.description !== undefined) {
    payload[ITEM_COLUMNS.DESCRIPTION] = cleanString(itemData.description) ?? ''
  }

  const rawColour = itemData.color !== undefined ? itemData.color : itemData.colour
  if (rawColour !== undefined) {
    payload[ITEM_COLUMNS.COLOR] = cleanString(rawColour) ?? ''
  }

  if (itemData.brand !== undefined) {
    payload[ITEM_COLUMNS.BRAND] = cleanString(itemData.brand) ?? ''
  }

  if (itemData.location !== undefined) {
    payload[ITEM_COLUMNS.LOCATION] = cleanString(itemData.location) ?? ''
  }

  const rawDate =
    itemData[ITEM_COLUMNS.DATE_REPORTED] ??
    itemData.date_reported ??
    itemData.incident_date ??
    itemData.date
  if (rawDate !== undefined) {
    const { iso, error: dateError } = parseDateToIso(rawDate)
    if (dateError) {
      return { payload: null, error: { message: dateError } }
    }
    if (iso) {
      payload[ITEM_COLUMNS.DATE_REPORTED] = iso
    }
  } else if (!isUpdate) {
    payload[ITEM_COLUMNS.DATE_REPORTED] = new Date().toISOString()
  }

  const rawImageUrl =
    itemData[ITEM_COLUMNS.IMAGE_URL] ??
    itemData.image_url ??
    (Array.isArray(itemData.images) ? itemData.images[0] : undefined)
  if (rawImageUrl !== undefined) {
    payload[ITEM_COLUMNS.IMAGE_URL] = cleanString(rawImageUrl)
  }

  const rawReporter =
    itemData[ITEM_OWNER_COLUMN] ??
    itemData.reporter_id ??
    itemData.user_id ??
    itemData.finder_id
  if (rawReporter !== undefined) {
    payload[ITEM_OWNER_COLUMN] = cleanString(rawReporter)
  }
  if (requireReporter && !payload[ITEM_OWNER_COLUMN]) {
    return {
      payload: null,
      error: { message: `A valid ${ITEM_OWNER_COLUMN} is required to create an item report.` },
    }
  }

  if (itemData.status !== undefined) {
    const normalizedStatus = normalizeItemStatus(itemData.status)
    if (!normalizedStatus) {
      return {
        payload: null,
        error: { message: `Invalid item status "${itemData.status}".` },
      }
    }
    payload[ITEM_COLUMNS.STATUS] = normalizedStatus
  } else if (!isUpdate) {
    payload[ITEM_COLUMNS.STATUS] = ITEM_STATUSES.REPORTED
  }

  const rawPrivateDetails =
    itemData[ITEM_COLUMNS.PRIVATE_DETAILS] ?? itemData.private_details
  if (rawPrivateDetails !== undefined) {
    payload[ITEM_COLUMNS.PRIVATE_DETAILS] = cleanString(rawPrivateDetails) ?? ''
  }
  if (itemData.tag_number !== undefined) {
    payload[ITEM_COLUMNS.TAG_NUMBER] = cleanString(itemData.tag_number)
  }
  if (itemData.shelf_location !== undefined) {
    payload[ITEM_COLUMNS.SHELF_LOCATION] = cleanString(itemData.shelf_location)
  }
  const rawReporterStudentId =
    itemData[ITEM_COLUMNS.REPORTER_STUDENT_ID] ?? itemData.reporter_student_id ?? itemData.student_id
  if (rawReporterStudentId !== undefined) {
    payload[ITEM_COLUMNS.REPORTER_STUDENT_ID] = cleanString(rawReporterStudentId)
  }

  const rawReward = itemData[ITEM_COLUMNS.REWARD_AMOUNT] ?? itemData.reward_amount_inr
  if (rawReward !== undefined && rawReward !== null && rawReward !== '') {
    const parsedReward = Number(rawReward)
    if (!Number.isFinite(parsedReward) || parsedReward < 0 || parsedReward > 5000) {
      return {
        payload: null,
        error: { message: 'Reward amount must be between Rs 0 and Rs 5000.' },
      }
    }
    const rounded = Math.round(parsedReward)
    payload[ITEM_COLUMNS.REWARD_AMOUNT] = rounded > 0 ? rounded : null
    if (!isUpdate) {
      payload[ITEM_COLUMNS.REWARD_STATUS] = rounded > 0 ? 'offered' : 'none'
    }
  }
  const rawRewardNote = itemData[ITEM_COLUMNS.REWARD_NOTE] ?? itemData.reward_note
  if (rawRewardNote !== undefined) {
    payload[ITEM_COLUMNS.REWARD_NOTE] = cleanString(rawRewardNote)
  }

  return { payload, error: null }
}

/**
 * Create a lost or found item report, optionally uploading an image file first.
 * Automatically cleans up the uploaded image if database insertion fails.
 *
 * @param {object} itemData - Item details (`title`, `category`, `type`, `description`, `color`/`colour`, `brand`, `date`/`incident_date`, `location`, `image_url`/`images`, `hidden_details`)
 * @param {string|object} [reporterIdOrOptions] - Either a reporter UUID string or an options object `{ reporterId, imageFile, bucket }`
 * @returns {Promise<{ data: object | null, error: object | null }>}
 */
export async function createItem(itemData, reporterIdOrOptions = {}) {
  if (DEMO_MODE) return demoStore.createItem(itemData, reporterIdOrOptions)

  const options = typeof reporterIdOrOptions === 'string'
    ? { reporterId: reporterIdOrOptions }
    : (reporterIdOrOptions || {})

  const resolvedReporterId =
    cleanString(options.reporterId) ||
    cleanString(itemData?.[ITEM_OWNER_COLUMN]) ||
    cleanString(itemData?.reporter_id) ||
    cleanString(itemData?.user_id) ||
    cleanString(itemData?.finder_id) ||
    (await getCurrentAuthUserId())

  const { payload, error: validationError } = validateAndNormalizeItemInput(
    { ...itemData, [ITEM_OWNER_COLUMN]: resolvedReporterId },
    { isUpdate: false, requireReporter: true }
  )

  if (validationError) {
    return { data: null, error: validationError }
  }

  const imageFile = options.imageFile || itemData?.imageFile || itemData?.file
  let uploadedImagePath = null

  if (imageFile) {
    const isTestEnv =
      typeof import.meta !== 'undefined' &&
      (import.meta.env?.MODE === 'test' || import.meta.env?.VITEST)
    if (!isTestEnv && typeof window !== 'undefined' && typeof fetch === 'function') {
      const compressed = await compressImageForUpload(imageFile)
      const { data: sessionData } = await supabase.auth.getSession()
      const accessToken = sessionData?.session?.access_token
      const res = await fetch(buildApiUrl(`/uploads/item-photo?type=${encodeURIComponent(payload.type.toLowerCase())}`), {
        method: 'POST',
        headers: {
          'Content-Type': compressed.type || 'image/jpeg',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: compressed,
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success || !json?.data?.photoUrl) {
        return {
          data: null,
          error: {
            message: json?.error || 'Failed to store original photo securely. Please try again.',
          },
        }
      }
      payload[ITEM_COLUMNS.IMAGE_URL] = json.data.photoUrl
      if (json.data.originalPhotoPath) {
        payload.original_photo_path = json.data.originalPhotoPath
      }
    } else {
      const uploadResult = await uploadItemImage(imageFile, {
        bucket: options.bucket || ITEM_IMAGES_BUCKET,
        userId: payload[ITEM_OWNER_COLUMN],
        folder: payload.type.toLowerCase(),
      })

      if (uploadResult.error) {
        return { data: null, error: uploadResult.error }
      }

      uploadedImagePath = uploadResult.data.path
      payload[ITEM_COLUMNS.IMAGE_URL] = uploadResult.data.publicUrl
    }
  }

  try {
    const { data, error } = await supabase
      .from(TABLES.ITEMS)
      .insert(payload)
      .select(PUBLIC_COLUMNS)
      .single()

    if (error) {
      if (uploadedImagePath) {
        await deleteItemImage(uploadedImagePath, {
          bucket: options.bucket || ITEM_IMAGES_BUCKET,
        })
      }
      return {
        data: null,
        error: toServiceError(error, 'Failed to create item report.'),
      }
    }

    return { data, error: null }
  } catch (err) {
    if (uploadedImagePath) {
      await deleteItemImage(uploadedImagePath, {
        bucket: options.bucket || ITEM_IMAGES_BUCKET,
      })
    }
    return {
      data: null,
      error: toServiceError(err, 'Unexpected error creating item report.'),
    }
  }
}

/**
 * Report a lost item. Forces `type: 'LOST'`.
 *
 * @param {object} itemData
 * @param {string|object} [reporterIdOrOptions]
 * @returns {Promise<{ data: object | null, error: object | null }>}
 */
export async function reportLostItem(itemData, reporterIdOrOptions = {}) {
  return createItem({ ...itemData, type: ITEM_TYPES.LOST }, reporterIdOrOptions)
}

/**
 * Report a found item. Forces `type: 'FOUND'`.
 *
 * @param {object} itemData
 * @param {string|object} [reporterIdOrOptions]
 * @returns {Promise<{ data: object | null, error: object | null }>}
 */
export async function reportFoundItem(itemData, reporterIdOrOptions = {}) {
  return createItem({ ...itemData, type: ITEM_TYPES.FOUND }, reporterIdOrOptions)
}

/**
 * Update an existing item's fields and/or replace its image.
 *
 * @param {string} id
 * @param {object} updates
 * @param {object} [options]
 * @param {File|Blob} [options.imageFile]
 * @param {string} [options.bucket=ITEM_IMAGES_BUCKET]
 * @returns {Promise<{ data: object | null, error: object | null }>}
 */
export async function updateItem(id, updates, options = {}) {
  if (DEMO_MODE) return demoStore.updateItemStatus(id, updates?.[ITEM_COLUMNS.STATUS])

  if (!cleanString(id)) {
    return { data: null, error: { message: 'Item ID is required.' } }
  }

  const { payload, error: validationError } = validateAndNormalizeItemInput(updates, {
    isUpdate: true,
  })
  if (validationError) {
    return { data: null, error: validationError }
  }

  const imageFile = options.imageFile || updates?.imageFile || updates?.file
  if (imageFile) {
    const existing = await getItemById(id)
    const previousUrl = existing.data?.[ITEM_COLUMNS.IMAGE_URL] || null
    const uploadResult = await replaceItemImage(imageFile, previousUrl, {
      bucket: options.bucket || ITEM_IMAGES_BUCKET,
      userId: existing.data?.[ITEM_OWNER_COLUMN],
    })
    if (uploadResult.error) {
      return { data: null, error: uploadResult.error }
    }
    payload[ITEM_COLUMNS.IMAGE_URL] = uploadResult.data.publicUrl
  }

  if (Object.keys(payload).length === 0) {
    return { data: null, error: { message: 'No valid fields provided for update.' } }
  }

  try {
    const { data, error } = await supabase
      .from(TABLES.ITEMS)
      .update(payload)
      .eq(ITEM_COLUMNS.ID, id)
      .select(PUBLIC_COLUMNS)
      .single()

    if (error) {
      return {
        data: null,
        error: toServiceError(error, 'Failed to update item.'),
      }
    }

    return { data, error: null }
  } catch (err) {
    return {
      data: null,
      error: toServiceError(err, 'Unexpected error updating item.'),
    }
  }
}

/**
 * Fetch a single item by ID using public columns only (excludes `hidden_details`).
 *
 * @param {string} id
 * @returns {Promise<{ data: object | null, error: object | null }>}
 */
export async function getItemById(id) {
  if (DEMO_MODE) return demoStore.getItemById(id)

  if (!cleanString(id)) {
    return { data: null, error: { message: 'Item ID is required.' } }
  }

  try {
    const { data, error } = await supabase
      .from(TABLES.ITEMS_PUBLIC_VIEW)
      .select(PUBLIC_COLUMNS)
      .eq(ITEM_COLUMNS.ID, id)
      .single()

    if (error) {
      return {
        data: null,
        error: toServiceError(error, 'Failed to fetch item details.'),
      }
    }

    // The public view exposes no relationship for PostgREST to embed, so the
    // reporter's display name comes from the public profile projection.
    let profiles = null
    if (data?.[ITEM_OWNER_COLUMN]) {
      const { data: owner } = await supabase
        .from(TABLES.PROFILES_PUBLIC_VIEW)
        .select('id, full_name')
        .eq('id', data[ITEM_OWNER_COLUMN])
        .maybeSingle()
      profiles = owner || null
    }

    return { data: { ...data, profiles }, error: null }
  } catch (err) {
    return {
      data: null,
      error: toServiceError(err, 'Unexpected error fetching item.'),
    }
  }
}

/**
 * Fetch `hidden_details` for a specific item (intended for the reporter,
 * custodians, and admins).
 *
 * @param {string} itemId
 * @returns {Promise<{ data: { id: string, created_by: string, hidden_details: string | null } | null, error: object | null }>}
 */
export async function getItemPrivateDetails(itemId) {
  if (DEMO_MODE) return demoStore.getItemPrivateDetails(itemId)

  if (!cleanString(itemId)) {
    return { data: null, error: { message: 'Item ID is required.' } }
  }

  try {
    const res = await api.get(`/items/${encodeURIComponent(itemId)}/private-details`)
    if (!res?.success) {
      return {
        data: null,
        error: { message: res?.error || 'Failed to fetch item private details.' },
      }
    }
    return { data: res.data, error: null }
  } catch (err) {
    return {
      data: null,
      error: toServiceError(err, 'Unexpected error fetching item private details.'),
    }
  }
}

/**
 * Internal query helper allowing explicit column lists without exposing
 * `hidden_details` on public `getItems` calls.
 */
async function queryItemsWithColumns(filters = {}, selectColumns, table = TABLES.ITEMS) {
  try {
    let query = supabase.from(table).select(selectColumns, { count: 'exact' })

    if (filters.type) {
      const normalizedType = normalizeItemType(filters.type)
      if (!normalizedType) {
        return { data: null, error: { message: `Invalid item type "${filters.type}".` } }
      }
      query = query.eq(ITEM_COLUMNS.TYPE, normalizedType)
    }

    if (filters.status) {
      const statuses = Array.isArray(filters.status) ? filters.status : [filters.status]
      const normalizedStatuses = statuses
        .map(normalizeItemStatus)
        .filter(Boolean)
      if (statuses.length > 0 && normalizedStatuses.length === 0) {
        return { data: null, error: { message: `Invalid item status filter "${filters.status}".` } }
      }
      const effectiveStatuses = filters.activeOnly
        ? normalizedStatuses.filter((s) => !CLOSED_ITEM_STATUSES.has(s))
        : normalizedStatuses
      if (filters.activeOnly && effectiveStatuses.length === 0) {
        return { data: [], error: null, count: 0 }
      }
      if (effectiveStatuses.length === 1) {
        query = query.eq(ITEM_COLUMNS.STATUS, effectiveStatuses[0])
      } else if (effectiveStatuses.length > 1) {
        query = query.in(ITEM_COLUMNS.STATUS, effectiveStatuses)
      }
    } else if (filters.activeOnly) {
      query = query.in(ITEM_COLUMNS.STATUS, ACTIVE_ITEM_STATUSES).eq('is_dropoff_expired', false)
    }

    if (cleanString(filters.category)) {
      query = query.ilike(ITEM_COLUMNS.CATEGORY, cleanString(filters.category))
    }

    const colourFilter = cleanString(filters.color ?? filters.colour)
    if (colourFilter) {
      query = query.ilike(ITEM_COLUMNS.COLOR, `%${colourFilter}%`)
    }

    if (cleanString(filters.brand)) {
      query = query.ilike(ITEM_COLUMNS.BRAND, `%${cleanString(filters.brand)}%`)
    }

    if (cleanString(filters.location)) {
      query = query.ilike(ITEM_COLUMNS.LOCATION, `%${cleanString(filters.location)}%`)
    }

    if (filters.requirePhoto === true) {
      query = query.not(ITEM_COLUMNS.IMAGE_URL, 'is', null).neq(ITEM_COLUMNS.IMAGE_URL, '')
    }

    const reporterFilter = cleanString(filters.reporterId ?? filters.userId)
    if (reporterFilter) {
      query = query.eq(ITEM_OWNER_COLUMN, reporterFilter)
    }

    const dateFromRaw = filters.dateFrom ?? filters.startDate
    let dateFromIso = null
    if (dateFromRaw) {
      const { iso, error: dateError } = parseDateToIso(dateFromRaw)
      if (dateError) return { data: null, error: { message: dateError } }
      if (iso) {
        dateFromIso = iso
        query = query.gte(ITEM_COLUMNS.DATE_REPORTED, iso)
      }
    }

    const dateToRaw = filters.dateTo ?? filters.endDate
    if (dateToRaw) {
      const { iso, error: dateError } = parseDateToIso(dateToRaw, { endOfDay: true })
      if (dateError) return { data: null, error: { message: dateError } }
      if (iso) {
        if (dateFromIso && new Date(dateFromIso) > new Date(iso)) {
          return { data: null, error: { message: 'dateFrom cannot be later than dateTo.' } }
        }
        query = query.lte(ITEM_COLUMNS.DATE_REPORTED, iso)
      }
    }

    const rawSearch = cleanString(filters.search ?? filters.query)
    if (rawSearch) {
      const term = sanitizeSearchTerm(rawSearch)
      if (term) {
        query = query.or(
          [
            ITEM_COLUMNS.TITLE,
            ITEM_COLUMNS.DESCRIPTION,
            ITEM_COLUMNS.BRAND,
            ITEM_COLUMNS.LOCATION,
            ITEM_COLUMNS.CATEGORY,
          ]
            .map((column) => `${column}.ilike.%${term}%`)
            .join(',')
        )
      }
    }

    const sortBy = VALID_SORT_COLUMNS.has(filters.sortBy)
      ? filters.sortBy
      : 'created_at'
    const ascending = String(filters.sortOrder || 'desc').toLowerCase() === 'asc'
    query = query.order(sortBy, { ascending })

    const limit = Number.isInteger(filters.limit) && filters.limit > 0
      ? filters.limit
      : (Number.isInteger(filters.pageSize) && filters.pageSize > 0 ? filters.pageSize : null)

    if (limit) {
      const page = Number.isInteger(filters.page) && filters.page > 0 ? filters.page : null
      const offset = Number.isInteger(filters.offset) && filters.offset >= 0
        ? filters.offset
        : (page ? (page - 1) * limit : 0)
      query = query.range(offset, offset + limit - 1)
    }

    const { data, error, count } = await query

    if (error) {
      return {
        data: null,
        error: toServiceError(error, 'Failed to fetch items.'),
      }
    }

    let rows = data || []
    let effectiveCount = count
    if (filters.hideStaleLost) {
      const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000
      const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000
      const cutoff = Date.now() - ninetyDaysMs
      const dropoffCutoff = Date.now() - fourteenDaysMs
      const filtered = rows.filter((item) => {
        const itemType = normalizeItemType(item.type)
        const itemStatus = normalizeItemStatus(item.status)
        if (itemType === ITEM_TYPES.FOUND && itemStatus === ITEM_STATUSES.REPORTED) {
          if (item.is_dropoff_expired) return false
          const createdTs = item[ITEM_COLUMNS.CREATED_AT] ? new Date(item[ITEM_COLUMNS.CREATED_AT]).getTime() : NaN
          if (!Number.isNaN(createdTs) && createdTs < dropoffCutoff) return false
          return true
        }
        if (itemType !== ITEM_TYPES.LOST) return true
        const refDate = item[ITEM_COLUMNS.DATE_REPORTED] || item[ITEM_COLUMNS.CREATED_AT]
        if (!refDate) return true
        const ts = new Date(refDate).getTime()
        return Number.isNaN(ts) || ts >= cutoff
      })
      if (filtered.length !== rows.length && Number.isFinite(effectiveCount)) {
        effectiveCount = Math.max(0, effectiveCount - (rows.length - filtered.length))
      }
      rows = filtered
    }

    return { data: rows, error: null, count: effectiveCount }
  } catch (err) {
    return {
      data: null,
      error: toServiceError(err, 'Unexpected error fetching items.'),
    }
  }
}

/**
 * List items with search, multi-facet filtering, sorting, and pagination.
 * Always uses `PUBLIC_COLUMNS` (never selects `hidden_details`).
 *
 * @param {object} [filters]
 * @returns {Promise<{ data: object[] | null, error: object | null, count?: number }>}
 */
export async function getItems(filters = {}) {
  if (DEMO_MODE) return demoStore.getItems(filters)

  // `items` RLS only exposes a member's own rows; the browsable catalogue is
  // the granted `items_public_view`, which has no FK relationship for a
  // PostgREST owner embed.
  return queryItemsWithColumns(filters, PUBLIC_COLUMNS, TABLES.ITEMS_PUBLIC_VIEW)
}

/**
 * List lost items with optional filters (public columns only).
 * @param {object} [filters]
 * @returns {Promise<{ data: object[] | null, error: object | null, count?: number }>}
 */
export async function getLostItems(filters = {}) {
  return getItems({ ...filters, type: ITEM_TYPES.LOST })
}

/**
 * List found items with optional filters (public columns only).
 * @param {object} [filters]
 * @returns {Promise<{ data: object[] | null, error: object | null, count?: number }>}
 */
export async function getFoundItems(filters = {}) {
  return getItems({ ...filters, type: ITEM_TYPES.FOUND })
}

/**
 * List items reported by a specific user (defaults to current authenticated user).
 * Includes `hidden_details` for the reporter's own rows.
 * @param {string} [userId]
 * @param {object} [filters]
 * @returns {Promise<{ data: object[] | null, error: object | null, count?: number }>}
 */
export async function getMyItems(userId, filters = {}) {
  if (DEMO_MODE) return demoStore.getMyItems(userId, filters)

  const resolvedUserId = cleanString(userId) || (await getCurrentAuthUserId())
  if (!resolvedUserId) {
    return { data: null, error: { message: 'User must be signed in to view their items.' } }
  }
  const selectColumns = `${OWNER_COLUMNS}, ${ITEM_OWNER_EMBED} (full_name)`
  return queryItemsWithColumns({ ...filters, reporterId: resolvedUserId }, selectColumns)
}

/**
 * Search items by keyword with optional additional filters.
 * @param {string} queryText
 * @param {object} [filters]
 * @returns {Promise<{ data: object[] | null, error: object | null, count?: number }>}
 */
export async function searchItems(queryText, filters = {}) {
  return getItems({ ...filters, search: queryText })
}

/**
 * Transition an item's status and optionally record an audit log entry.
 *
 * @param {string} id
 * @param {string} newStatus
 * @param {string|{ remarks?: string, userId?: string, strictTransition?: boolean }} [remarksOrOptions='']
 * @returns {Promise<{ data: object | null, error: object | null }>}
 */
export async function updateItemStatus(id, newStatus, remarksOrOptions = '') {
  if (DEMO_MODE) return demoStore.updateItemStatus(id, newStatus)

  if (!cleanString(id)) {
    return { data: null, error: { message: 'Item ID is required.' } }
  }

  const normalizedStatus = normalizeItemStatus(newStatus)
  if (!normalizedStatus) {
    return {
      data: null,
      error: { message: `Invalid item status "${newStatus}".` },
    }
  }

  const options = typeof remarksOrOptions === 'string'
    ? { remarks: remarksOrOptions }
    : (remarksOrOptions || {})

  try {
    const existingResult = await getItemById(id)
    if (existingResult.error || !existingResult.data) {
      return {
        data: null,
        error: existingResult.error || { message: 'Item not found.' },
      }
    }

    const previousStatus = existingResult.data[ITEM_COLUMNS.STATUS]

    if (options.strictTransition && previousStatus !== normalizedStatus) {
      const allowed = getAllowedStatusTransitions(previousStatus)
      if (!allowed.includes(normalizedStatus)) {
        return {
          data: null,
          error: {
            message: `Invalid status transition from "${previousStatus}" to "${normalizedStatus}".`,
          },
        }
      }
    }

    const { data, error } = await supabase
      .from(TABLES.ITEMS)
      .update({ [ITEM_COLUMNS.STATUS]: normalizedStatus })
      .eq(ITEM_COLUMNS.ID, id)
      .select(PUBLIC_COLUMNS)
      .single()

    if (error) {
      return {
        data: null,
        error: toServiceError(error, 'Failed to update item status.'),
      }
    }

    // Status transitions are audited inside the staff-only
    // `update_item_status()` RPC. Clients hold no INSERT privilege on
    // `audit_logs`, so this path intentionally writes no audit row: it only
    // edits the caller's own item (enforced by RLS).
    return { data, error: null }
  } catch (err) {
    return {
      data: null,
      error: toServiceError(err, 'Unexpected error updating item status.'),
    }
  }
}

/**
 * Update private ownership verification details on an item (typically FOUND items).
 *
 * @param {string} id
 * @param {string} privateDetails
 * @returns {Promise<{ data: object | null, error: object | null }>}
 */
export async function updatePrivateDetails(id, privateDetails) {
  return updateItem(id, { [ITEM_COLUMNS.PRIVATE_DETAILS]: privateDetails })
}

/**
 * Delete an item and clean up its associated image in Supabase Storage (if any).
 *
 * @param {string} id
 * @param {object} [options]
 * @param {string} [options.bucket=ITEM_IMAGES_BUCKET]
 * @returns {Promise<{ data: { deleted: boolean, id: string } | null, error: object | null }>}
 */
export async function deleteItem(id, options = {}) {
  if (DEMO_MODE) {
    return { data: { deleted: false, id }, error: { message: 'Delete is disabled in demo mode.' } }
  }

  if (!cleanString(id)) {
    return { data: null, error: { message: 'Item ID is required.' } }
  }

  try {
    const existing = await getItemById(id)
    const imageUrl = existing.data?.[ITEM_COLUMNS.IMAGE_URL] || null

    const { error } = await supabase
      .from(TABLES.ITEMS)
      .delete()
      .eq(ITEM_COLUMNS.ID, id)

    if (error) {
      return {
        data: null,
        error: toServiceError(error, 'Failed to delete item.'),
      }
    }

    if (imageUrl) {
      await deleteItemImage(imageUrl, {
        bucket: options.bucket || ITEM_IMAGES_BUCKET,
      })
    }

    return { data: { deleted: true, id }, error: null }
  } catch (err) {
    return {
      data: null,
      error: toServiceError(err, 'Unexpected error deleting item.'),
    }
  }
}

export const itemService = {
  ITEM_IMAGES_BUCKET,
  MAX_IMAGE_SIZE_BYTES,
  ALLOWED_IMAGE_MIME_TYPES,
  PUBLIC_COLUMNS,
  ITEM_TYPES,
  ITEM_STATUSES,
  normalizeItemType,
  normalizeItemStatus,
  getAllowedStatusTransitions,
  validateImageFile,
  uploadItemImage,
  deleteItemImage,
  replaceItemImage,
  extractStoragePath,
  validateAndNormalizeItemInput,
  createItem,
  reportLostItem,
  reportFoundItem,
  updateItem,
  getItemById,
  getItemPrivateDetails,
  getItems,
  getLostItems,
  getFoundItems,
  getMyItems,
  searchItems,
  updateItemStatus,
  updatePrivateDetails,
  deleteItem,
}

export default itemService
