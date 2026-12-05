import zlib from 'node:zlib'
import { createClient } from '@supabase/supabase-js'
import { claimService, CLAIM_STATUSES } from '../src/services/claimService.js'
import { handoverService } from '../src/services/handoverService.js'
import { processAndUploadItemPhoto } from '../src/services/photoPipeline.js'

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local')
  process.exit(1)
}

const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD || 'DemoPass123!'

const MAIN_ACCOUNTS = [
  { email: 'demo.claimant@demo.local', fullName: 'Aarav Patel', role: 'member', studentId: 'STU-2026-001', optIn: false },
  { email: 'demo.custodian@demo.local', fullName: 'Meera Nair', role: 'custodian', studentId: 'STF-2026-002', optIn: false },
  { email: 'demo.admin@demo.local', fullName: 'Vikram Rao', role: 'admin', studentId: 'ADM-2026-003', optIn: false },
]

const FINDER_ACCOUNTS = [
  { email: 'demo.finder1@demo.local', fullName: 'Ananya Sharma', role: 'member', studentId: 'STU-2026-101', returns: 5 },
  { email: 'demo.finder2@demo.local', fullName: 'Rohan Verma', role: 'member', studentId: 'STU-2026-102', returns: 4 },
  { email: 'demo.finder3@demo.local', fullName: 'Priya Menon', role: 'member', studentId: 'STU-2026-103', returns: 3 },
  { email: 'demo.finder4@demo.local', fullName: 'Kabir Mehta', role: 'member', studentId: 'STU-2026-104', returns: 2 },
  { email: 'demo.finder5@demo.local', fullName: 'Sneha Iyer', role: 'member', studentId: 'STU-2026-105', returns: 1 },
  { email: 'demo.finder6@demo.local', fullName: 'Arjun Kulkarni', role: 'member', studentId: 'STU-2026-106', returns: 1 },
]

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const FONT_5X7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
}

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i]
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

/**
 * Generates a small (< 5 KB) valid 240x160 PNG with a colored frame, inner card,
 * and centered bitmap label text (no private details in the image).
 */
function buildLabeledPng(bgRgb, accentRgb, labelText) {
  const w = 240
  const h = 160
  const pixels = Buffer.alloc(w * h * 4)

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const idx = (y * w + x) * 4
      const inCard = x >= 22 && x < w - 22 && y >= 22 && y < h - 22
      const rgb = inCard ? [250, 248, 245] : bgRgb
      pixels[idx] = rgb[0]
      pixels[idx + 1] = rgb[1]
      pixels[idx + 2] = rgb[2]
      pixels[idx + 3] = 255
    }
  }

  const text = String(labelText || 'ITEM').toUpperCase().slice(0, 10)
  const scale = 3
  const charStep = 6 * scale
  const textWidth = text.length * charStep - scale
  const startX = Math.max(28, Math.floor((w - textWidth) / 2))
  const startY = Math.floor((h - 7 * scale) / 2)

  let cx = startX
  for (const ch of text) {
    const glyph = FONT_5X7[ch] || FONT_5X7[' ']
    for (let gy = 0; gy < 7; gy += 1) {
      for (let gx = 0; gx < 5; gx += 1) {
        if (glyph[gy][gx] === '1') {
          for (let dy = 0; dy < scale; dy += 1) {
            for (let dx = 0; dx < scale; dx += 1) {
              const px = cx + gx * scale + dx
              const py = startY + gy * scale + dy
              if (px >= 0 && px < w && py >= 0 && py < h) {
                const idx = (py * w + px) * 4
                pixels[idx] = accentRgb[0]
                pixels[idx + 1] = accentRgb[1]
                pixels[idx + 2] = accentRgb[2]
                pixels[idx + 3] = 255
              }
            }
          }
        }
      }
    }
    cx += charStep
  }

  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y += 1) {
    raw[y * (w * 4 + 1)] = 0
    pixels.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4)
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 6

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

async function uploadDemoPhoto(slug, bgRgb, accentRgb, label, itemType = 'lost') {
  const png = buildLabeledPng(bgRgb, accentRgb, label)
  return processAndUploadItemPhoto(png, { itemType, userId: `demo-${slug}` })
}

