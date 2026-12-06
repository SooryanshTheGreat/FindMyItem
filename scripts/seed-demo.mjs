import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { claimService, CLAIM_STATUSES } from '../src/services/claimService.js'
import { handoverService } from '../src/services/handoverService.js'

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const DEMO_PASSWORD = process.env.DEMO_PASSWORD

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local')
  process.exit(1)
}

if (!DEMO_PASSWORD || DEMO_PASSWORD.length < 12) {
  console.error('Error: DEMO_PASSWORD must be set in .env.local and be at least 12 characters.')
  process.exit(1)
}

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const STAFF_ACCOUNTS = [
  { email: 'demo.admin@demo.local', fullName: 'Meera Kulkarni', role: 'admin', studentId: 'ADM-2026-001', phone: '+919000000001', optIn: false },
  { email: 'demo.custodian@demo.local', fullName: 'Arjun Malhotra', role: 'custodian', studentId: 'STF-2026-001', phone: '+919000000002', optIn: false },
  { email: 'demo.custodian2@demo.local', fullName: 'Farhan Sheikh', role: 'custodian', studentId: 'STF-2026-002', phone: '+919000000003', optIn: false },
]

const STUDENT_ACCOUNTS = [
  { email: 'student1@demo.local', fullName: 'Priya Nair', studentId: 'STU-2026-001', dept: 'CSE', year: 2 },
  { email: 'student2@demo.local', fullName: 'Rohan Gupta', studentId: 'STU-2026-002', dept: 'ECE', year: 3 },
  { email: 'student3@demo.local', fullName: 'Ananya Iyer', studentId: 'STU-2026-003', dept: 'ME', year: 1 },
  { email: 'student4@demo.local', fullName: 'Kabir Singh', studentId: 'STU-2026-004', dept: 'CE', year: 4 },
  { email: 'student5@demo.local', fullName: 'Sneha Reddy', studentId: 'STU-2026-005', dept: 'IT', year: 2 },
  { email: 'student6@demo.local', fullName: 'Vikram Patel', studentId: 'STU-2026-006', dept: 'EEE', year: 3 },
  { email: 'student7@demo.local', fullName: 'Ishita Bansal', studentId: 'STU-2026-007', dept: 'CSE', year: 1 },
  { email: 'student8@demo.local', fullName: 'Aditya Rao', studentId: 'STU-2026-008', dept: 'BT', year: 4 },
  { email: 'student9@demo.local', fullName: 'Neha Joshi', studentId: 'STU-2026-009', dept: 'CH', year: 2 },
  { email: 'student10@demo.local', fullName: 'Karan Mehta', studentId: 'STU-2026-010', dept: 'AE', year: 3 },
  { email: 'student11@demo.local', fullName: 'Divya Menon', studentId: 'STU-2026-011', dept: 'CSE', year: 4 },
  { email: 'student12@demo.local', fullName: 'Sahil Verma', studentId: 'STU-2026-012', dept: 'ECE', year: 1 },
  { email: 'student13@demo.local', fullName: 'Tanvi Deshmukh', studentId: 'STU-2026-013', dept: 'DS', year: 2 },
  { email: 'student14@demo.local', fullName: 'Harsh Vardhan', studentId: 'STU-2026-014', dept: 'ME', year: 3 },
].map((s, idx) => ({ ...s, role: 'member', optIn: true, phone: `+9190000000${String(idx + 11).padStart(2, '0')}` }))

const COLOR_HEX = {
  black: '#232830',
  navy: '#1e3552',
  blue: '#2b5b84',
  red: '#8c3333',
  brown: '#6b472e',
  silver: '#6e7681',
  grey: '#586069',
  white: '#8d96a0',
  tan: '#9c7853',
  green: '#2e6347',
  yellow: '#9c7a24',
  purple: '#5a3d7a',
}

function resolveIconFile(category, title = '') {
  const lowerTitle = String(title).toLowerCase()
  const lowerCat = String(category).toLowerCase()
  if (lowerTitle.includes('airdopes') || lowerTitle.includes('earbud') || lowerTitle.includes('headphone')) {
    return 'icon-headphones-256.png'
  }
  if (lowerTitle.includes('phone') || lowerTitle.includes('smartphone')) {
    return 'icon-phone-256.png'
  }
  if (lowerCat === 'bags' || lowerTitle.includes('backpack')) return 'icon-backpack-256.png'
  if (lowerCat === 'bottles' || lowerTitle.includes('bottle')) return 'icon-bottle-256.png'
  if (lowerCat === 'keys' || lowerTitle.includes('key')) return 'icon-keys-256.png'
  if (lowerCat === 'books' || lowerTitle.includes('diary') || lowerTitle.includes('notebook')) {
    return 'icon-diary-256.png'
  }
  return null
}

