/**
 * 1080x1920 PNG Share Card generator (Instagram Story / WhatsApp ready).
 * Supports multiple collector themes and draws a large fantasy-style rank crest.
 * Never includes private details (hidden_details, contact info, or OTPs).
 */

const CARD_THEMES = {
  teal: {
    bg: '#132A2E',
    surface: '#1C3A40',
    accent: '#D96B27',
    accentLight: '#E88A56',
    text: '#FAF8F5',
    muted: '#A9C0C4',
    crestTrim: '#F59E0B',
  },
  obsidian: {
    bg: '#0E1015',
    surface: '#191D26',
    accent: '#D97706',
    accentLight: '#FBBF24',
    text: '#F8FAFC',
    muted: '#94A3B8',
    crestTrim: '#FBBF24',
  },
  terracotta: {
    bg: '#2A1814',
    surface: '#3D231D',
    accent: '#E07A5F',
    accentLight: '#F4A261',
    text: '#FFF8F3',
    muted: '#D6B8B0',
    crestTrim: '#FDE68A',
  },
}

function wrapText(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/).filter(Boolean)
  const lines = []
  let current = ''
  for (const word of words) {
    const test = current ? `${current} ${word}` : word
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current)
      current = word
    } else {
      current = test
    }
  }
  if (current) lines.push(current)
  return lines
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

function drawFantasyCrest(ctx, cx, cy, level, palette) {
  ctx.save()
  ctx.translate(cx, cy)

  // Outer dashed rune ring
  ctx.save()
  ctx.strokeStyle = palette.crestTrim
  ctx.globalAlpha = 0.35
  ctx.lineWidth = 4
  ctx.setLineDash([14, 12])
  ctx.beginPath()
  ctx.arc(0, 0, 175, 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()

  // Wings for Lv.2+
  if (level >= 2) {
    ctx.fillStyle = palette.accentLight
    ctx.beginPath()
    ctx.moveTo(-100, -35)
    ctx.quadraticCurveTo(-210, -70, -195, -145)
    ctx.quadraticCurveTo(-135, -115, -88, -75)
    ctx.closePath()
    ctx.fill()

    ctx.beginPath()
    ctx.moveTo(100, -35)
    ctx.quadraticCurveTo(210, -70, 195, -145)
    ctx.quadraticCurveTo(135, -115, 88, -75)
    ctx.closePath()
    ctx.fill()
  }

  // Crown for Lv.3+
  if (level >= 3) {
    ctx.fillStyle = palette.crestTrim
    ctx.beginPath()
    ctx.moveTo(-64, -126)
    ctx.lineTo(-44, -172)
    ctx.lineTo(0, -140)
    ctx.lineTo(44, -172)
    ctx.lineTo(64, -126)
    ctx.closePath()
    ctx.fill()
  }

  // Heraldic Shield
  ctx.fillStyle = palette.surface
  ctx.strokeStyle = palette.crestTrim
  ctx.lineWidth = 10
  ctx.beginPath()
  ctx.moveTo(-105, -108)
  ctx.lineTo(0, -135)
  ctx.lineTo(105, -108)
  ctx.lineTo(105, 5)
  ctx.quadraticCurveTo(105, 92, 0, 145)
  ctx.quadraticCurveTo(-105, 92, -105, 5)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()

  // Center Star
  ctx.fillStyle = palette.crestTrim
  ctx.beginPath()
  for (let i = 0; i < 10; i += 1) {
    const angle = (Math.PI / 5) * i - Math.PI / 2
    const r = i % 2 === 0 ? 64 : 28
    const px = Math.cos(angle) * r
    const py = Math.sin(angle) * r
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fill()

  // Inner gem
  ctx.fillStyle = palette.accent
  ctx.beginPath()
  ctx.arc(0, 0, 18, 0, Math.PI * 2)
  ctx.fill()

  // Level Banner
  drawRoundedRect(ctx, -78, 118, 156, 48, 24)
  ctx.fillStyle = palette.crestTrim
  ctx.fill()
  ctx.fillStyle = palette.bg
  ctx.font = '800 28px "Plus Jakarta Sans", sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(`LEVEL ${level}`, 0, 152)

  ctx.restore()
}

function loadImageSafe(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null)
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = url
  })
}

