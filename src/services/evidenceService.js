import crypto from 'node:crypto'
import sharp from 'sharp'
import { supabaseAdmin } from '../lib/supabaseAdmin.js'

export const CLAIM_EVIDENCE_BUCKET = 'claim-evidence'
export const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024

/**
 * Detect file format from magic bytes.
 * @param {Buffer} buffer
 * @returns {'jpeg'|'png'|'webp'|'pdf'|null}
 */
export function detectFileFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null
  
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg'
  
  // PNG: 89 50 4E 47
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'png'
  
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.length >= 12 &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp'
  }
  
  // PDF: %PDF-
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') return 'pdf'
  
  return null
}

const MIME_BY_FORMAT = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
}

const EXT_BY_FORMAT = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
  pdf: 'pdf',
}

/**
 * Processes and uploads documentary evidence to private bucket.
 * Strips EXIF from images.
 * 
 * @param {Buffer} buffer
 * @param {{ userId: string, filename?: string }} options
 * @returns {Promise<{ url: string, filename: string, size: number, mimeType: string }>}
 */
export async function processAndUploadEvidence(buffer, { userId, filename = 'evidence' } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('File is empty or missing.')
  }
  if (buffer.length > MAX_EVIDENCE_BYTES) {
    throw new Error('File exceeds the 5 MB upload limit.')
  }

  const format = detectFileFormat(buffer)
  if (!format) {
    throw new Error('Unsupported file format. Only JPEG, PNG, WebP, and PDF are allowed.')
  }

  const uuid = crypto.randomUUID()
  const ext = EXT_BY_FORMAT[format]
  const mimeType = MIME_BY_FORMAT[format]
  
  let finalBuffer = buffer
  
  // Strip EXIF from images using sharp
  if (['jpeg', 'png', 'webp'].includes(format)) {
    const pipeline = sharp(buffer).rotate()
    if (format === 'jpeg') {
      finalBuffer = await pipeline.jpeg({ quality: 88, mozjpeg: true }).toBuffer()
    } else if (format === 'png') {
      finalBuffer = await pipeline.png({ compressionLevel: 8 }).toBuffer()
    } else if (format === 'webp') {
      finalBuffer = await pipeline.webp({ quality: 86 }).toBuffer()
    }
  }

  const storagePath = `${userId}/${uuid}.${ext}`
  
  const { error: uploadErr } = await supabaseAdmin.storage
    .from(CLAIM_EVIDENCE_BUCKET)
    .upload(storagePath, finalBuffer, { 
      contentType: mimeType, 
      upsert: false 
    })

  if (uploadErr) {
    throw new Error(`Failed to store evidence: ${uploadErr.message}`)
  }

  return {
    url: storagePath,
    filename: `${filename.split('.')[0]}.${ext}`,
    size: finalBuffer.length,
    mimeType: mimeType
  }
}

/**
 * Generates a short-lived signed URL for evidence preview.
 * 
 * @param {string} storagePath
 * @param {number} [expiresIn=300]
 * @returns {Promise<string>}
 */
export async function getEvidenceSignedUrl(storagePath, expiresIn = 300) {
  if (!storagePath) return null
  
  const { data, error } = await supabaseAdmin.storage
    .from(CLAIM_EVIDENCE_BUCKET)
    .createSignedUrl(storagePath, expiresIn)
    
  if (error || !data?.signedUrl) {
    console.error('[EvidenceService] Failed to sign URL:', error)
    return null
  }
  
  return data.signedUrl
}