async function generateAndUploadPhoto(itemType, category, color, title) {
  const bgHex = COLOR_HEX[String(color || '').toLowerCase()] || '#475569'
  const bgSvg = Buffer.from(
    `<svg width="800" height="600" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="vig" cx="50%" cy="50%" r="70%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.10"/>
          <stop offset="100%" stop-color="#000000" stop-opacity="0.38"/>
        </radialGradient>
      </defs>
      <rect width="800" height="600" fill="${bgHex}"/>
      <rect width="800" height="600" fill="url(#vig)"/>
    </svg>`
  )

  const iconFilename = resolveIconFile(category, title)
  let overlayBuffer
  if (iconFilename) {
    const iconPath = path.resolve(process.cwd(), 'src/assets/art/icons', iconFilename)
    if (fs.existsSync(iconPath)) {
      overlayBuffer = await sharp(iconPath).resize(280, 280, { fit: 'contain' }).png().toBuffer()
    }
  }
  if (!overlayBuffer) {
    overlayBuffer = Buffer.from(
      `<svg width="240" height="240" xmlns="http://www.w3.org/2000/svg">
        <circle cx="120" cy="120" r="108" fill="#faf6ee" fill-opacity="0.92"/>
        <rect x="68" y="84" width="104" height="72" rx="14" fill="none" stroke="#132a2e" stroke-width="10"/>
        <circle cx="120" cy="120" r="18" fill="#b85318"/>
      </svg>`
    )
  }

  const jpegBuffer = await sharp(bgSvg)
    .composite([{ input: overlayBuffer, gravity: 'center' }])
    .jpeg({ quality: 84, mozjpeg: true })
    .toBuffer()

  if (jpegBuffer.length >= 150 * 1024) {
    throw new Error(`Generated photo exceeded 150 KB (${jpegBuffer.length} bytes)`)
  }

  const storagePath = `${itemType}/${crypto.randomUUID()}.jpg`
  const { error: upErr } = await supabaseAdmin.storage
    .from('item-images')
    .upload(storagePath, jpegBuffer, { contentType: 'image/jpeg', upsert: false })
  if (upErr) throw new Error(`Storage upload failed (${storagePath}): ${upErr.message}`)

  const { data } = supabaseAdmin.storage.from('item-images').getPublicUrl(storagePath)
  return data.publicUrl
}

function daysAgoDate(days) {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10)
}

function daysAgoIso(days) {
  return new Date(Date.now() - days * 86400000).toISOString()
}

async function listAllUsersMap() {
  const byEmail = new Map()
  let page = 1
  while (true) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw new Error(`Failed listing auth users: ${error.message}`)
    const users = data?.users || []
    for (const u of users) {
      if (u.email) byEmail.set(u.email.toLowerCase(), u)
    }
    if (users.length < 200) break
    page += 1
  }
  return byEmail
}

async function ensureUser(account, existingUsersMap) {
  const existing = existingUsersMap.get(account.email.toLowerCase())
  let userId

  if (existing) {
    userId = existing.id
    const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(userId, {
      password: DEMO_PASSWORD,
      email_confirm: true,
      user_metadata: {
        full_name: account.fullName,
        student_id: account.studentId,
        ...(account.dept ? { department: account.dept, year: account.year } : {}),
      },
    })
    if (updErr) throw new Error(`Failed updating ${account.email}: ${updErr.message}`)
  } else {
    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email: account.email,
      password: DEMO_PASSWORD,
      email_confirm: true,
      user_metadata: {
        full_name: account.fullName,
        student_id: account.studentId,
        ...(account.dept ? { department: account.dept, year: account.year } : {}),
      },
    })
    if (error || !data?.user) {
      throw new Error(`Failed creating ${account.email}: ${error?.message || 'unknown'}`)
    }
    userId = data.user.id
  }

  const { error: profErr } = await supabaseAdmin.from('profiles').upsert(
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
  if (account.phone) {
    const { error: contactErr } = await supabaseAdmin
      .from('profile_contacts')
      .upsert({ user_id: userId, phone: account.phone }, { onConflict: 'user_id' })
    if (contactErr) throw new Error(`Failed upserting contact ${account.email}: ${contactErr.message}`)
  }
  return { ...account, id: userId }
}

async function ensureLostItem(spec) {
  const { data: existing, error: selErr } = await supabaseAdmin
    .from('items')
    .select('id, title, status, photo_url')
    .eq('type', 'lost')
    .eq('created_by', spec.created_by)
    .eq('title', spec.title)
    .limit(1)
    .maybeSingle()
  if (selErr) throw new Error(`Failed querying lost item ${spec.title}: ${selErr.message}`)

  if (existing) {
    return existing
  }

  const photoUrl = await generateAndUploadPhoto('lost', spec.category, spec.color, spec.title)
  const { data, error } = await supabaseAdmin
    .from('items')
    .insert({ ...spec, photo_url: photoUrl })
    .select('id, title, status, photo_url')
    .single()
  if (error) throw new Error(`Failed inserting lost item ${spec.title}: ${error.message}`)
  return data
}

