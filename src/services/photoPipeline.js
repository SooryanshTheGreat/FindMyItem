import crypto from 'node:crypto'
import sharp from 'sharp'
import { supabaseAdmin } from '../lib/supabaseAdmin.js'

export const FOUND_ORIGINALS_BUCKET = 'found-item-originals'
export const FOUND_PREVIEWS_BUCKET = 'found-item-previews'
export const LOST_IMAGES_BUCKET = 'item-images'
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024

/**
 * Detect real image format from magic bytes (never trusts filename or MIME header).
 * @param {Buffer} buffer
 * @returns {'jpeg'|'png'|'webp'|null}
 */
export function detectImageTypeByMagicBytes(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg'
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'png'
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp'
  }
  return null
}

function encodeCleanImage(pipeline, format) {
  if (format === 'png') {
    return pipeline.png({ compressionLevel: 8 }).toBuffer()
  }
  if (format === 'webp') {
    return pipeline.webp({ quality: 86 }).toBuffer()
  }
  return pipeline.jpeg({ quality: 88, mozjpeg: true }).toBuffer()
}

const MIME_BY_FORMAT = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
}

const EXT_BY_FORMAT = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
}

/**
 * Validates magic bytes (JPEG/PNG/WebP, <= 4 MB), strips EXIF/GPS by re-encoding
 * through sharp, and stores:
 * - FOUND: sharp original in private `found-item-originals`, plus 24px max
 *   gaussian-blurred (sigma 7, JPEG quality 30) preview in `found-item-previews`.
 * - LOST: normal EXIF-stripped image in public `item-images`.
 *
 * @param {Buffer} buffer
 * @param {{ itemType?: 'lost'|'found', userId?: string }} [options]
 * @returns {Promise<{ photoUrl: string, originalPhotoPath: string | null }>}
 */
export async function processAndUploadItemPhoto(buffer, { itemType = 'found', userId = 'anon' } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    const err = new Error('Image file is empty or missing.')
    err.status = 400
    throw err
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    const err = new Error('Image exceeds the 4 MB upload limit.')
    err.status = 400
    throw err
  }

  const format = detectImageTypeByMagicBytes(buffer)
  if (!format) {
    const err = new Error('Unsupported image format. Only JPEG, PNG, and WebP are allowed.')
    err.status = 400
    throw err
  }

  const normalizedType = String(itemType || 'found').toLowerCase() === 'lost' ? 'lost' : 'found'
  const uuid = crypto.randomUUID()
  const ext = EXT_BY_FORMAT[format]
  const contentType = MIME_BY_FORMAT[format]

  // Auto-orient and re-encode without metadata so all EXIF/GPS tags are stripped.
  const cleanOriginalBuffer = await encodeCleanImage(sharp(buffer).rotate(), format)

  if (normalizedType === 'lost') {
    const lostPath = `lost/${userId}/${uuid}.${ext}`
    const { error: uploadErr } = await supabaseAdmin.storage
      .from(LOST_IMAGES_BUCKET)
      .upload(lostPath, cleanOriginalBuffer, { contentType, upsert: false })

    if (uploadErr) {
      throw new Error(`Failed to store lost item photo: ${uploadErr.message}`)
    }

    const { data: pubData } = supabaseAdmin.storage.from(LOST_IMAGES_BUCKET).getPublicUrl(lostPath)
    return { photoUrl: pubData.publicUrl, originalPhotoPath: null }
  }

  // FOUND item: store sharp original in private bucket first; fail if it cannot be stored.
  const originalPath = `originals/${uuid}.${ext}`
  const { error: origErr } = await supabaseAdmin.storage
    .from(FOUND_ORIGINALS_BUCKET)
    .upload(originalPath, cleanOriginalBuffer, { contentType, upsert: false })

  if (origErr) {
    throw new Error(`Failed to store private original photo: ${origErr.message}`)
  }

  // Generate 24px max, gaussian blur sigma 7, JPEG quality 30 preview.
  const previewBuffer = await sharp(buffer)
    .rotate()
    .resize({ width: 24, height: 24, fit: 'inside', withoutEnlargement: true })
    .blur(7)
    .jpeg({ quality: 30 })
    .toBuffer()

  const previewPath = `previews/${uuid}.jpg`
  const { error: prevErr } = await supabaseAdmin.storage
    .from(FOUND_PREVIEWS_BUCKET)
    .upload(previewPath, previewBuffer, { contentType: 'image/jpeg', upsert: false })

  if (prevErr) {
    await supabaseAdmin.storage.from(FOUND_ORIGINALS_BUCKET).remove([originalPath]).catch(() => {})
    throw new Error(`Failed to store blurred preview photo: ${prevErr.message}`)
  }

  const { data: pubData } = supabaseAdmin.storage.from(FOUND_PREVIEWS_BUCKET).getPublicUrl(previewPath)
  return {
    photoUrl: pubData.publicUrl,
    originalPhotoPath: originalPath,
  }
}
