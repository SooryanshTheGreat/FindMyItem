const TARGET_MAX_BYTES = 3.8 * 1024 * 1024
const MAX_DIMENSION = 1600

/**
 * Compresses/resizes a browser File/Blob so it fits comfortably under the 4 MB
 * Vercel/Express body limit before uploading.
 *
 * @param {File|Blob} file
 * @returns {Promise<Blob>}
 */
export async function compressImageForUpload(file) {
  if (!file) throw new Error('No image file provided.')
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return file
  }
  if (file.size <= TARGET_MAX_BYTES) {
    return file
  }

  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap, 0, 0, width, height)

    let quality = 0.85
    let blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    while (blob && blob.size > TARGET_MAX_BYTES && quality > 0.35) {
      quality -= 0.15
      blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    }
    return blob || file
  } finally {
    bitmap.close?.()
  }
}