async function ensureFoundItem(spec) {
  const { data: existing, error: selErr } = await supabaseAdmin
    .from('items')
    .select('id, title, status, photo_url')
    .eq('tag_number', spec.tag_number)
    .limit(1)
    .maybeSingle()
  if (selErr) throw new Error(`Failed querying ${spec.tag_number}: ${selErr.message}`)

  if (existing) {
    return existing
  }

  const photoUrl = await generateAndUploadPhoto('found', spec.category, spec.color, spec.title)
  const { data, error } = await supabaseAdmin
    .from('items')
    .insert({ ...spec, photo_url: photoUrl })
    .select('id, title, status, photo_url')
    .single()
  if (error) throw new Error(`Failed inserting ${spec.tag_number}: ${error.message}`)
  return data
}

async function ensureReturnedViaRealFlow({
  tagNumber,
  title,
  category,
  color,
  brand,
  location,
  finderId,
  claimantId,
  adminId,
  custodianId,
  daysAgo,
}) {
  const { data: existing } = await supabaseAdmin
    .from('items')
    .select('id, title, status')
    .eq('tag_number', tagNumber)
    .limit(1)
    .maybeSingle()

  if (existing && existing.status === 'returned') {
    return existing
  }

  const secretCode = `RET-${tagNumber}`
  const foundRow =
    existing ||
    (await ensureFoundItem({
      type: 'found',
      category,
      title,
      description: `${title} handed in at the desk near ${location}.`,
      color,
      brand,
      location,
      date_lost_or_found: daysAgoDate(daysAgo),
      created_at: daysAgoIso(daysAgo),
      created_by: finderId,
      custodian_id: custodianId,
      status: 'in_stock',
      tag_number: tagNumber,
      shelf_location: 'Archive-R1',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'Confirm desk return verification code?', answer: secretCode },
        { id: 'q_2', question: 'Where was it turned in?', answer: location },
      ]),
    }))

  const claimRes = await claimService.submitClaim({
    itemId: foundRow.id,
    claimantId,
    answers: { q_1: secretCode, q_2: location },
  })
  if (!claimRes.success || !claimRes.data?.id) {
    throw new Error(`Demo returned submitClaim failed (${tagNumber}): ${claimRes.error}`)
  }

  const approveRes = await claimService.reviewClaim({
    claimId: claimRes.data.id,
    reviewerId: adminId,
    decision: 'approved',
    adminRemarks: 'Verified and returned at campus desk',
    autoGenerateOtp: true,
  })
  const otp = approveRes.data?.handover?.otp
  if (!approveRes.success || !otp) {
    throw new Error(`Demo returned reviewClaim failed (${tagNumber}): ${approveRes.error}`)
  }

  const handoverRes = await handoverService.verifyHandoverOtp({
    claimId: claimRes.data.id,
    otp,
    custodianId,
    idVerified: true,
    remarks: 'Demo return handover',
  })
  if (!handoverRes.success) {
    throw new Error(`Demo returned handover failed (${tagNumber}): ${handoverRes.error}`)
  }

  return { id: foundRow.id, title, status: 'returned' }
}

