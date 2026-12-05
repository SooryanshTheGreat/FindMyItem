import crypto from 'node:crypto'
import http from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { app } from '../../server/index.js'
import { connectPgWithSsl } from '../../scripts/db-run.mjs'

const DATABASE_URL = process.env.DATABASE_URL
const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const REQUIRE_DB = process.env.REQUIRE_DB === '1'
const HAS_DB = Boolean(DATABASE_URL && SUPABASE_URL && SUPABASE_ANON_KEY && SUPABASE_SERVICE_ROLE_KEY)

if (REQUIRE_DB && !HAS_DB) {
  throw new Error('REQUIRE_DB=1 is set, but DATABASE_URL / Supabase env vars are missing.')
}

const describeDb = HAS_DB ? describe : describe.skip

describeDb('Proxy Reporters & Staff On-Behalf Reporting (Integration)', () => {
  let server
  let baseUrl
  let pgClient
  let supabaseAdmin
  let anonClient

  const runTag = crypto.randomBytes(4).toString('hex').toUpperCase()
  const password = 'ProxyTestPass!2026'
  const createdUserIds = []
  const createdItemIds = []
  const createdProxyIds = []

  let custodian = null
  let admin = null
  let existingMember = null
  let otherMember = null
  let proxyUser = null

  const existingMemberSid = `EXM-${runTag}-01`
  const proxySid = `PRX${runTag}56`

  async function createSignedInUser({ email, role, fullName, studentId }) {
    const { data: created, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName, ...(studentId ? { student_id: studentId } : {}) },
    })
    if (error || !created?.user) {
      throw new Error(`createUser failed for ${email}: ${error?.message}`)
    }
    const userId = created.user.id
    createdUserIds.push(userId)

    if (role !== 'member') {
      await pgClient.query('update public.profiles set role = $1 where id = $2', [role, userId])
    }

    const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    const { data: signInData, error: signErr } = await client.auth.signInWithPassword({ email, password })
    if (signErr || !signInData?.session?.access_token) {
      throw new Error(`signIn failed for ${email}: ${signErr?.message}`)
    }
    return {
      id: userId,
      email,
      fullName,
      studentId: studentId || null,
      token: signInData.session.access_token,
      client,
    }
  }

  async function apiCall(path, { method = 'GET', token = null, body = null } = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const json = await res.json().catch(() => ({}))
    return { status: res.status, json }
  }

  beforeAll(async () => {
    const conn = await connectPgWithSsl(DATABASE_URL)
    pgClient = conn.client
    supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })

    server = http.createServer(app)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address()
    baseUrl = `http://127.0.0.1:${addr.port}/api`

    custodian = await createSignedInUser({
      email: `proxy_cust_${runTag}@test.local`,
      role: 'custodian',
      fullName: 'Custodian Test',
    })
    admin = await createSignedInUser({
      email: `proxy_adm_${runTag}@test.local`,
      role: 'admin',
      fullName: 'Admin Test',
    })
    existingMember = await createSignedInUser({
      email: `proxy_exm_${runTag}@test.local`,
      role: 'member',
      fullName: 'Existing Member',
      studentId: existingMemberSid,
    })
    otherMember = await createSignedInUser({
      email: `proxy_oth_${runTag}@test.local`,
      role: 'member',
      fullName: 'Other Member',
      studentId: `OTH-${runTag}-02`,
    })
  }, 25000)

  afterAll(async () => {
    try {
      if (createdItemIds.length > 0) {
        await pgClient.query('update public.items set active_claim_id = null where id = any($1::uuid[])', [createdItemIds])
        await pgClient.query('delete from public.points_events where item_id = any($1::uuid[])', [createdItemIds])
        await pgClient.query('delete from public.handovers where item_id = any($1::uuid[])', [createdItemIds])
        await pgClient.query('delete from public.claims where item_id = any($1::uuid[])', [createdItemIds])
        await pgClient.query('delete from public.notifications where item_id = any($1::uuid[])', [createdItemIds])
        await pgClient.query('delete from public.items where id = any($1::uuid[])', [createdItemIds])
      }
      if (createdProxyIds.length > 0) {
        await pgClient.query('delete from public.points_events where proxy_reporter_id = any($1::uuid[])', [createdProxyIds])
        await pgClient.query('delete from public.proxy_reporters where id = any($1::uuid[])', [createdProxyIds])
      }
      if (createdUserIds.length > 0) {
        await pgClient.query('delete from public.staff_lookup_logs where staff_id = any($1::uuid[])', [createdUserIds])
        await pgClient.query('delete from public.items where created_by = any($1::uuid[]) or logged_by_staff_id = any($1::uuid[])', [createdUserIds])
      }
      for (const uid of createdUserIds) {
        await supabaseAdmin.auth.admin.deleteUser(uid).catch(() => {})
      }
    } finally {
      if (pgClient) await pgClient.end()
      if (server) await new Promise((resolve) => server.close(resolve))
    }
  }, 25000)

  it('6a. custodian reports a found item for an existing member (reporter=member, logged_by_staff_id=custodian, notification + audit)', async () => {
    const lookup = await apiCall(`/staff/student-lookup?studentId=${encodeURIComponent(existingMemberSid)}`, {
      token: custodian.token,
    })
    expect(lookup.status).toBe(200)
    expect(lookup.json.data).toEqual({ found_account: true, full_name: 'Existing Member' })

    const createRes = await apiCall('/staff/items/on-behalf', {
      method: 'POST',
      token: custodian.token,
      body: {
        studentId: existingMemberSid,
        type: 'found',
        category: 'Electronics',
        title: `Test Powerbank ${runTag}`,
        description: 'Black Anker powerbank found near Science block',
        location: 'Science Block',
      },
    })
    expect(createRes.status).toBe(201)
    const item = createRes.json.data.item
    createdItemIds.push(item.id)
    expect(item.created_by).toBe(existingMember.id)
    expect(item.logged_by_staff_id).toBe(custodian.id)
    expect(item.proxy_reporter_id).toBeNull()

    const notifRes = await apiCall('/notifications', { token: existingMember.token })
    expect(notifRes.status).toBe(200)
    expect(notifRes.json.data.some((n) => n.item_id === item.id && /on your behalf/i.test(n.message))).toBe(true)

    const auditRes = await pgClient.query(
      "select action, actor_id, details from public.audit_logs where entity_id = $1 and action = 'ITEM_REPORTED_ON_BEHALF'",
      [item.id]
    )
    expect(auditRes.rows.length).toBe(1)
    expect(auditRes.rows[0].actor_id).toBe(custodian.id)
    expect(auditRes.rows[0].details.account_existed).toBe(true)
  })

  let proxyItemId = null
  let proxyId = null

  it('6b. custodian reports for an ID with no account (proxy row, masked ID for member, full ID for staff)', async () => {
    const lookup = await apiCall(`/staff/student-lookup?studentId=${encodeURIComponent(proxySid)}`, {
      token: custodian.token,
    })
    expect(lookup.status).toBe(200)
    expect(lookup.json.data.found_account).toBe(false)

    const createRes = await apiCall('/staff/items/on-behalf', {
      method: 'POST',
      token: custodian.token,
      body: {
        studentId: proxySid,
        fullName: 'Proxy Student',
        type: 'found',
        category: 'Books',
        title: `Proxy Notebook ${runTag}`,
        description: 'Spiral notebook turned in by Proxy Student at main desk',
        location: 'Main Desk',
        hiddenDetails: 'Name written on inside back cover',
      },
    })
    expect(createRes.status).toBe(201)
    const item = createRes.json.data.item
    proxyItemId = item.id
    proxyId = item.proxy_reporter_id
    createdItemIds.push(proxyItemId)
    createdProxyIds.push(proxyId)

    expect(item.created_by).toBe(custodian.id)
    expect(item.logged_by_staff_id).toBe(custodian.id)
    expect(proxyId).toBeTruthy()

    const memberView = await apiCall(`/items/${proxyItemId}`, { token: otherMember.token })
    expect(memberView.status).toBe(200)
    expect(memberView.json.data.reported_by_name).toBe('Proxy Student')
    expect(memberView.json.data.reported_by_student_id).toBeNull()
    expect(memberView.json.data.reported_by_student_id_masked).toMatch(/••56$/)
    expect(memberView.json.data.logged_by_staff_name).toBeNull()

    const staffView = await apiCall(`/items/${proxyItemId}`, { token: custodian.token })
    expect(staffView.status).toBe(200)
    expect(staffView.json.data.reported_by_student_id).toBe(proxySid)
    expect(staffView.json.data.logged_by_staff_name).toBe('Custodian Test')
  })

  it('6c. handover for proxy item awards karma to proxy record and leaderboard, 0 to custodian', async () => {
    const claimRes = await apiCall('/claims', {
      method: 'POST',
      token: otherMember.token,
      body: { itemId: proxyItemId, answers: { q_1: 'Name inside back cover' } },
    })
    expect(claimRes.status).toBe(201)
    const claimId = claimRes.json.data.id

    const reviewRes = await apiCall(`/admin/claims/${claimId}/review`, {
      method: 'POST',
      token: admin.token,
      body: { action: 'approve', remarks: 'Verified' },
    })
    expect(reviewRes.status).toBe(200)
    const otp = reviewRes.json?.data?.handover?.otp
    expect(otp).toMatch(/^\d{6}$/)

    const verifyRes = await apiCall('/handover/verify', {
      method: 'POST',
      token: custodian.token,
      body: { claimId, otp, idVerified: true },
    })
    if (verifyRes.status !== 200) {
      throw new Error(`handover/verify failed (${verifyRes.status}): ${JSON.stringify(verifyRes.json)}`)
    }
    expect(verifyRes.status).toBe(200)

    const peProxy = await pgClient.query(
      'select user_id, proxy_reporter_id, points from public.points_events where item_id = $1',
      [proxyItemId]
    )
    expect(peProxy.rows.length).toBe(1)
    expect(peProxy.rows[0].user_id).toBeNull()
    expect(peProxy.rows[0].proxy_reporter_id).toBe(proxyId)
    expect(peProxy.rows[0].points).toBe(100)

    const peCustodian = await pgClient.query(
      'select count(*)::int as cnt from public.points_events where user_id = $1 and item_id = $2',
      [custodian.id, proxyItemId]
    )
    expect(peCustodian.rows[0].cnt).toBe(0)

    const lbRes = await pgClient.query("select * from public.get_finder_leaderboard('all') where user_id = $1", [proxyId])
    expect(lbRes.rows.length).toBe(1)
    expect(lbRes.rows[0].display_name).toContain('Proxy Student')
    expect(lbRes.rows[0].display_name).toContain('••56')
    expect(Number(lbRes.rows[0].points)).toBe(100)
  })

  it('6d. registering with the proxy ID links items + karma idempotently and merges leaderboard', async () => {
    proxyUser = await createSignedInUser({
      email: `proxy_reg_${runTag}@test.local`,
      role: 'member',
      fullName: 'Proxy Student',
      studentId: proxySid,
    })

    const proxyRow = await pgClient.query('select linked_profile_id, linked_at from public.proxy_reporters where id = $1', [proxyId])
    expect(proxyRow.rows[0].linked_profile_id).toBe(proxyUser.id)
    expect(proxyRow.rows[0].linked_at).toBeTruthy()

    const itemRow = await pgClient.query('select created_by, logged_by_staff_id from public.items where id = $1', [proxyItemId])
    expect(itemRow.rows[0].created_by).toBe(proxyUser.id)
    expect(itemRow.rows[0].logged_by_staff_id).toBe(custodian.id)

    const peRow = await pgClient.query('select user_id, proxy_reporter_id, points from public.points_events where item_id = $1', [proxyItemId])
    expect(peRow.rows[0].user_id).toBe(proxyUser.id)
    expect(peRow.rows[0].proxy_reporter_id).toBeNull()

    const lbProxy = await pgClient.query("select * from public.get_finder_leaderboard('all') where user_id = $1", [proxyId])
    expect(lbProxy.rows.length).toBe(0)
    const lbUser = await pgClient.query("select * from public.get_finder_leaderboard('all') where user_id = $1", [proxyUser.id])
    expect(lbUser.rows.length).toBe(1)
    expect(Number(lbUser.rows[0].points)).toBe(100)

    const auditLink = await pgClient.query(
      "select count(*)::int as cnt from public.audit_logs where entity_id = $1 and action = 'PROXY_REPORTER_LINKED'",
      [proxyId]
    )
    expect(auditLink.rows[0].cnt).toBe(1)

    const rerun = await pgClient.query('select public.link_proxy_reporter_to_profile($1, $2) as res', [proxyUser.id, proxySid])
    expect(rerun.rows[0].res.linked).toBe(false)
    expect(rerun.rows[0].res.already_linked).toBe(true)
  })

  it('6e. member gets 403, anon gets 401, and member cannot read proxy_reporters directly', async () => {
    const anonLookup = await apiCall(`/staff/student-lookup?studentId=${encodeURIComponent(existingMemberSid)}`)
    expect(anonLookup.status).toBe(401)
    const anonPost = await apiCall('/staff/items/on-behalf', { method: 'POST', body: {} })
    expect(anonPost.status).toBe(401)

    const memberLookup = await apiCall(`/staff/student-lookup?studentId=${encodeURIComponent(existingMemberSid)}`, {
      token: otherMember.token,
    })
    expect(memberLookup.status).toBe(403)
    const memberPost = await apiCall('/staff/items/on-behalf', {
      method: 'POST',
      token: otherMember.token,
      body: { studentId: existingMemberSid, type: 'found', category: 'Other', title: 'Test', description: 'Test description 123', location: 'Quad' },
    })
    expect(memberPost.status).toBe(403)

    const directProxy = await otherMember.client.from('proxy_reporters').select('*')
    expect(directProxy.error).toBeTruthy()
    const anonProxy = await anonClient.from('proxy_reporters').select('*')
    expect(anonProxy.error).toBeTruthy()
  })

  it('6f. proxy-linked person cannot claim their own item; a different member can', async () => {
    const sid2 = `PR2${runTag}77`
    const res2 = await apiCall('/staff/items/on-behalf', {
      method: 'POST',
      token: custodian.token,
      body: {
        studentId: sid2,
        fullName: 'Second Proxy',
        type: 'found',
        category: 'Keys',
        title: `Proxy Keys ${runTag}`,
        description: 'Silver key ring found near cafeteria',
        location: 'Cafeteria',
      },
    })
    expect(res2.status).toBe(201)
    const item2 = res2.json.data.item
    createdItemIds.push(item2.id)
    createdProxyIds.push(item2.proxy_reporter_id)

    const secondProxyUser = await createSignedInUser({
      email: `proxy_sec_${runTag}@test.local`,
      role: 'member',
      fullName: 'Second Proxy',
      studentId: sid2,
    })

    const selfClaim = await apiCall('/claims', {
      method: 'POST',
      token: secondProxyUser.token,
      body: { itemId: item2.id, answers: { q_1: 'Two brass keys' } },
    })
    expect(selfClaim.status).toBe(403)

    const otherClaim = await apiCall('/claims', {
      method: 'POST',
      token: otherMember.token,
      body: { itemId: item2.id, answers: { q_1: 'Two brass keys' } },
    })
    expect(otherClaim.status).toBe(201)
  })

  it('6g. custodian reports a lost item for themselves and /api/matches works', async () => {
    const { data: lostItem, error } = await custodian.client
      .from('items')
      .insert({
        type: 'lost',
        category: 'Electronics',
        title: `Custodian Lost Watch ${runTag}`,
        description: 'Black sport watch lost near main quad',
        color: 'Black',
        brand: 'Casio',
        location: 'Main Quad',
        date_lost_or_found: new Date().toISOString().slice(0, 10),
        created_by: custodian.id,
        status: 'reported',
      })
      .select('id')
      .single()
    expect(error).toBeNull()
    createdItemIds.push(lostItem.id)

    const matchesRes = await apiCall(`/matches?lostItemId=${encodeURIComponent(lostItem.id)}`, {
      token: custodian.token,
    })
    expect(matchesRes.status).toBe(200)
    expect(matchesRes.json.success).toBe(true)
  })

  it('6h & 6i. invalid ID rejected (400), 31st lookup blocked (429), 61st on-behalf report blocked (429)', async () => {
    const badId = await apiCall('/staff/items/on-behalf', {
      method: 'POST',
      token: custodian.token,
      body: {
        studentId: 'bad id!',
        fullName: 'Bad Id',
        type: 'found',
        category: 'Other',
        title: 'Bad ID test item',
        description: 'Testing invalid student ID format',
        location: 'Library',
      },
    })
    expect(badId.status).toBe(400)

    // Seed 30 lookup logs for admin and verify 31st is rate-limited (429)
    await pgClient.query(
      'insert into public.staff_lookup_logs (staff_id) select $1 from generate_series(1, 30)',
      [admin.id]
    )
    const rateLookup = await apiCall(`/staff/student-lookup?studentId=${encodeURIComponent(existingMemberSid)}`, {
      token: admin.token,
    })
    expect(rateLookup.status).toBe(429)

    // Seed 60 on-behalf items for admin in last 24h and verify 61st is blocked (429)
    const { rows: inserted60 } = await pgClient.query(
      `insert into public.items (
        type, category, title, description, location, status, created_by, logged_by_staff_id, reporter_student_id
      )
      select 'found', 'Other', 'Cap test ' || gs, 'Daily cap test description item', 'Desk', 'in_custody', $1, $2, $3
      from generate_series(1, 60) as gs
      returning id`,
      [existingMember.id, admin.id, existingMemberSid]
    )
    for (const r of inserted60) createdItemIds.push(r.id)

    const capRes = await apiCall('/staff/items/on-behalf', {
      method: 'POST',
      token: admin.token,
      body: {
        studentId: existingMemberSid,
        type: 'found',
        category: 'Other',
        title: '61st on behalf item',
        description: 'Should be blocked by 60/day limit',
        location: 'Desk',
      },
    })
    expect(capRes.status).toBe(429)
    expect(capRes.json.error).toMatch(/60 per day/i)
  })
})
