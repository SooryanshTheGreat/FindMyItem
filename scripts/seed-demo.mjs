import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local')
  process.exit(1)
}

const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD || 'DemoPass123!'

const DEMO_ACCOUNTS = [
  { email: 'demo.claimant@demo.local', fullName: 'Demo Claimant', role: 'MEMBER' },
  { email: 'demo.custodian@demo.local', fullName: 'Demo Custodian', role: 'CUSTODIAN' },
  { email: 'demo.admin@demo.local', fullName: 'Demo Admin', role: 'ADMIN' },
]

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

async function ensureDemoUser(account, existingUsers) {
  const match = existingUsers.find(
    (u) => String(u.email || '').toLowerCase() === account.email.toLowerCase()
  )

  let userId
  if (match) {
    const { data, error } = await supabaseAdmin.auth.admin.updateUserById(match.id, {
      password: DEMO_PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: account.fullName },
    })
    if (error) throw new Error(`Failed updating ${account.email}: ${error.message}`)
    userId = data.user.id
  } else {
    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email: account.email,
      password: DEMO_PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: account.fullName },
    })
    if (error || !data?.user) {
      throw new Error(`Failed creating ${account.email}: ${error?.message || 'unknown error'}`)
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
        role: account.role,
      },
      { onConflict: 'id' }
    )
  if (profErr) throw new Error(`Failed upserting profile for ${account.email}: ${profErr.message}`)

  return { ...account, id: userId }
}

async function ensureLostItem(claimantId, today) {
  const title = 'Black wireless earbuds'
  const { data: existing, error: selErr } = await supabaseAdmin
    .from('items')
    .select('id, title, status')
    .eq('type', 'LOST')
    .eq('reporter_id', claimantId)
    .eq('title', title)
    .limit(1)
    .maybeSingle()

  if (selErr) throw new Error(`Failed querying demo LOST item: ${selErr.message}`)

  const payload = {
    type: 'LOST',
    category: 'Electronics',
    title,
    description: 'Black wireless earbuds in matte charging case lost on Library 2nd floor.',
    color: 'black',
    location: 'Library',
    date_reported: today,
    reporter_id: claimantId,
    status: 'REPORTED',
  }

  if (existing) {
    const { data, error } = await supabaseAdmin
      .from('items')
      .update(payload)
      .eq('id', existing.id)
      .select('id, title, status')
      .single()
    if (error) throw new Error(`Failed updating demo LOST item: ${error.message}`)
    return data
  }

  const { data, error } = await supabaseAdmin
    .from('items')
    .insert(payload)
    .select('id, title, status')
    .single()
  if (error) throw new Error(`Failed inserting demo LOST item: ${error.message}`)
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
    // Keep existing claims/status if a demo run is already underway; refresh metadata/questions safely.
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
        private_details: spec.private_details,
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

async function main() {
  const { data: userPage, error: listErr } = await supabaseAdmin.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  })
  if (listErr) throw new Error(`Failed listing Supabase users: ${listErr.message}`)

  const users = {}
  for (const acct of DEMO_ACCOUNTS) {
    users[acct.role] = await ensureDemoUser(acct, userPage?.users || [])
  }

  const today = new Date().toISOString().slice(0, 10)
  const lostItem = await ensureLostItem(users.MEMBER.id, today)

  const custodianId = users.CUSTODIAN.id
  const foundSpecs = [
    {
      type: 'FOUND',
      category: 'Electronics',
      title: 'Black earbuds with charging case',
      description: 'Matte black wireless earbuds in charging case found near Library study desks.',
      color: 'black',
      location: 'Library',
      date_reported: today,
      reporter_id: custodianId,
      custodian_id: custodianId,
      status: 'IN_STOCK',
      tag_number: 'DEMO-FOUND-001',
      shelf_location: 'Shelf-A1',
      private_details: [
        {
          id: 'q_1',
          question: 'What sticker or mark is inside the charging case lid?',
          answer: 'Silver star sticker',
        },
        {
          id: 'q_2',
          question: 'Which ear tip is mismatched or missing?',
          answer: 'Left medium silicone tip',
        },
      ],
    },
    {
      type: 'FOUND',
      category: 'Other',
      title: 'Blue water bottle',
      description: 'Insulated blue bottle found on Cafeteria table.',
      color: 'blue',
      location: 'Cafeteria',
      date_reported: today,
      reporter_id: custodianId,
      custodian_id: custodianId,
      status: 'IN_STOCK',
      tag_number: 'DEMO-FOUND-002',
      shelf_location: 'Shelf-B4',
      private_details: [
        {
          id: 'q_1',
          question: 'What brand name is stamped on the base?',
          answer: 'HydroFlask',
        },
      ],
    },
    {
      type: 'FOUND',
      category: 'Documents',
      title: 'Student ID card',
      description: 'University student ID card found near Gym reception.',
      color: 'white',
      location: 'Gym',
      date_reported: today,
      reporter_id: custodianId,
      custodian_id: custodianId,
      status: 'IN_STOCK',
      tag_number: 'DEMO-FOUND-003',
      shelf_location: 'Safe-C2',
      private_details: [
        {
          id: 'q_1',
          question: 'What are the last 4 digits on the student ID card?',
          answer: '4829',
        },
      ],
    },
  ]

  const seededFound = []
  for (const spec of foundSpecs) {
    seededFound.push(await ensureFoundItem(spec))
  }

  console.log('Demo seed complete (idempotent).')
  console.log(`LOST item:  ${lostItem.title} [${lostItem.status}] (${lostItem.id})`)
  for (const f of seededFound) {
    console.log(`FOUND item: ${f.title} [${f.status}] (${f.id})`)
  }
  console.log('\nDemo Logins (shared password for all three):')
  console.log(`  Password:  ${DEMO_PASSWORD}`)
  for (const roleKey of ['MEMBER', 'CUSTODIAN', 'ADMIN']) {
    console.log(`  ${roleKey.padEnd(9)}: ${users[roleKey].email}`)
  }
  console.log('\nExpected High-match ownership answers for "Black earbuds with charging case":')
  console.log('  Q1: Silver star sticker | Q2: Left medium silicone tip')
}

main().catch((err) => {
  console.error('Seed failed:', err.message)
  process.exit(1)
})