async function ensureDemoUser(account, existingUsers) {
  const match = existingUsers.find(
    (u) => String(u.email || '').toLowerCase() === account.email.toLowerCase()
  )

  let userId
  if (match) {
    const { data, error } = await supabaseAdmin.auth.admin.updateUserById(match.id, {
      password: DEMO_PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: account.fullName, student_id: account.studentId },
    })
    if (error) throw new Error(`Failed updating ${account.email}: ${error.message}`)
    userId = data.user.id
  } else {
    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email: account.email,
      password: DEMO_PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: account.fullName, student_id: account.studentId },
    })
    if (error || !data?.user) {
      throw new Error(`Failed creating ${account.email}: ${error?.message || 'unknown'}`)
    }
    userId = data.user.id
  }

  const { error: profErr } = await supabaseAdmin
    .from('profiles')
    .upsert(
      {
        id: userId,
        email: account.email,
        full_name: account.fullName,
        student_id: account.studentId,
        role: account.role,
        leaderboard_opt_in: Boolean(account.optIn ?? true),
      },
      { onConflict: 'id' }
    )
  if (profErr) throw new Error(`Failed upserting profile ${account.email}: ${profErr.message}`)
  return { ...account, id: userId }
}

async function ensureLostItem(spec) {
  const { data: existing, error: selErr } = await supabaseAdmin
    .from('items')
    .select('id, title, status')
    .eq('type', 'lost')
    .eq('created_by', spec.created_by)
    .eq('title', spec.title)
    .limit(1)
    .maybeSingle()
  if (selErr) throw new Error(`Failed querying lost item ${spec.title}: ${selErr.message}`)

  if (existing) {
    const { data, error } = await supabaseAdmin
      .from('items')
      .update({
        category: spec.category,
        description: spec.description,
        color: spec.color,
        location: spec.location,
        photo_url: spec.photo_url,
        status: 'reported',
      })
      .eq('id', existing.id)
      .select('id, title, status')
      .single()
    if (error) throw new Error(`Failed updating lost item ${spec.title}: ${error.message}`)
    return data
  }

  const { data, error } = await supabaseAdmin
    .from('items')
    .insert(spec)
    .select('id, title, status')
    .single()
  if (error) throw new Error(`Failed inserting lost item ${spec.title}: ${error.message}`)
  return data
}

async function ensureFoundItem(spec) {
  const { data: existing, error: selErr } = await supabaseAdmin
    .from('items')
    .select('id, title, status')
    .eq('tag_number', spec.tag_number)
    .limit(1)
    .maybeSingle()
  if (selErr) throw new Error(`Failed querying ${spec.tag_number}: ${selErr.message}`)

  if (existing) {
    const { data, error } = await supabaseAdmin
      .from('items')
      .update({
        category: spec.category,
        title: spec.title,
        description: spec.description,
        color: spec.color,
        location: spec.location,
        shelf_location: spec.shelf_location,
        custodian_id: spec.custodian_id,
        hidden_details: spec.hidden_details,
        photo_url: spec.photo_url,
        original_photo_path: spec.original_photo_path ?? null,
      })
      .eq('id', existing.id)
      .select('id, title, status')
      .single()
    if (error) throw new Error(`Failed updating ${spec.tag_number}: ${error.message}`)
    return data
  }

  const { data, error } = await supabaseAdmin
    .from('items')
    .insert(spec)
    .select('id, title, status')
    .single()
  if (error) throw new Error(`Failed inserting ${spec.tag_number}: ${error.message}`)
  return data
}

