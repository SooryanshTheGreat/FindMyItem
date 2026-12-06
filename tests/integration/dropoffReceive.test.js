import crypto from 'node:crypto'
import http from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { app } from '../../server/index.js'
import { connectPgWithSsl } from '../../scripts/db-run.mjs'
import { createSessionViaAdminLink } from '../../scripts/lib/adminSession.mjs'
import { claimService } from '../../src/services/claimService.js'
import { handoverService } from '../../src/services/handoverService.js'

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

describeDb('Drop-off, Custodian Receive, Receipts & Two-Stage Karma (Integration)', () => {
  let server
  let baseUrl
  let pgClient
  let supabaseAdmin
  let anonClient

  const runTag = crypto.randomBytes(4).toString('hex').toUpperCase()
  const password = 'DropoffTestPass!2026'
  const createdUserIds = []
  const createdItemIds = []
  const createdProxyIds = []

  let custodian = null
  let finder = null
  let claimant = null
  let bystander = null

  async function createSignedInUser({ email, role, fullName, studentId, phone }) {
    const { data: created, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName, student_id: studentId, phone },
    })
    if (error || !created?.user) {
      throw new Error(`createUser failed for ${email}: ${error?.message}`)
    }
    const userId = created.user.id
    createdUserIds.push(userId)

    await supabaseAdmin
      .from('profiles')
      .update({
        role,
        full_name: fullName,
        student_id: studentId,
        leaderboard_opt_in: true,
      })
      .eq('id', userId)

    await supabaseAdmin
      .from('profile_contacts')
      .upsert({ user_id: userId, phone }, { onConflict: 'user_id' })

    const session = await createSessionViaAdminLink(supabaseAdmin, anonClient, email)

    return { id: userId, email, role, studentId, token: session.access_token }
  }

  async function apiCall(path, { method = 'GET', token, body } = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const json = await res.json().catch(() => null)
    return { status: res.status, json }
  }

  beforeAll(async () => {
    supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    const conn = await connectPgWithSsl(DATABASE_URL)
    pgClient = conn.client

    await new Promise((resolve) => {
      server = http.createServer(app)
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address()
        baseUrl = `http://127.0.0.1:${addr.port}`
        resolve()
      })
    })

    custodian = await createSignedInUser({
      email: `dropoff-cust-${runTag}@demo.local`,
      role: 'custodian',
      fullName: 'Dropoff Custodian',
      studentId: `DCUST-${runTag}`,
      phone: '+919000001001',
    })
    finder = await createSignedInUser({
      email: `dropoff-finder-${runTag}@demo.local`,
      role: 'member',
      fullName: 'Dropoff Finder',
      studentId: `DFIND-${runTag}`,
      phone: '+919000001002',
    })
    claimant = await createSignedInUser({
      email: `dropoff-claim-${runTag}@demo.local`,
      role: 'member',
      fullName: 'Dropoff Claimant',
      studentId: `DCLM-${runTag}`,
      phone: '+919000001003',
    })
    bystander = await createSignedInUser({
      email: `dropoff-other-${runTag}@demo.local`,
      role: 'member',
      fullName: 'Dropoff Bystander',
      studentId: `DBYS-${runTag}`,
      phone: '+919000001004',
    })
  }, 30000)

  afterAll(async () => {
    try {
      if (createdItemIds.length > 0) {
        await supabaseAdmin.from('points_events').delete().in('item_id', createdItemIds)
        await supabaseAdmin.from('notifications').delete().in('item_id', createdItemIds)
        await supabaseAdmin.from('items').update({ active_claim_id: null }).in('id', createdItemIds)
        const { data: claims } = await supabaseAdmin.from('claims').select('id').in('item_id', createdItemIds)
        const cIds = (claims || []).map((c) => c.id)
        if (cIds.length > 0) await supabaseAdmin.from('handovers').delete().in('claim_id', cIds)
        await supabaseAdmin.from('handovers').delete().in('item_id', createdItemIds)
        if (cIds.length > 0) await supabaseAdmin.from('claims').delete().in('id', cIds)
        await supabaseAdmin.from('items').delete().in('id', createdItemIds)
      }
      if (createdProxyIds.length > 0) {
        await supabaseAdmin.from('points_events').delete().in('proxy_reporter_id', createdProxyIds)
        await supabaseAdmin.from('proxy_reporters').delete().in('id', createdProxyIds)
      }
      for (const uid of createdUserIds) {
        await supabaseAdmin.auth.admin.deleteUser(uid).catch(() => {})
      }
    } finally {
      if (pgClient) await pgClient.end().catch(() => {})
      if (server) await new Promise((r) => server.close(r))
    }
  }, 30000)

  it('blocks claims & matches on awaiting-dropoff items, then receives atomically with +100/+200 karma & receipt auth', async () => {
    // 1. Finder reports a FOUND item -> stays 'reported', gets DR- ref & deadline & initial notification
    const repRes = await apiCall('/api/items', {
      method: 'POST',
      token: finder.token,
      body: {
        type: 'found',
        title: `Test Mechanical Keyboard ${runTag}`,
        category: 'Electronics',
        description: 'Found in Lab 202',
        color: 'Black',
        brand: 'Keychron',
        location: 'Lab 202',
        hidden_details: 'Red escape keycap',
      },
    })
    expect(repRes.status).toBe(201)
    const foundItem = repRes.json.data
    createdItemIds.push(foundItem.id)
    expect(foundItem.status).toBe('reported')
    expect(foundItem.dropoff_ref).toMatch(/^DR-[A-Z0-9]{6}$/)
    expect(foundItem.dropoff_deadline).toBeTruthy()

    // 2. Claiming awaiting-dropoff item is blocked in API AND DB trigger
    const claimBlocked = await apiCall('/api/claims', {
      method: 'POST',
      token: claimant.token,
      body: { itemId: foundItem.id, answers: { q1: 'Red escape keycap' } },
    })
    expect(claimBlocked.status).toBe(409)
    expect(claimBlocked.json.error).toMatch(/awaiting drop-off/i)

    await expect(
      pgClient.query(
        `insert into public.claims (item_id, claimant_id, verification_notes) values ($1, $2, 'test proof')`,
        [foundItem.id, claimant.id]
      )
    ).rejects.toThrow(/awaiting drop-off/i)

    // 3. Lost item match does NOT include awaiting-dropoff item
    const lostRes = await apiCall('/api/items', {
      method: 'POST',
      token: claimant.token,
      body: {
        type: 'lost',
        title: `Test Mechanical Keyboard ${runTag}`,
        category: 'Electronics',
        description: 'Lost in Lab 202',
        color: 'Black',
        brand: 'Keychron',
        location: 'Lab 202',
      },
    })
    expect(lostRes.status).toBe(201)
    createdItemIds.push(lostRes.json.data.id)

    const matchBefore = await apiCall(`/api/matches?lostItemId=${lostRes.json.data.id}`, {
      token: claimant.token,
    })
    expect(matchBefore.status).toBe(200)
    expect((matchBefore.json.data || []).some((m) => m.item?.id === foundItem.id)).toBe(false)

    // 4. Member cannot call receive route (403)
    const memberReceive = await apiCall(`/api/staff/dropoffs/${foundItem.id}/receive`, {
      method: 'POST',
      token: claimant.token,
      body: { shelfLocation: 'Shelf Z', hasPhysicalItem: true },
    })
    expect(memberReceive.status).toBe(403)

    // 5. Custodian receives item -> in_stock, FMI-YYYY-NNNNNN receipt, audit, notification, +100 karma
    const rec1 = await apiCall(`/api/staff/dropoffs/${foundItem.id}/receive`, {
      method: 'POST',
      token: custodian.token,
      body: {
        shelfLocation: 'Rack B - 2',
        tagNumber: `TAG-${runTag}-1`,
        conditionNotes: 'Good condition',
        hasPhysicalItem: true,
      },
    })
    expect(rec1.status).toBe(200)
    const receiptId = rec1.json.data.receipt_id
    expect(receiptId).toMatch(/^FMI-\d{4}-\d{6}$/)
    expect(rec1.json.data.points_awarded).toBe(100)
    expect(rec1.json.data.item.status).toBe('in_stock')

    // 6. Idempotent double receive -> same receipt, 0 extra points
    const rec2 = await apiCall(`/api/staff/dropoffs/${foundItem.id}/receive`, {
      method: 'POST',
      token: custodian.token,
      body: {
        shelfLocation: 'Rack B - 2',
        hasPhysicalItem: true,
      },
    })
    expect(rec2.status).toBe(200)
    expect(rec2.json.data.already_received).toBe(true)
    expect(rec2.json.data.receipt_id).toBe(receiptId)
    expect(rec2.json.data.points_awarded).toBe(0)

    // 7. Receipt auth: finder & custodian allowed (200), bystander blocked (403)
    const rFinder = await apiCall(`/api/receipts/${receiptId}`, { token: finder.token })
    expect(rFinder.status).toBe(200)
    expect(rFinder.json.data.receipt_id).toBe(receiptId)

    const rCust = await apiCall(`/api/receipts/${receiptId}`, { token: custodian.token })
    expect(rCust.status).toBe(200)

    const rBystander = await apiCall(`/api/receipts/${receiptId}`, { token: bystander.token })
    expect(rBystander.status).toBe(403)

    // 8. Complete claim -> handover -> +100 more karma = 200 total, returns_count = 1
    const clm = await claimService.submitClaim({
      itemId: foundItem.id,
      claimantId: claimant.id,
      answers: { q1: 'Red escape keycap' },
    })
    expect(clm.success).toBe(true)
    const rev = await claimService.reviewClaim({
      claimId: clm.data.id,
      reviewerId: custodian.id,
      decision: 'approved',
      adminRemarks: 'Verified',
    })
    if (!rev.success) throw new Error(`reviewClaim failed: ${JSON.stringify(rev)}`)
    expect(rev.success).toBe(true)
    const ver = await handoverService.verifyHandoverOtp({
      claimId: clm.data.id,
      otp: rev.data?.otp || rev.data?.handover?.otp,
      custodianId: custodian.id,
    })
    if (!ver.success) throw new Error(`verifyHandoverOtp failed: ${JSON.stringify(ver)}`)
    expect(ver.success).toBe(true)

    const lbRes = await pgClient.query(`select * from public.get_finder_leaderboard('all') where user_id = $1`, [
      finder.id,
    ])
    expect(Number(lbRes.rows[0].points)).toBe(200)
    expect(Number(lbRes.rows[0].returns_count)).toBe(1)
  }, 30000)

  it('blocks self-receive by staff, handles proxy walk-in receive + linking, and hides 14-day expired items', async () => {
    // 1. Self-receive blocked
    const staffItemRes = await apiCall('/api/items', {
      method: 'POST',
      token: custodian.token,
      body: {
        type: 'found',
        title: `Staff Self Item ${runTag}`,
        category: 'Keys',
        description: 'Silver keychain with two keys',
        location: 'Gate 1',
      },
    })
    expect(staffItemRes.status).toBe(201)
    const staffItemId = staffItemRes.json.data.id
    createdItemIds.push(staffItemId)

    const selfRec = await apiCall(`/api/staff/dropoffs/${staffItemId}/receive`, {
      method: 'POST',
      token: custodian.token,
      body: { shelfLocation: 'Rack S', hasPhysicalItem: true },
    })
    expect(selfRec.status).toBe(403)

    // 2. Walk-in proxy receive + later account link (no double count)
    const proxySid = `WALKIN${runTag}`
    const walkin = await apiCall('/api/staff/dropoffs/receive-walkin', {
      method: 'POST',
      token: custodian.token,
      body: {
        studentId: proxySid,
        fullName: 'Walkin Student',
        title: `Walkin Umbrella ${runTag}`,
        category: 'Other',
        description: 'Black umbrella',
        location: 'Admin Lobby',
        shelfLocation: 'Rack W-1',
        tagNumber: `TAG-W-${runTag}`,
        hasPhysicalItem: true,
      },
    })
    if (walkin.status !== 201) {
      throw new Error(`walkin failed (${walkin.status}): ${JSON.stringify(walkin.json)}`)
    }
    expect(walkin.status).toBe(201)
    expect(walkin.json.data.receipt_id).toMatch(/^FMI-\d{4}-\d{6}$/)
    expect(walkin.json.data.points_awarded).toBe(100)
    createdItemIds.push(walkin.json.data.item.id)
    if (walkin.json.data.item.proxy_reporter_id) {
      createdProxyIds.push(walkin.json.data.item.proxy_reporter_id)
    }

    // Link proxy reporter to a newly registered profile -> merges +100 office_receipt karma without double counting
    const linkedUser = await createSignedInUser({
      email: `walkin-linked-${runTag}@demo.local`,
      role: 'member',
      fullName: 'Walkin Student',
      studentId: proxySid,
      phone: '+919000001005',
    })
    await pgClient.query(`select public.link_proxy_reporter_to_profile($1, $2)`, [linkedUser.id, proxySid])
    const lbMerged = await pgClient.query(
      `select * from public.get_finder_leaderboard('all') where user_id = $1`,
      [linkedUser.id]
    )
    expect(Number(lbMerged.rows[0]?.points)).toBe(100)
    expect(Number(lbMerged.rows[0]?.returns_count)).toBe(0)

    // 3. 14-day expired awaiting item is marked expired & hidden from GET /api/items?open=1
    const expItemRes = await apiCall('/api/items', {
      method: 'POST',
      token: finder.token,
      body: {
        type: 'found',
        title: `Expired Bottle ${runTag}`,
        category: 'Bottles',
        description: 'Old water bottle left on track',
        location: 'Track',
      },
    })
    expect(expItemRes.status).toBe(201)
    const expId = expItemRes.json.data.id
    createdItemIds.push(expId)

    await pgClient.query(`update public.items set created_at = now() - interval '15 days' where id = $1`, [expId])
    await pgClient.query(`select public.mark_expired_and_send_dropoff_reminders()`)

    const openList = await apiCall('/api/items?open=1', { token: finder.token })
    expect(openList.status).toBe(200)
    expect((openList.json.data || []).some((it) => it.id === expId)).toBe(false)
  }, 30000)

  it('supports "I found this" linked found reports with privacy, limits, matches, and karma', async () => {
    // 1. Claimant reports a LOST item
    const lostRes = await apiCall('/api/items', {
      method: 'POST',
      token: claimant.token,
      body: {
        type: 'lost',
        title: `Lost Graphing Calculator ${runTag}`,
        category: 'Electronics',
        description: 'Lost TI-84 calculator near Auditorium',
        color: 'Black',
        location: 'Auditorium',
      },
    })
    expect(lostRes.status).toBe(201)
    const lostId = lostRes.json.data.id
    createdItemIds.push(lostId)

    // 2. Owner cannot report finding their own lost item (403)
    const selfFind = await apiCall('/api/items', {
      method: 'POST',
      token: claimant.token,
      body: {
        type: 'found',
        related_lost_item_id: lostId,
        location: 'Auditorium',
        description: 'Found my own calculator on seat 4',
      },
    })
    expect(selfFind.status).toBe(403)

    // 3. Bystander submits "I found this" -> awaiting drop-off, owner notified without finder details
    const foundRes = await apiCall('/api/items', {
      method: 'POST',
      token: bystander.token,
      body: {
        type: 'found',
        related_lost_item_id: lostId,
        location: 'Auditorium Row B',
        date_lost_or_found: new Date().toISOString().slice(0, 10),
        description: 'Black graphing calculator with sticker on back',
        color: 'Black',
        photo_url: 'https://example.com/finder-photo.jpg',
      },
    })
    expect(foundRes.status).toBe(201)
    const linkedFoundId = foundRes.json.data.id
    createdItemIds.push(linkedFoundId)
    expect(foundRes.json.data.status).toBe('reported')
    expect(foundRes.json.data.related_lost_item_id).toBe(lostId)
    expect(foundRes.json.data.dropoff_ref).toMatch(/^DR-[A-Z0-9]{6}$/)

    // Owner notification check (no finder name/phone/ID/photo)
    const notif1 = await apiCall('/api/notifications', { token: claimant.token })
    expect(notif1.status).toBe(200)
    const firstAlert = (notif1.json.data || []).find((n) => n.type === 'found_report_for_lost' && n.item_id === lostId)
    expect(firstAlert).toBeTruthy()
    expect(firstAlert.message).toContain('Someone has reported finding an item that may be yours.')
    expect(firstAlert.message).not.toContain('Dropoff Bystander')
    expect(firstAlert.message).not.toContain('9000001004')
    expect(firstAlert.message).not.toContain(`DBYS-${runTag}`)

    // 4. Duplicate "I found this" by same user on same lost item is blocked (409)
    const dupFind = await apiCall('/api/items', {
      method: 'POST',
      token: bystander.token,
      body: {
        type: 'found',
        related_lost_item_id: lostId,
        location: 'Auditorium Row B',
        description: 'Duplicate report for the same lost calculator',
      },
    })
    expect(dupFind.status).toBe(409)

    // 5. Custodian receives the linked found item -> owner gets 2nd notification + top match + bystander gets +100 karma
    const rec = await apiCall(`/api/staff/dropoffs/${linkedFoundId}/receive`, {
      method: 'POST',
      token: custodian.token,
      body: {
        shelfLocation: 'Rack L - 1',
        tagNumber: `TAG-L-${runTag}`,
        hasPhysicalItem: true,
      },
    })
    expect(rec.status).toBe(200)
    expect(rec.json.data.points_awarded).toBe(100)

    const notif2 = await apiCall('/api/notifications', { token: claimant.token })
    const secondAlert = (notif2.json.data || []).find((n) => n.type === 'linked_item_received' && n.item_id === linkedFoundId)
    expect(secondAlert).toBeTruthy()
    expect(secondAlert.message).toContain(`/claim/${linkedFoundId}`)
    expect(secondAlert.message).not.toContain('Dropoff Bystander')

    const matchesRes = await apiCall(`/api/matches?lostItemId=${lostId}`, { token: claimant.token })
    expect(matchesRes.status).toBe(200)
    const topMatch = matchesRes.json.data?.[0]
    expect(topMatch?.item?.id).toBe(linkedFoundId)
    expect(topMatch?.isDirectLostLink).toBe(true)
    expect(topMatch?.item?.reporter).toBeNull()
    expect(topMatch?.item?.photo_url).toBeNull()

    // 6. User without a phone is blocked with 400 PHONE_REQUIRED on "I found this"
    const { data: noPhoneAuth } = await supabaseAdmin.auth.admin.createUser({
      email: `nophone-found-${runTag}@demo.local`,
      password,
      email_confirm: true,
      user_metadata: { full_name: 'NoPhone Finder', student_id: `NPF-${runTag}` },
    })
    createdUserIds.push(noPhoneAuth.user.id)
    const noPhoneSession = await createSessionViaAdminLink(
      supabaseAdmin,
      anonClient,
      `nophone-found-${runTag}@demo.local`
    )
    const noPhoneFound = await apiCall('/api/items', {
      method: 'POST',
      token: noPhoneSession.access_token,
      body: {
        type: 'found',
        related_lost_item_id: lostId,
        location: 'Auditorium',
        description: 'Found calculator without phone saved',
      },
    })
    expect(noPhoneFound.status).toBe(400)
    expect(noPhoneFound.json.code).toBe('PHONE_REQUIRED')
  }, 30000)
})
