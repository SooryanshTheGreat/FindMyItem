/**
 * Bake a heavy privacy blur into a small JPEG thumbnail in the browser using <canvas>.
 * The returned File has blurred pixels permanently encoded, never relying on CSS.
 *
 * @param {File} file
 * @param {{ maxSize?: number, blurPx?: number, quality?: number }} [options]
 * @returns {Promise<File|null>}
 */
export async function createBlurredThumbnailFile(
  file,
  { maxSize = 480, blurPx = 18, quality = 0.72 } = {}
) {
  if (typeof document === 'undefined' || !file) return null

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Could not decode image for thumbnail blur.'))
      el.src = objectUrl
    })

    const srcW = img.naturalWidth || img.width || maxSize
    const srcH = img.naturalHeight || img.height || maxSize
    const scale = Math.min(1, maxSize / Math.max(srcW, srcH))
    const targetW = Math.max(32, Math.round(srcW * scale))
    const targetH = Math.max(32, Math.round(srcH * scale))

    const canvas = document.createElement('canvas')
    canvas.width = targetW
    canvas.height = targetH
    const ctx = canvas.getContext('2d')
    if (!ctx) return null

    // Downscale to tiny buffer first (pixelate fallback if ctx.filter is unsupported)
    const tinyW = Math.max(12, Math.round(targetW / 12))
    const tinyH = Math.max(12, Math.round(targetH / 12))
    const tinyCanvas = document.createElement('canvas')
    tinyCanvas.width = tinyW
    tinyCanvas.height = tinyH
    const tinyCtx = tinyCanvas.getContext('2d')
    if (tinyCtx) {
      tinyCtx.drawImage(img, 0, 0, tinyW, tinyH)
    }

    if (typeof ctx.filter === 'string') {
      ctx.filter = `blur(${blurPx}px)`
    }
    ctx.drawImage(tinyCtx ? tinyCanvas : img, -blurPx, -blurPx, targetW + blurPx * 2, targetH + blurPx * 2)
    ctx.filter = 'none'

    const blob = await new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
    )
    if (!blob) return null

    const baseName = String(file.name || 'item').replace(/\.[^.]+$/, '')
    return new File([blob], `blur-thumb-${baseName}.jpg`, { type: 'image/jpeg' })
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
