import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'

const ORIGINALS_DIR = path.resolve('design-assets/originals')
const OUT_DIR = path.resolve('src/assets/art')
const SCENES_DIR = path.join(OUT_DIR, 'scenes')
const ICONS_DIR = path.join(OUT_DIR, 'icons')

fs.mkdirSync(SCENES_DIR, { recursive: true })
fs.mkdirSync(ICONS_DIR, { recursive: true })

const SCENES = [
  { key: 'quad', file: 'campus-quad.jpg' },
  { key: 'robot', file: 'robot-statue.jpg' },
  { key: 'bench', file: 'bench-scene.jpg' },
]

const SCENE_WIDTHS = [640, 1280, 2400]

// Exact circle centers & radii detected from design-assets/originals/item-icons.jpg
const ICON_CIRCLES = [
  { name: 'icon-backpack', cx: 190.5, cy: 143.0, r: 99 },
  { name: 'icon-diary', cx: 512.0, cy: 143.0, r: 99 },
  { name: 'icon-bottle', cx: 831.5, cy: 143.0, r: 99 },
  { name: 'icon-phone', cx: 191.5, cy: 408.5, r: 98 },
  { name: 'icon-headphones', cx: 511.5, cy: 407.0, r: 100 },
  { name: 'icon-keys', cx: 831.0, cy: 408.0, r: 100 },
]

const rows = []
let totalBytes = 0

function recordFile(relPath, bytes, note = '') {
  totalBytes += bytes
  rows.push({
    file: relPath,
    kb: (bytes / 1024).toFixed(1),
    bytes,
    note,
  })
}

async function buildScenes() {
  const placeholders = {}

  for (const scene of SCENES) {
    const srcPath = path.join(ORIGINALS_DIR, scene.file)
    const meta = await sharp(srcPath).metadata()

    // Upscale 2x with lanczos3 + light median denoise
    const upscaledBuf = await sharp(srcPath)
      .resize({ width: meta.width * 2, kernel: sharp.kernel.lanczos3 })
      .median(3)
      .toBuffer()

    // Tiny 24px blurred base64 placeholder
    const placeholderBuf = await sharp(srcPath)
      .resize({ width: 24 })
      .blur(2)
      .webp({ quality: 40 })
      .toBuffer()
    placeholders[scene.key] = `data:image/webp;base64,${placeholderBuf.toString('base64')}`

    for (const width of SCENE_WIDTHS) {
      const webpName = `${scene.key}-${width}.webp`
      const webpPath = path.join(SCENES_DIR, webpName)
      const webpBuf = await sharp(upscaledBuf)
        .resize({ width, kernel: sharp.kernel.lanczos3 })
        .webp({ quality: 72 })
        .toBuffer()
      fs.writeFileSync(webpPath, webpBuf)
      recordFile(`scenes/${webpName}`, webpBuf.length, `${width}w WebP`)

      // Export AVIF only if smaller than WebP
      const avifName = `${scene.key}-${width}.avif`
      const avifPath = path.join(SCENES_DIR, avifName)
      const avifBuf = await sharp(upscaledBuf)
        .resize({ width, kernel: sharp.kernel.lanczos3 })
        .avif({ quality: 52 })
        .toBuffer()
      if (avifBuf.length < webpBuf.length) {
        fs.writeFileSync(avifPath, avifBuf)
        recordFile(`scenes/${avifName}`, avifBuf.length, `${width}w AVIF (<WebP)`)
      } else if (fs.existsSync(avifPath)) {
        fs.unlinkSync(avifPath)
      }
    }
  }

  return placeholders
}

