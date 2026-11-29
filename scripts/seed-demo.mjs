import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local')
  process.exit(1)
}

const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD || 'DemoPass123!'

const DEMO_ACCOUNTS = [
  { email: 'demo.claimant@demo.local', fullName: 'Demo Claimant', role: 'member' },
  { email: 'demo.custodian@demo.local', fullName: 'Demo Custodian', role: 'custodian' },
  { email: 'demo.admin@demo.local', fullName: 'Demo Admin', role: 'admin' },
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
    .eq('type', 'lost')
    .eq('created_by', claimantId)
    .eq('title', title)
    .limit(1)
    .maybeSingle()

  if (selErr) throw new Error(`Failed querying demo LOST item: ${selErr.message}`)

  const payload = {
    type: 'lost',
    category: 'Electronics',
    title,
    description: 'Black wireless earbuds in matte charging case lost on Library 2nd floor.',
    color: 'black',
    location: 'Library',
    date_lost_or_found: today,
    created_by: claimantId,
    status: 'reported',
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
  const lostItem = await ensureLostItem(users.member.id, today)

  const custodianId = users.custodian.id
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
      status: 'in_stock',
      tag_number: 'DEMO-FOUND-001',
      shelf_location: 'Shelf-A1',
      hidden_details: JSON.stringify([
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
      status: 'in_stock',
      tag_number: 'DEMO-FOUND-002',
      shelf_location: 'Shelf-B4',
      hidden_details: JSON.stringify([
        {
          id: 'q_1',
          question: 'What brand name is stamped on the base?',
          answer: 'HydroFlask',
        },
      ]),
    },
    {
      type: 'found',
      category: 'Documents',
      title: 'Student ID card',
      description: 'University student ID card found near Gym reception.',
      color: 'white',
      location: 'Gym',
      date_lost_or_found: today,
      created_by: custodianId,
      custodian_id: custodianId,
      status: 'in_stock',
      tag_number: 'DEMO-FOUND-003',
      shelf_location: 'Safe-C2',
      hidden_details: JSON.stringify([
        {
          id: 'q_1',
          question: 'What are the last 4 digits on the student ID card?',
          answer: '4829',
        },
      ]),
    },
  ]

  const seededFound = []
  for (const spec of foundSpecs) {
    seededFound.push(await ensureFoundItem(spec))
  }

  // Seed test leaderboard contributors (idempotent)
  const leaderboardContributors = [
    { email: 'demo.hero1@demo.local', fullName: 'Aarav Sharma', role: 'member', returns: 11 },
    { email: 'demo.hero2@demo.local', fullName: 'Priya Verma', role: 'member', returns: 6 },
    { email: 'demo.hero3@demo.local', fullName: 'Rohan Mehta', role: 'member', returns: 3 },
    { email: 'demo.hero4@demo.local', fullName: 'Ananya Iyer', role: 'member', returns: 2 },
  ]

  for (const contributor of leaderboardContributors) {
    const contributorUser = await ensureDemoUser(contributor, userPage?.users || [])
    const uid = contributorUser.id
    await supabaseAdmin
      .from('profiles')
      .update({ leaderboard_opt_in: true })
      .eq('id', uid)

    const { count } = await supabaseAdmin
      .from('points_events')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', uid)
      .eq('reason', 'handover_verified')

    const existingCount = count ?? 0
    if (existingCount < contributor.returns) {
      const toInsert = Array.from({ length: contributor.returns - existingCount }).map((_, idx) => ({
        user_id: uid,
        points: 100,
        reason: 'handover_verified',
        note: `Demo verified handover #${existingCount + idx + 1}`,
      }))
      const { error: peErr } = await supabaseAdmin.from('points_events').insert(toInsert)
      if (peErr) throw new Error(`Failed seeding points for ${contributor.email}: ${peErr.message}`)
    }
  }

  console.log('Demo seed complete (idempotent).')
  console.log(`LOST item:  ${lostItem.title} [${lostItem.status}] (${lostItem.id})`)
  for (const f of seededFound) {
    console.log(`FOUND item: ${f.title} [${f.status}] (${f.id})`)
  }
  console.log('\nDemo Logins (shared password for all three):')
  console.log(`  Password:  ${DEMO_PASSWORD}`)
  for (const roleKey of ['member', 'custodian', 'admin']) {
    console.log(`  ${roleKey.padEnd(9)}: ${users[roleKey].email}`)
  }
  console.log('\nExpected High-match ownership answers for "Black earbuds with charging case":')
  console.log('  Q1: Silver star sticker | Q2: Left medium silicone tip')
}

main().catch((err) => {
  console.error('Seed failed:', err.message)
  process.exit(1)
})