async function ensureReturnedViaRealFlow({ tagNumber, title, category, color, location, finderId, claimantId, adminId, custodianId, photoData, today }) {
  const { data: existing } = await supabaseAdmin
    .from('items')
    .select('id, title, status')
    .eq('tag_number', tagNumber)
    .limit(1)
    .maybeSingle()

  if (existing && existing.status === 'returned') {
    await supabaseAdmin
      .from('items')
      .update({
        photo_url: photoData.photoUrl,
        original_photo_path: photoData.originalPhotoPath,
      })
      .eq('id', existing.id)
    return existing
  }

  const secretCode = `RET-${tagNumber}`
  const foundRow = existing
    ? existing
    : await ensureFoundItem({
        type: 'found',
        category,
        title,
        description: `${title} turned in at the Campus Desk near ${location}.`,
        color,
        location,
        date_lost_or_found: today,
        created_by: finderId,
        custodian_id: custodianId,
        photo_url: photoData.photoUrl,
        original_photo_path: photoData.originalPhotoPath,
        status: 'in_stock',
        tag_number: tagNumber,
        shelf_location: 'Archive-R1',
        hidden_details: JSON.stringify([{ id: 'q_1', question: 'Confirm campus return tag code?', answer: secretCode }]),
      })

  const claimRes = await claimService.submitClaim({
    itemId: foundRow.id,
    claimantId,
    answers: { q_1: secretCode },
  })
  if (!claimRes.success || !claimRes.data?.id) {
    throw new Error(`Demo returned submitClaim failed (${tagNumber}): ${claimRes.error}`)
  }

  const approveRes = await claimService.reviewClaim({
    claimId: claimRes.data.id,
    reviewerId: adminId,
    decision: CLAIM_STATUSES.APPROVED,
    adminRemarks: 'Verified ownership at campus desk.',
    autoGenerateOtp: true,
    rejectCompetingClaims: false,
  })
  const otp = approveRes.data?.handover?.otp
  if (!approveRes.success || !otp) {
    throw new Error(`Demo returned approve failed (${tagNumber}): ${approveRes.error}`)
  }

  const verifyRes = await handoverService.verifyHandoverOtp({
    claimId: claimRes.data.id,
    otp,
    custodianId,
    idVerified: true,
    remarks: 'Seeded historical verified handover.',
  })
  if (!verifyRes.success) {
    throw new Error(`Demo returned verify failed (${tagNumber}): ${verifyRes.error}`)
  }

  const { data: finalItem } = await supabaseAdmin
    .from('items')
    .select('id, title, status')
    .eq('id', foundRow.id)
    .single()
  return finalItem
}