async function buildIcons() {
  const iconsSrc = path.join(ORIGINALS_DIR, 'item-icons.jpg')
  for (const icon of ICON_CIRCLES) {
    const left = Math.round(icon.cx - icon.r)
    const top = Math.round(icon.cy - icon.r)
    const box = Math.round(icon.r * 2)

    const croppedBuf = await sharp(iconsSrc)
      .extract({ left, top, width: box, height: box })
      .median(3)
      .toBuffer()

    for (const size of [256, 512]) {
      const maskSvg = Buffer.from(
        `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2 - 2}" fill="#ffffff"/></svg>`
      )

      const basePng = await sharp(croppedBuf)
        .resize(size, size, { kernel: sharp.kernel.lanczos3 })
        .ensureAlpha()
        .composite([{ input: maskSvg, blend: 'dest-in' }])
        .png({ compressionLevel: 9, palette: true, quality: 88 })
        .toBuffer()

      const pngName = `${icon.name}-${size}.png`
      fs.writeFileSync(path.join(ICONS_DIR, pngName), basePng)
      recordFile(`icons/${pngName}`, basePng.length, `${size}px PNG`)

      const webpBuf = await sharp(basePng)
        .webp({ quality: 82, alphaQuality: 90 })
        .toBuffer()
      const webpName = `${icon.name}-${size}.webp`
      fs.writeFileSync(path.join(ICONS_DIR, webpName), webpBuf)
      recordFile(`icons/${webpName}`, webpBuf.length, `${size}px WebP`)
    }
  }
}

function writeManifest(placeholders) {
  const hasAvif = (key, w) => fs.existsSync(path.join(SCENES_DIR, `${key}-${w}.avif`))

  const imports = []
  const sceneEntries = []
  for (const { key } of SCENES) {
    const widthMap = []
    for (const w of SCENE_WIDTHS) {
      const webpVar = `${key}Webp${w}`
      imports.push(`import ${webpVar} from './scenes/${key}-${w}.webp'`)
      if (hasAvif(key, w)) {
        const avifVar = `${key}Avif${w}`
        imports.push(`import ${avifVar} from './scenes/${key}-${w}.avif'`)
        widthMap.push(`    ${w}: { webp: ${webpVar}, avif: ${avifVar} }`)
      } else {
        widthMap.push(`    ${w}: { webp: ${webpVar} }`)
      }
    }
    sceneEntries.push(
      `  ${key}: {\n    placeholder: ${JSON.stringify(placeholders[key])},\n    widths: {\n${widthMap.join(',\n')}\n    }\n  }`
    )
  }

  const iconEntries = []
  for (const { name } of ICON_CIRCLES) {
    const camel = name.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
    imports.push(`import ${camel}Webp256 from './icons/${name}-256.webp'`)
    imports.push(`import ${camel}Webp512 from './icons/${name}-512.webp'`)
    imports.push(`import ${camel}Png256 from './icons/${name}-256.png'`)
    const shortKey = name.replace(/^icon-/, '')
    iconEntries.push(
      `  ${shortKey}: { webp256: ${camel}Webp256, webp512: ${camel}Webp512, png256: ${camel}Png256 }`
    )
  }

  const manifestSrc = `// Auto-generated by scripts/build-art.mjs — do not edit manually.\n${imports.join('\n')}\n\nexport const ART_SCENES = {\n${sceneEntries.join(',\n')}\n}\n\nexport const ART_ICONS = {\n${iconEntries.join(',\n')}\n}\n`
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.js'), manifestSrc)
}

async function main() {
  const placeholders = await buildScenes()
  await buildIcons()
  writeManifest(placeholders)

  console.log('\nFile                                  | Size (KB) | Note')
  console.log('--------------------------------------+-----------+----------------')
  let maxFile = 0
  for (const r of rows) {
    if (r.bytes > maxFile) maxFile = r.bytes
    console.log(`${r.file.padEnd(37)} | ${r.kb.padStart(9)} | ${r.note}`)
  }
  console.log('--------------------------------------+-----------+----------------')
  console.log(`TOTAL SHIPPED ART: ${(totalBytes / 1024).toFixed(1)} KB (${(totalBytes / (1024 * 1024)).toFixed(3)} MB) | Max file: ${(maxFile / 1024).toFixed(1)} KB`)

  if (maxFile > 250 * 1024) {
    console.error('ERROR: A single art file exceeded 250 KB budget!')
    process.exit(1)
  }
  if (totalBytes > 1.2 * 1024 * 1024) {
    console.error('ERROR: Total art exceeded 1.2 MB budget!')
    process.exit(1)
  }
}

main().catch((err) => {
  console.error('[art:build] Failed:', err)
  process.exit(1)
})