async function main() {
  const existingUsersMap = await listAllUsersMap()
  const staff = {}
  for (const acc of STAFF_ACCOUNTS) {
    const u = await ensureUser(acc, existingUsersMap)
    staff[acc.email] = u
  }
  const students = []
  for (const acc of STUDENT_ACCOUNTS) {
    students.push(await ensureUser(acc, existingUsersMap))
  }

  const adminId = staff['demo.admin@demo.local'].id
  const custodian1Id = staff['demo.custodian@demo.local'].id
  const custodian2Id = staff['demo.custodian2@demo.local'].id

  // 11 direct FOUND items in custody + 1 PROXY item = 12 FOUND items total
  const foundSpecs = [
    {
      tag_number: 'DEMO-FOUND-001',
      type: 'found',
      category: 'Electronics',
      title: 'Black boAt Airdopes case',
      description: 'Matte black boAt Airdopes charging case picked up near the study carrels on the 2nd floor.',
      color: 'Black',
      brand: 'boAt',
      location: 'Central Library 2nd floor',
      shelf_location: 'Shelf A-1',
      date_lost_or_found: daysAgoDate(2),
      created_at: daysAgoIso(2),
      created_by: students[1].id,
      custodian_id: custodian1Id,
      status: 'in_custody',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What sticker is on the back of the case?', answer: 'Blue lightning sticker' },
        { id: 'q_2', question: 'Which earbud tip is missing or different?', answer: 'Right bud has small grey tip' },
      ]),
    },
    {
      tag_number: 'DEMO-FOUND-002',
      type: 'found',
      category: 'Keys',
      title: 'Keys with a red tag',
      description: 'Bunch of two brass keys and a locker key attached to a red fabric keyring near the gate.',
      color: 'Red',
      brand: 'Godrej',
      location: 'Bus stop gate 2',
      shelf_location: 'Shelf A-2',
      date_lost_or_found: daysAgoDate(3),
      created_at: daysAgoIso(3),
      created_by: students[2].id,
      custodian_id: custodian1Id,
      status: 'in_custody',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What hostel room number is stamped on the red tag?', answer: 'B-214' },
        { id: 'q_2', question: 'How many keys are on the ring?', answer: 'Three keys' },
      ]),
    },
    {
      tag_number: 'DEMO-FOUND-003',
      type: 'found',
      category: 'Bottles',
      title: 'Navy Milton water bottle with a dent',
      description: 'Insulated 750ml navy steel bottle left beside the weight rack at the Sports Complex gym.',
      color: 'Navy',
      brand: 'Milton',
      location: 'Sports Complex gym',
      shelf_location: 'Shelf A-3',
      date_lost_or_found: daysAgoDate(4),
      created_at: daysAgoIso(4),
      created_by: students[3].id,
      custodian_id: custodian1Id,
      status: 'in_custody',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'Where is the dent located?', answer: 'Bottom right rim' },
        { id: 'q_2', question: 'What initial is scratched under the base?', answer: 'D.M.' },
      ]),
    },
    {
      tag_number: 'DEMO-FOUND-004',
      type: 'found',
      category: 'Electronics',
      title: 'Casio fx-991EX calculator',
      description: 'Black scientific calculator left on the front bench after the morning engineering quiz.',
      color: 'Black',
      brand: 'Casio',
      location: 'Lecture Hall 4',
      shelf_location: 'Shelf B-1',
      date_lost_or_found: daysAgoDate(5),
      created_at: daysAgoIso(5),
      created_by: students[4].id,
      custodian_id: custodian1Id,
      status: 'in_custody',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What is written inside the slide cover?', answer: 'Formula for Laplace transform' },
        { id: 'q_2', question: 'What colour tape is on the battery door?', answer: 'Yellow tape' },
      ]),
    },
    {
      tag_number: 'DEMO-FOUND-005',
      type: 'found',
      category: 'Wallets',
      title: 'Brown leather wallet',
      description: 'Folded brown leather bifold wallet handed in at the Block C canteen counter after lunch.',
      color: 'Brown',
      brand: 'Woodland',
      location: 'Block C canteen',
      shelf_location: 'Shelf B-2',
      date_lost_or_found: daysAgoDate(6),
      created_at: daysAgoIso(6),
      created_by: students[5].id,
      custodian_id: custodian2Id,
      status: 'in_custody',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'Which transit card is inside the front sleeve?', answer: 'Metro smart card' },
        { id: 'q_2', question: 'What photo or slip is in the coin pocket?', answer: 'Passport photo and library receipt' },
      ]),
    },
    {
      tag_number: 'DEMO-FOUND-006',
      type: 'found',
      category: 'Bags',
      title: 'Blue Wildcraft backpack',
      description: 'Medium royal-blue backpack with two zipped compartments left near the Hostel B reading room.',
      color: 'Blue',
      brand: 'Wildcraft',
      location: 'Hostel B reading room',
      shelf_location: 'Shelf B-3',
      date_lost_or_found: daysAgoDate(8),
      created_at: daysAgoIso(8),
      created_by: students[6].id,
      custodian_id: custodian2Id,
      status: 'in_custody',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What notebook is inside the main pocket?', answer: 'Spiral Data Structures notebook' },
        { id: 'q_2', question: 'What keychain hangs from the front zip?', answer: 'Mini compass keyring' },
      ]),
    },
    {
      tag_number: 'DEMO-FOUND-007',
      type: 'found',
      category: 'Accessories',
      title: 'Silver Titan wristwatch',
      description: 'Analogue silver strap wristwatch turned in at the Admin building reception desk.',
      color: 'Silver',
      brand: 'Titan',
      location: 'Admin building',
      shelf_location: 'Shelf C-1',
      date_lost_or_found: daysAgoDate(9),
      created_at: daysAgoIso(9),
      created_by: students[7].id,
      custodian_id: custodian1Id,
      status: 'in_custody',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What date is engraved on the case back?', answer: '14 Aug 2024' },
        { id: 'q_2', question: 'What colour is the second hand?', answer: 'Crimson red' },
      ]),
    },
    {
      tag_number: 'DEMO-FOUND-008',
      type: 'found',
      category: 'Electronics',
      title: 'Grey Dell laptop charger 65W',
      description: 'USB-C 65W Dell power adapter found plugged under row 3 in Lecture Hall 4.',
      color: 'Grey',
      brand: 'Dell',
      location: 'Lecture Hall 4',
      shelf_location: 'Shelf C-2',
      date_lost_or_found: daysAgoDate(10),
      created_at: daysAgoIso(10),
      created_by: students[8].id,
      custodian_id: custodian2Id,
      status: 'in_custody',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What band wraps the DC cable?', answer: 'Orange velcro strap' },
        { id: 'q_2', question: 'What initials are on the brick label?', answer: 'S.V. in black marker' },
      ]),
    },
    {
      tag_number: 'DEMO-FOUND-009',
      type: 'found',
      category: 'ID Cards',
      title: 'Student ID card',
      description: 'Laminated campus student ID card with lanyard found by the Central Library printer.',
      color: 'White',
      brand: 'Campus ID',
      location: 'Central Library 2nd floor',
      shelf_location: 'Shelf C-3',
      date_lost_or_found: daysAgoDate(12),
      created_at: daysAgoIso(12),
      created_by: students[9].id,
      custodian_id: custodian1Id,
      status: 'in_custody',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What department is printed on the card?', answer: 'Data Science' },
        { id: 'q_2', question: 'What colour is the lanyard clip?', answer: 'Teal metal clip' },
      ]),
    },
    {
      tag_number: 'DEMO-FOUND-010',
      type: 'found',
      category: 'Books',
      title: 'Tan leatherette lab diary',
      description: 'Hardbound A5 lab diary with elastic strap found on the table at Hostel B reading room.',
      color: 'Tan',
      brand: 'Classmate',
      location: 'Hostel B reading room',
      shelf_location: 'Shelf D-1',
      date_lost_or_found: daysAgoDate(14),
      created_at: daysAgoIso(14),
      created_by: students[10].id,
      custodian_id: custodian2Id,
      status: 'in_custody',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What subject is written on the first page?', answer: 'Operating Systems notes' },
        { id: 'q_2', question: 'What colour bookmark ribbon is attached?', answer: 'Burgundy ribbon' },
      ]),
    },
    {
      tag_number: 'DEMO-FOUND-011',
      type: 'found',
      category: 'Electronics',
      title: 'Blue protective phone case',
      description: 'Matte blue shockproof phone cover left on a corner table at Block C canteen.',
      color: 'Blue',
      brand: 'Spigen',
      location: 'Block C canteen',
      shelf_location: 'Shelf D-2',
      date_lost_or_found: daysAgoDate(16),
      created_at: daysAgoIso(16),
      created_by: students[11].id,
      custodian_id: custodian1Id,
      status: 'in_custody',
      hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What is tucked inside the inner card slot?', answer: 'Canteen coupon' },
        { id: 'q_2', question: 'Which phone model does it fit?', answer: 'Pixel 8' },
      ]),
    },
  ]

  const foundItems = []
  for (const spec of foundSpecs) {
    foundItems.push(await ensureFoundItem(spec))
  }

  // 12th FOUND item: PROXY DEMO for Rahul Verma (12622756, no account), logged by Arjun Malhotra, unclaimed
  const { data: existingProxy } = await supabaseAdmin
    .from('items')
    .select('id, title, status')
    .eq('tag_number', 'DEMO-PROXY-001')
    .limit(1)
    .maybeSingle()

  let proxyItem = existingProxy
  if (!proxyItem) {
    const proxyPhoto = await generateAndUploadPhoto('found', 'Electronics', 'Black', 'TI-84 Plus calculator')
    const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc('create_item_on_behalf', {
      p_staff_id: custodian1Id,
      p_student_id: '12622756',
      p_full_name: 'Rahul Verma',
      p_type: 'found',
      p_category: 'Electronics',
      p_title: 'TI-84 Plus scientific calculator',
      p_description: 'Black graphing calculator brought to the Admin building desk by an unregistered student.',
      p_color: 'Black',
      p_brand: 'Texas Instruments',
      p_date_lost_or_found: daysAgoDate(1),
      p_location: 'Admin building',
      p_hidden_details: JSON.stringify([
        { id: 'q_1', question: 'What initials are written under the slide cover?', answer: 'RV' },
        { id: 'q_2', question: 'What colour sticker is beside the screen?', answer: 'Silver star' },
      ]),
      p_photo_url: proxyPhoto,
    })
    if (rpcErr || !rpcRes?.item?.id) {
      throw new Error(`Failed creating proxy item: ${rpcErr?.message || 'unknown'}`)
    }
    const { data: updatedProxy, error: pUpdErr } = await supabaseAdmin
      .from('items')
      .update({
        tag_number: 'DEMO-PROXY-001',
        shelf_location: 'Shelf D-3',
        status: 'in_custody',
      })
      .eq('id', rpcRes.item.id)
      .select('id, title, status')
      .single()
    if (pUpdErr) throw new Error(`Failed tagging proxy item: ${pUpdErr.message}`)
    proxyItem = updatedProxy
  }
  foundItems.push(proxyItem)

  // 8 LOST items: 5 with matches (4+ High confidence, #1 by student1 -> unclaimed DEMO-FOUND-001), 3 with NO match
  const lostSpecs = [
    {
      type: 'lost',
      category: 'Electronics',
      title: 'Black boAt Airdopes case',
      description: 'Lost my matte black boAt Airdopes charging case while studying on the 2nd floor.',
      color: 'Black',
      brand: 'boAt',
      location: 'Central Library 2nd floor',
      date_lost_or_found: daysAgoDate(2),
      created_at: daysAgoIso(2),
      created_by: students[0].id, // student1 -> High match to unclaimed DEMO-FOUND-001
      status: 'reported',
    },
    {
      type: 'lost',
      category: 'Bottles',
      title: 'Navy Milton water bottle with a dent',
      description: 'Misplaced my 750ml navy Milton steel bottle near the Sports Complex gym rack.',
      color: 'Navy',
      brand: 'Milton',
      location: 'Sports Complex gym',
      date_lost_or_found: daysAgoDate(4),
      created_at: daysAgoIso(4),
      created_by: students[10].id,
      status: 'reported',
    },
    {
      type: 'lost',
      category: 'Electronics',
      title: 'Grey Dell laptop charger 65W',
      description: 'Left my grey Dell 65W USB-C charger under a seat in Lecture Hall 4.',
      color: 'Grey',
      brand: 'Dell',
      location: 'Lecture Hall 4',
      date_lost_or_found: daysAgoDate(10),
      created_at: daysAgoIso(10),
      created_by: students[11].id,
      status: 'reported',
    },
    {
      type: 'lost',
      category: 'ID Cards',
      title: 'Student ID card',
      description: 'Dropped my laminated campus ID card near the Central Library 2nd floor printer.',
      color: 'White',
      brand: 'Campus ID',
      location: 'Central Library 2nd floor',
      date_lost_or_found: daysAgoDate(12),
      created_at: daysAgoIso(12),
      created_by: students[12].id,
      status: 'reported',
    },
    {
      type: 'lost',
      category: 'Bags',
      title: 'Blue Wildcraft backpack',
      description: 'Left my royal-blue Wildcraft backpack in the Hostel B reading room after evening prep.',
      color: 'Blue',
      brand: 'Wildcraft',
      location: 'Hostel B reading room',
      date_lost_or_found: daysAgoDate(8),
      created_at: daysAgoIso(8),
      created_by: students[13].id,
      status: 'reported',
    },
    // 3 LOST items with NO match
    {
      type: 'lost',
      category: 'Other',
      title: 'Green Yonex badminton racket',
      description: 'Forgot my green Yonex graphite racket in a black half-cover beside court 2.',
      color: 'Green',
      brand: 'Yonex',
      location: 'Sports Complex gym',
      date_lost_or_found: daysAgoDate(7),
      created_at: daysAgoIso(7),
      created_by: students[1].id,
      status: 'reported',
    },
    {
      type: 'lost',
      category: 'Accessories',
      title: 'Yellow umbrella with wooden handle',
      description: 'Left a compact yellow umbrella with a curved wooden handle by Bus stop gate 2.',
      color: 'Yellow',
      brand: 'Sun',
      location: 'Bus stop gate 2',
      date_lost_or_found: daysAgoDate(11),
      created_at: daysAgoIso(11),
      created_by: students[2].id,
      status: 'reported',
    },
    {
      type: 'lost',
      category: 'Accessories',
      title: 'Purple eyeglasses in hard case',
      description: 'Misplaced reading spectacles inside a matte purple hard shell case at Block C canteen.',
      color: 'Purple',
      brand: 'Lenskart',
      location: 'Block C canteen',
      date_lost_or_found: daysAgoDate(15),
      created_at: daysAgoIso(15),
      created_by: students[3].id,
      status: 'reported',
    },
  ]

  const lostItems = []
  for (const spec of lostSpecs) {
    lostItems.push(await ensureLostItem(spec))
  }

  // Claims on active found items: 3 PENDING, 1 ADMIN_REVIEW, 1 REJECTED (leaving DEMO-FOUND-001, 002, 008, 009, 010, 011 + PROXY unclaimed)
  const ensureClaimState = async (itemId, claimantId, answers, desiredState, remarks = '', itemCustodianId = custodian1Id) => {
    const { data: existingClaim } = await supabaseAdmin
      .from('claims')
      .select('id, claim_status')
      .eq('item_id', itemId)
      .eq('claimant_id', claimantId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (existingClaim && existingClaim.claim_status === desiredState) {
      return existingClaim
    }

    const res = existingClaim
      ? { success: true, data: existingClaim }
      : await claimService.submitClaim({ itemId, claimantId, answers })

    if (!res.success || !res.data?.id) {
      throw new Error(`submitClaim failed for ${itemId}: ${res.error}`)
    }

    if (desiredState === CLAIM_STATUSES.PENDING) {
      return res.data
    }

    if (desiredState === CLAIM_STATUSES.REJECTED) {
      const rej = await claimService.reviewClaim({
        claimId: res.data.id,
        reviewerId: adminId,
        decision: 'rejected',
        adminRemarks: remarks,
      })
      if (!rej.success) throw new Error(`reject failed: ${rej.error}`)
      return rej.data
    }

    if (desiredState === CLAIM_STATUSES.ADMIN_REVIEW) {
      let otp = '000000'
      if (res.data.claim_status !== CLAIM_STATUSES.APPROVED) {
        const app = await claimService.reviewClaim({
          claimId: res.data.id,
          reviewerId: adminId,
          decision: 'approved',
          adminRemarks: 'Issued OTP for verification',
          autoGenerateOtp: true,
        })
        if (!app.success || !app.data?.handover?.otp) throw new Error(`approve failed: ${app.error}`)
        otp = app.data.handover.otp
      }
      const wrongOtp = otp === '000000' ? '111111' : '000000'
      for (let i = 0; i < 3; i += 1) {
        await handoverService.verifyHandoverOtp({
          claimId: res.data.id,
          otp: wrongOtp,
          custodianId: itemCustodianId,
          idVerified: true,
        })
      }
      return { id: res.data.id, claim_status: CLAIM_STATUSES.ADMIN_REVIEW }
    }

    return res.data
  }

  await ensureClaimState(foundItems[2].id, students[1].id, { q_1: 'Bottom right rim', q_2: 'D.M.' }, CLAIM_STATUSES.PENDING)
  await ensureClaimState(foundItems[3].id, students[2].id, { q_1: 'Formula for Laplace transform', q_2: 'Yellow tape' }, CLAIM_STATUSES.PENDING)
  await ensureClaimState(foundItems[4].id, students[3].id, { q_1: 'Metro smart card', q_2: 'Passport photo and library receipt' }, CLAIM_STATUSES.PENDING)
  await ensureClaimState(foundItems[5].id, students[4].id, { q_1: 'Spiral Data Structures notebook', q_2: 'Mini compass keyring' }, CLAIM_STATUSES.ADMIN_REVIEW, '', custodian2Id)
  await ensureClaimState(
    foundItems[6].id,
    students[5].id,
    { q_1: 'Unknown date', q_2: 'Blue hand' },
    CLAIM_STATUSES.REJECTED,
    'Serial number and second-hand colour did not match desk records.'
  )

  // 10 RETURNED items via REAL flow spread across 6 finders (student2..student7 -> 3,2,2,1,1,1 = 10; student1 has 0)
  const returnPlans = [
    { finderIdx: 1, title: 'Wireless presentation clicker', cat: 'Electronics', color: 'Black', brand: 'Logitech', loc: 'Lecture Hall 4', days: 19 },
    { finderIdx: 1, title: 'Stainless steel lunch tiffin', cat: 'Other', color: 'Silver', brand: 'Milton', loc: 'Block C canteen', days: 18 },
    { finderIdx: 1, title: 'USB-C hub adapter', cat: 'Electronics', color: 'Grey', brand: 'Anker', loc: 'Central Library 2nd floor', days: 17 },
    { finderIdx: 2, title: 'Denim zip hoodie', cat: 'Clothing', color: 'Blue', brand: 'Levis', loc: 'Sports Complex gym', days: 16 },
    { finderIdx: 2, title: 'Graphite mechanical pencil set', cat: 'Books', color: 'Black', brand: 'Pentel', loc: 'Hostel B reading room', days: 15 },
    { finderIdx: 3, title: 'Red sports water flask', cat: 'Bottles', color: 'Red', brand: 'Decathlon', loc: 'Sports Complex gym', days: 14 },
    { finderIdx: 3, title: 'Hostel bicycle padlock key', cat: 'Keys', color: 'Silver', brand: 'Hero', loc: 'Bus stop gate 2', days: 13 },
    { finderIdx: 4, title: 'Canvas tote bag', cat: 'Bags', color: 'Tan', brand: 'Fabindia', loc: 'Admin building', days: 11 },
    { finderIdx: 5, title: 'Wired over-ear headphones', cat: 'Electronics', color: 'Black', brand: 'Sony', loc: 'Central Library 2nd floor', days: 9 },
    { finderIdx: 6, title: 'Engineering drawing tube', cat: 'Other', color: 'Black', brand: 'Camlin', loc: 'Lecture Hall 4', days: 7 },
  ]

  const returnedItems = []
  for (let i = 0; i < returnPlans.length; i += 1) {
    const plan = returnPlans[i]
    const finderId = students[plan.finderIdx].id
    const claimantId = students[(plan.finderIdx + 5) % students.length].id
    returnedItems.push(
      await ensureReturnedViaRealFlow({
        tagNumber: `DEMO-RET-${String(i + 1).padStart(3, '0')}`,
        title: plan.title,
        category: plan.cat,
        color: plan.color,
        brand: plan.brand,
        location: plan.loc,
        finderId,
        claimantId,
        adminId,
        custodianId: i % 2 === 0 ? custodian1Id : custodian2Id,
        daysAgo: plan.days,
      })
    )
  }

  // 3 awaiting-drop-off FOUND items from different students + 2 already-received items with receipt IDs
  const awaitingSpecs = [
    {
      dropoff_ref: 'DR-DEMO01',
      title: 'Matte black Sony WH-1000XM4 headphones',
      category: 'Electronics',
      color: 'Black',
      brand: 'Sony',
      location: 'Reading Room 2',
      description: 'Found on a desk near the window in Reading Room 2.',
      hidden_details: 'Tiny silver scratch on the left earcup.',
      created_by: students[7].id,
      reporter_student_id: students[7].student_id,
      dropoff_deadline: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString(),
    },
    {
      dropoff_ref: 'DR-DEMO02',
      title: 'Teal Hydro Flask 32oz bottle',
      category: 'Bottles',
      color: 'Teal',
      brand: 'Hydro Flask',
      location: 'Basketball Court',
      description: 'Left beside the bleachers after evening practice.',
      hidden_details: 'Mountain sticker near the bottom rim.',
      created_by: students[8].id,
      reporter_student_id: students[8].student_id,
      dropoff_deadline: new Date(Date.now() + 18 * 60 * 60 * 1000).toISOString(),
    },
    {
      dropoff_ref: 'DR-DEMO03',
      title: 'Brown leather Fossil bifold wallet',
      category: 'Wallets',
      color: 'Brown',
      brand: 'Fossil',
      location: 'Main Canteen',
      description: 'Found on a corner table in Main Canteen.',
      hidden_details: 'Contains a campus gym pass.',
      created_by: students[9].id,
      reporter_student_id: students[9].student_id,
      dropoff_deadline: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString(),
    },
  ]

  const awaitingItems = []
  for (const spec of awaitingSpecs) {
    const { data: existing } = await supabaseAdmin
      .from('items')
      .select('id, title, dropoff_ref')
      .eq('dropoff_ref', spec.dropoff_ref)
      .maybeSingle()
    if (existing) {
      awaitingItems.push(existing)
    } else {
      const { data: inserted, error: insErr } = await supabaseAdmin
        .from('items')
        .insert({
          type: 'found',
          status: 'reported',
          date_lost_or_found: new Date().toISOString().slice(0, 10),
          ...spec,
        })
        .select('id, title, dropoff_ref')
        .single()
      if (insErr) throw new Error(`Failed inserting awaiting item ${spec.dropoff_ref}: ${insErr.message}`)
      awaitingItems.push(inserted)
    }
  }

  const receivedSpecs = [
    {
      tag_number: 'DEMO-REC-001',
      shelf_location: 'Rack D - Shelf 1',
      title: 'Silver Apple Watch SE 40mm',
      category: 'Accessories',
      color: 'Silver',
      brand: 'Apple',
      location: 'Sports Complex Locker',
      description: 'Found near bench 4 in the locker room.',
      hidden_details: 'Starlight sport band with small scuff on clasp.',
      created_by: students[10].id,
      reporter_student_id: students[10].student_id,
    },
    {
      tag_number: 'DEMO-REC-002',
      shelf_location: 'Rack D - Shelf 2',
      title: 'Blue Logitech MX Master 3S mouse',
      category: 'Electronics',
      color: 'Blue',
      brand: 'Logitech',
      location: 'CS Lab 104',
      description: 'Left plugged into workstation 12.',
      hidden_details: 'Asset sticker peeled off the underside.',
      created_by: students[11].id,
      reporter_student_id: students[11].student_id,
    },
  ]

  const receivedItems = []
  for (const spec of receivedSpecs) {
    let { data: item } = await supabaseAdmin
      .from('items')
      .select('id, title, receipt_id, status')
      .eq('tag_number', spec.tag_number)
      .maybeSingle()
    if (!item) {
      const { data: inserted, error: insErr } = await supabaseAdmin
        .from('items')
        .insert({
          type: 'found',
          status: 'reported',
          title: spec.title,
          category: spec.category,
          color: spec.color,
          brand: spec.brand,
          location: spec.location,
          description: spec.description,
          hidden_details: spec.hidden_details,
          date_lost_or_found: new Date().toISOString().slice(0, 10),
          created_by: spec.created_by,
          reporter_student_id: spec.reporter_student_id,
        })
        .select('id, title, receipt_id, status')
        .single()
      if (insErr) throw new Error(`Failed inserting received item ${spec.tag_number}: ${insErr.message}`)
      const { data: recRes, error: recErr } = await supabaseAdmin.rpc('receive_item_at_office', {
        p_item_id: inserted.id,
        p_staff_id: custodian1Id,
        p_shelf_location: spec.shelf_location,
        p_tag_number: spec.tag_number,
        p_condition_notes: 'Seeded office receipt item',
        p_photo_url: null,
      })
      if (recErr) throw new Error(`Failed receiving ${spec.tag_number}: ${recErr.message}`)
      item = { ...inserted, receipt_id: recRes?.receipt_id }
    }
    receivedItems.push(item)
  }

  const { data: leaderboard, error: lbErr } = await supabaseAdmin.rpc('get_finder_leaderboard', { p_period: 'all' })
  if (lbErr) throw new Error(`Leaderboard query failed: ${lbErr.message}`)

  console.log('=== Demo Seed Complete ===')
  console.log(`Staff (3): ${STAFF_ACCOUNTS.map((s) => `${s.email} (${s.role})`).join(', ')}`)
  console.log(`Students (14): student1@demo.local .. student14@demo.local`)
  console.log(`FOUND in custody (12, incl. DEMO-PROXY-001): ${foundItems.map((i) => i.title).join(', ')}`)
  console.log(`AWAITING drop-off (3): ${awaitingItems.map((i) => `${i.dropoff_ref} (${i.title})`).join(', ')}`)
  console.log(`RECEIVED with receipt (2): ${receivedItems.map((i) => `${i.receipt_id || 'pending'} (${i.title})`).join(', ')}`)
  console.log(`LOST items (8): ${lostItems.map((i) => i.title).join(', ')}`)
  console.log(`RETURNED items (10): ${returnedItems.map((i) => i.title).join(', ')}`)
  console.log('Leaderboard:', JSON.stringify(leaderboard))
  console.log('Demo password: read from DEMO_PASSWORD in .env.local (not printed).')
}

main().catch((err) => {
  console.error('Seed failed:', err.message)
  process.exit(1)
})