async function main() {
  const { data: userPage, error: listErr } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 })
  if (listErr) throw new Error(`Failed listing auth users: ${listErr.message}`)
  const existingUsers = userPage?.users || []

  const mainUsers = {}
  for (const acct of MAIN_ACCOUNTS) {
    mainUsers[acct.role] = await ensureDemoUser(acct, existingUsers)
  }

  const finders = []
  for (const f of FINDER_ACCOUNTS) {
    finders.push(await ensureDemoUser(f, existingUsers))
  }

  const [
    lostEarbudsImg,
    lostBottleImg,
    lostIdImg,
    lostChargerImg,
    foundEarbudsImg,
    foundBottleImg,
    foundIdImg,
    foundChargerImg,
    foundWalletImg,
    foundKeysImg,
    foundUmbrellaImg,
    foundNotebookImg,
    histImg,
  ] = await Promise.all([
    uploadDemoPhoto('lost-earbuds', [30, 41, 59], [19, 42, 46], 'EARBUDS', 'lost'),
    uploadDemoPhoto('lost-bottle', [29, 78, 216], [19, 42, 46], 'BOTTLE', 'lost'),
    uploadDemoPhoto('lost-id', [14, 116, 144], [19, 42, 46], 'ID CARD', 'lost'),
    uploadDemoPhoto('lost-charger', [82, 82, 91], [19, 42, 46], 'CHARGER', 'lost'),
    uploadDemoPhoto('found-earbuds', [19, 42, 46], [24, 24, 27], 'EARBUDS', 'found'),
    uploadDemoPhoto('found-bottle', [37, 99, 235], [29, 78, 216], 'BOTTLE', 'found'),
    uploadDemoPhoto('found-id', [15, 118, 110], [19, 42, 46], 'ID CARD', 'found'),
    uploadDemoPhoto('found-charger', [113, 113, 122], [63, 63, 70], 'CHARGER', 'found'),
    uploadDemoPhoto('found-wallet', [146, 64, 14], [120, 53, 15], 'WALLET', 'found'),
    uploadDemoPhoto('found-keys', [185, 28, 28], [153, 27, 27], 'KEYS', 'found'),
    uploadDemoPhoto('found-umbrella', [51, 65, 85], [30, 41, 59], 'UMBRELLA', 'found'),
    uploadDemoPhoto('found-notebook', [217, 119, 6], [180, 83, 9], 'NOTEBOOK', 'found'),
    uploadDemoPhoto('returned-sample', [21, 128, 61], [22, 101, 52], 'RETURNED', 'found'),
  ])

  const today = new Date().toISOString().slice(0, 10)
  const custodianId = mainUsers.custodian.id
  const adminId = mainUsers.admin.id
  const claimantId = mainUsers.member.id

  // 4 LOST items
  const lostSpecs = [
    {
      type: 'lost',
      category: 'Electronics',
      title: 'Black wireless earbuds',
      description: 'Black wireless earbuds in matte charging case lost on Library 2nd floor.',
      color: 'black',
      location: 'Library',
      date_lost_or_found: today,
      created_by: claimantId,
      photo_url: lostEarbudsImg.photoUrl,
      status: 'reported',
    },
    {
      type: 'lost',
      category: 'Other',
      title: 'Blue Hydro Flask water bottle',
      description: '32oz insulated blue water bottle left near Cafeteria seating.',
      color: 'blue',
      location: 'Cafeteria',
      date_lost_or_found: today,
      created_by: claimantId,
      photo_url: lostBottleImg.photoUrl,
      status: 'reported',
    },
    {
      type: 'lost',
      category: 'Documents',
      title: 'Student ID card',
      description: 'Campus student ID card misplaced near Gym entrance.',
      color: 'white',
      location: 'Gym',
      date_lost_or_found: today,
      created_by: finders[4].id,
      photo_url: lostIdImg.photoUrl,
      status: 'reported',
    },
    {
      type: 'lost',
      category: 'Electronics',
      title: 'Grey laptop charger',
      description: '65W USB-C grey power adapter left inside Auditorium.',
      color: 'grey',
      location: 'Auditorium',
      date_lost_or_found: today,
      created_by: finders[5].id,
      photo_url: lostChargerImg.photoUrl,
      status: 'reported',
    },
  ]
  const lostItems = []
  for (const s of lostSpecs) lostItems.push(await ensureLostItem(s))

  // 8 FOUND items in custodian inventory (Black earbuds left UNCLAIMED)
  const foundSpecs = [
    {
      type: 'found',
      category: 'Electronics',
      title: 'Black earbuds with charging case',
      description: 'Matte black wireless earbuds in charging case found near Library study desks.',
      color: 'black',
      location: 'Library',
      date_lost_or_found: today,
      created_by: custodianId,
      custodian_id: custodianId,
      photo_url: foundEarbudsImg.photoUrl,
      original_photo_path: foundEarbudsImg.originalPhotoPath,
      status: 'in_stock',
      tag_number: 'DEMO-FOUND-001',
      shelf_location: 'Shelf-A1',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What sticker or mark is inside the charging case lid?', answer: 'Silver star sticker' },
        { id: 'q_2', question: 'Which ear tip is mismatched or missing?', answer: 'Left medium silicone tip' },
      ]),
    },
    {
      type: 'found',
      category: 'Other',
      title: 'Blue water bottle',
      description: 'Insulated blue bottle found on Cafeteria table.',
      color: 'blue',
      location: 'Cafeteria',
      date_lost_or_found: today,
      created_by: custodianId,
      custodian_id: custodianId,
      photo_url: foundBottleImg.photoUrl,
      original_photo_path: foundBottleImg.originalPhotoPath,
      status: 'in_stock',
      tag_number: 'DEMO-FOUND-002',
      shelf_location: 'Shelf-B4',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What brand name is stamped on the base?', answer: 'HydroFlask' },
      ]),
    },
    {
      type: 'found',
      category: 'Documents',
      title: 'Student ID card (found)',
      description: 'University student ID card found near Gym reception.',
      color: 'white',
      location: 'Gym',
      date_lost_or_found: today,
      created_by: custodianId,
      custodian_id: custodianId,
      photo_url: foundIdImg.photoUrl,
      original_photo_path: foundIdImg.originalPhotoPath,
      status: 'in_stock',
      tag_number: 'DEMO-FOUND-003',
      shelf_location: 'Safe-C2',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What are the last 4 digits on the student ID card?', answer: '4829' },
      ]),
    },
    {
      type: 'found',
      category: 'Electronics',
      title: 'Grey laptop charger',
      description: 'USB-C 65W laptop power adapter found plugged in Auditorium row C.',
      color: 'grey',
      location: 'Auditorium',
      date_lost_or_found: today,
      created_by: custodianId,
      custodian_id: custodianId,
      photo_url: foundChargerImg.photoUrl,
      original_photo_path: foundChargerImg.originalPhotoPath,
      status: 'in_stock',
      tag_number: 'DEMO-FOUND-004',
      shelf_location: 'Shelf-C1',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What initials are written on the cable velcro strap?', answer: 'RK' },
      ]),
    },
    {
      type: 'found',
      category: 'Other',
      title: 'Brown leather wallet',
      description: 'Bifold brown leather wallet turned in outside Main Gate.',
      color: 'brown',
      location: 'Main Gate',
      date_lost_or_found: today,
      created_by: custodianId,
      custodian_id: custodianId,
      photo_url: foundWalletImg.photoUrl,
      original_photo_path: foundWalletImg.originalPhotoPath,
      status: 'in_stock',
      tag_number: 'DEMO-FOUND-005',
      shelf_location: 'Safe-D1',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What card is tucked inside the transparent slot?', answer: 'Metro transit card' },
      ]),
    },
    {
      type: 'found',
      category: 'Keys',
      title: 'Set of keys with red tag',
      description: 'Keyring with two silver keys and a plastic tag found in Parking Lot B.',
      color: 'red',
      location: 'Parking Lot B',
      date_lost_or_found: today,
      created_by: custodianId,
      custodian_id: custodianId,
      photo_url: foundKeysImg.photoUrl,
      original_photo_path: foundKeysImg.originalPhotoPath,
      status: 'in_stock',
      tag_number: 'DEMO-FOUND-006',
      shelf_location: 'Hook-K2',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What room number is handwritten on the red key tag?', answer: 'B-204' },
      ]),
    },
    {
      type: 'found',
      category: 'Other',
      title: 'Black umbrella',
      description: 'Compact folding black umbrella left outside Science Block.',
      color: 'black',
      location: 'Science Block',
      date_lost_or_found: today,
      created_by: custodianId,
      custodian_id: custodianId,
      photo_url: foundUmbrellaImg.photoUrl,
      original_photo_path: foundUmbrellaImg.originalPhotoPath,
      status: 'in_stock',
      tag_number: 'DEMO-FOUND-007',
      shelf_location: 'Rack-U1',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What word or logo is printed on the handle strap?', answer: 'Wildcraft' },
      ]),
    },
    {
      type: 'found',
      category: 'Other',
      title: 'Spiral notebook',
      description: 'Hardcover ruled spiral notebook left in Lecture Hall 3.',
      color: 'amber',
      location: 'Lecture Hall 3',
      date_lost_or_found: today,
      created_by: custodianId,
      custodian_id: custodianId,
      photo_url: foundNotebookImg.photoUrl,
      original_photo_path: foundNotebookImg.originalPhotoPath,
      status: 'in_stock',
      tag_number: 'DEMO-FOUND-008',
      shelf_location: 'Shelf-D3',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What course code is written on the first page?', answer: 'CS-302' },
      ]),
    },
  ]
  const foundItems = []
  for (const s of foundSpecs) foundItems.push(await ensureFoundItem(s))

  // 1 PENDING claim on DEMO-FOUND-005 ("Brown leather wallet") for admin review
  const walletItem = foundItems[4]
  const { data: existingPending } = await supabaseAdmin
    .from('claims')
    .select('id, claim_status')
    .eq('item_id', walletItem.id)
    .eq('claimant_id', claimantId)
    .in('claim_status', ['pending', 'approved', 'admin_review'])
    .limit(1)
    .maybeSingle()

  if (!existingPending) {
    const pendingRes = await claimService.submitClaim({
      itemId: walletItem.id,
      claimantId,
      answers: { q_1: 'Metro transit card' },
    })
    if (!pendingRes.success) {
      throw new Error(`Failed creating pending claim on wallet: ${pendingRes.error}`)
    }
  }

  // Historical RETURNED items created via the real flow so dashboard, inventory &
  // 6 leaderboard finders (1 to 5 returns each) have authentic audit_logs, handovers & points_events.
  const returnedTemplates = [
    { title: 'Silver wristwatch', category: 'Accessories', color: 'silver', location: 'Library' },
    { title: 'Graphing calculator', category: 'Electronics', color: 'black', location: 'Math Block' },
    { title: 'Denim jacket', category: 'Clothing', color: 'blue', location: 'Cafeteria' },
    { title: 'Prescription glasses', category: 'Accessories', color: 'brown', location: 'Auditorium' },
    { title: 'Mechanical keyboard', category: 'Electronics', color: 'white', location: 'Lab 2' },
  ]

  let retIndex = 1
  const returnedItems = []
  for (let fIdx = 0; fIdx < finders.length; fIdx += 1) {
    const finder = finders[fIdx]
    const otherClaimant = finders[(fIdx + 1) % finders.length].id
    for (let k = 0; k < finder.returns; k += 1) {
      const tpl = returnedTemplates[(retIndex - 1) % returnedTemplates.length]
      const tagNumber = `DEMO-RET-${String(retIndex).padStart(3, '0')}`
      const itemTitle = retIndex <= 5 ? tpl.title : `${tpl.title} #${retIndex}`
      const rItem = await ensureReturnedViaRealFlow({
        tagNumber,
        title: itemTitle,
        category: tpl.category,
        color: tpl.color,
        location: tpl.location,
        finderId: finder.id,
        claimantId: otherClaimant,
        adminId,
        custodianId,
        photoData: histImg,
        today,
      })
      returnedItems.push(rItem)
      retIndex += 1
    }
  }

  // Two on-behalf demo items: one unlinked proxy ("Rahul Verma", ID 12622756) and one for an existing demo member (STU-2026-101)
  const ensureOnBehalfDemoItem = async ({ tagNumber, studentId, fullName, title, category, color, brand, location, description, hiddenDetails, shelfLocation }) => {
    const { data: existing } = await supabaseAdmin
      .from('items')
      .select('id, title, status, tag_number')
      .eq('tag_number', tagNumber)
      .maybeSingle()
    if (existing) return existing

    const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc('create_item_on_behalf', {
      p_staff_id: custodianId,
      p_student_id: studentId,
      p_full_name: fullName,
      p_type: 'found',
      p_category: category,
      p_title: title,
      p_description: description,
      p_color: color,
      p_brand: brand,
      p_date_lost_or_found: today,
      p_location: location,
      p_hidden_details: hiddenDetails,
      p_photo_url: null,
    })
    if (rpcErr || !rpcRes?.item?.id) {
      throw new Error(`Failed seeding on-behalf item ${tagNumber}: ${rpcErr?.message || 'unknown error'}`)
    }
    const { data: updated, error: updErr } = await supabaseAdmin
      .from('items')
      .update({ tag_number: tagNumber, shelf_location: shelfLocation, status: 'in_stock' })
      .eq('id', rpcRes.item.id)
      .select('id, title, status, tag_number')
      .single()
    if (updErr) throw new Error(`Failed tagging on-behalf item ${tagNumber}: ${updErr.message}`)
    return updated
  }

  const proxyNoAccount = await ensureOnBehalfDemoItem({
    tagNumber: 'DEMO-PROXY-001',
    studentId: '12622756',
    fullName: 'Rahul Verma',
    title: 'TI-84 Plus scientific calculator',
    category: 'Electronics',
    color: 'Black',
    brand: 'Texas Instruments',
    location: 'Academic Block B',
    description: 'Black graphing calculator turned in at the Academic Block desk.',
    hiddenDetails: 'Initials RV written under the slide cover',
    shelfLocation: 'Shelf A-9',
  })

  const proxyExistingMember = await ensureOnBehalfDemoItem({
    tagNumber: 'DEMO-PROXY-002',
    studentId: 'STU-2026-101',
    fullName: 'Ananya Sharma',
    title: 'Red insulated lunchbox',
    category: 'Other',
    color: 'Red',
    brand: 'Milton',
    location: 'Student Center',
    description: 'Red fabric zip lunchbox handed in at the Student Center.',
    hiddenDetails: 'Blue steel spoon inside front mesh pocket',
    shelfLocation: 'Shelf B-7',
  })

  const { data: leaderboard } = await supabaseAdmin.rpc('get_finder_leaderboard', { p_period: 'all' })

  console.log('=== Demo Seed Complete ===')
  console.log(`LOST items (${lostItems.length}): ${lostItems.map((i) => `${i.title} [${i.status}]`).join(', ')}`)
  console.log(`FOUND items (${foundItems.length}): ${foundItems.map((i) => `${i.title} [${i.status}]`).join(', ')}`)
  console.log(`ON-BEHALF items (2): ${proxyNoAccount.title} [${proxyNoAccount.tag_number}], ${proxyExistingMember.title} [${proxyExistingMember.tag_number}]`)
  console.log(`RETURNED items (${returnedItems.length}, top 5: ${returnedItems.slice(0, 5).map((i) => i.title).join(', ')})`)
  console.log('Leaderboard:', JSON.stringify(leaderboard))
  console.log('\nDemo Logins (shared password: ' + DEMO_PASSWORD + '):')
  console.log(`  member   : ${mainUsers.member.email} (${mainUsers.member.fullName})`)
  console.log(`  custodian: ${mainUsers.custodian.email} (${mainUsers.custodian.fullName})`)
  console.log(`  admin    : ${mainUsers.admin.email} (${mainUsers.admin.fullName})`)
  console.log('Main Demo Answers (Black earbuds with charging case): Silver star sticker | Left medium silicone tip')
}

main().catch((err) => {
  console.error('Seed failed:', err.message)
  process.exit(1)
})