export async function generateShareCardPng({
  template = 'lost',
  cardTheme = 'teal',
  title = 'Campus Item',
  holderName = 'Campus Hero',
  location = 'Campus',
  dateLabel = '',
  photoUrl = '',
  itemUrl = '',
  returnsCount = 1,
  rankLevel = 4,
  rankTitle = 'Campus Hero',
  points = 100,
  badges = ['First Return'],
}) {
  const palette = CARD_THEMES[cardTheme] || CARD_THEMES.teal
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = 1920
  const ctx = canvas.getContext('2d')

  // Background
  ctx.fillStyle = palette.bg
  ctx.fillRect(0, 0, 1080, 1920)

  // Subtle decorative corner arcs
  ctx.save()
  ctx.strokeStyle = palette.crestTrim
  ctx.globalAlpha = 0.12
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(960, 140, 260, 0, Math.PI * 2)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(120, 1780, 320, 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()

  // Top accent bar
  ctx.fillStyle = palette.accent
  ctx.fillRect(0, 0, 1080, 22)

  // Brand header
  ctx.fillStyle = palette.accentLight
  ctx.font = '700 30px "Plus Jakarta Sans", sans-serif'
  ctx.fillText('FIND MY ITEM · HALL OF HEROES', 88, 120)

  if (template === 'returned') {
    // Big Fantasy Crest
    drawFantasyCrest(ctx, 540, 390, rankLevel, palette)

    ctx.textAlign = 'center'
    ctx.fillStyle = palette.crestTrim
    ctx.font = '700 32px "Plus Jakarta Sans", sans-serif'
    ctx.fillText(String(rankTitle).toUpperCase(), 540, 620)

    ctx.fillStyle = palette.text
    ctx.font = '700 74px Georgia, serif'
    const headlineLines = wrapText(ctx, holderName || `Returned ${title}`, 900)
    let y = 710
    for (const line of headlineLines.slice(0, 2)) {
      ctx.fillText(line, 540, y)
      y += 88
    }

    ctx.fillStyle = palette.muted
    ctx.font = '500 34px "Plus Jakarta Sans", sans-serif'
    ctx.fillText(`Helped return ${title} on campus`, 540, y + 12)
    ctx.textAlign = 'left'

    // Stats Grid
    const cardY = y + 70
    drawRoundedRect(ctx, 88, cardY, 434, 280, 32)
    ctx.fillStyle = palette.surface
    ctx.fill()
    drawRoundedRect(ctx, 558, cardY, 434, 280, 32)
    ctx.fillStyle = palette.surface
    ctx.fill()

    ctx.fillStyle = palette.muted
    ctx.font = '600 28px "Plus Jakarta Sans", sans-serif'
    ctx.fillText('KARMA POINTS', 132, cardY + 78)
    ctx.fillText('VERIFIED RETURNS', 602, cardY + 78)

    ctx.fillStyle = palette.text
    ctx.font = '700 94px Georgia, serif'
    ctx.fillText(`${points}`, 132, cardY + 195)

    ctx.fillStyle = palette.accentLight
    ctx.fillText(`${returnsCount}`, 602, cardY + 195)

    // Unlocked Badges Strip
    const badgeY = cardY + 330
    drawRoundedRect(ctx, 88, badgeY, 904, 190, 28)
    ctx.fillStyle = palette.surface
    ctx.fill()
    ctx.fillStyle = palette.muted
    ctx.font = '600 26px "Plus Jakarta Sans", sans-serif'
    ctx.fillText('ACHIEVEMENT BADGES', 132, badgeY + 62)

    ctx.fillStyle = palette.crestTrim
    ctx.font = '700 34px "Plus Jakarta Sans", sans-serif'
    const badgeText = Array.isArray(badges) && badges.length > 0 ? badges.join('  ·  ') : 'Campus Scout'
    ctx.fillText(badgeText, 132, badgeY + 128)
  } else {
    // Template (a): "LOST: <item>" with photo, location, date, link
    ctx.fillStyle = palette.text
    ctx.font = '700 78px Georgia, serif'
    const headlineLines = wrapText(ctx, `LOST: ${title}`, 904)
    let y = 240
    for (const line of headlineLines.slice(0, 3)) {
      ctx.fillText(line, 88, y)
      y += 96
    }

    const imgY = y + 30
    drawRoundedRect(ctx, 88, imgY, 904, 640, 32)
    ctx.fillStyle = palette.surface
    ctx.fill()

    const img = await loadImageSafe(photoUrl)
    if (img) {
      ctx.save()
      drawRoundedRect(ctx, 88, imgY, 904, 640, 32)
      ctx.clip()
      const scale = Math.max(904 / img.width, 640 / img.height)
      const dw = img.width * scale
      const dh = img.height * scale
      ctx.drawImage(img, 88 + (904 - dw) / 2, imgY + (640 - dh) / 2, dw, dh)
      ctx.restore()
    } else {
      ctx.fillStyle = palette.muted
      ctx.font = '500 34px "Plus Jakarta Sans", sans-serif'
      ctx.fillText('No photo provided — check description on item page', 140, imgY + 330)
    }

    const metaY = imgY + 730
    ctx.fillStyle = palette.muted
    ctx.font = '500 32px "Plus Jakarta Sans", sans-serif'
    ctx.fillText(`Last seen: ${location || 'Campus'}`, 88, metaY)
    if (dateLabel) {
      ctx.fillText(`Date: ${dateLabel}`, 88, metaY + 56)
    }
  }

  // Footer link box
  drawRoundedRect(ctx, 88, 1620, 904, 180, 28)
  ctx.fillStyle = palette.text
  ctx.fill()
  ctx.fillStyle = palette.bg
  ctx.font = '700 30px "Plus Jakarta Sans", sans-serif'
  ctx.fillText('Verify or help return on Find MY Item:', 132, 1690)
  ctx.fillStyle = palette.accent
  ctx.font = '600 26px "Plus Jakarta Sans", sans-serif'
  ctx.fillText(String(itemUrl || window.location.href).slice(0, 56), 132, 1748)

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) return reject(new Error('Failed to generate PNG image'))
      resolve(blob)
    }, 'image/png')
  })
}

export async function shareOrDownloadCard(options) {
  const blob = await generateShareCardPng(options)
  const fileName = `findmyitem-${options.template || 'card'}.png`
  const file = new File([blob], fileName, { type: 'image/png' })

  if (navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
    try {
      await navigator.share({
        title: options.title || 'Find MY Item',
        text: options.shareText || 'Help return this campus item on Find MY Item',
        files: [file],
      })
      return { method: 'share' }
    } catch (err) {
      if (err?.name === 'AbortError') return { method: 'cancelled' }
    }
  }

  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return { method: 'download' }
}
