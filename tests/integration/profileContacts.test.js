import crypto from 'node:crypto'
import http from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { app } from '../../server/index.js'
import { connectPgWithSsl } from '../../scripts/db-run.mjs'
import { createSessionViaAdminLink } from '../../scripts/lib/adminSession.mjs'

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

describeDb('Profile Contacts & Phone Privacy (Integration)', () => {
  let server
  let baseUrl
  let pgClient
  let supabaseAdmin
  let anonClient

  const runTag = crypto.randomBytes(4).toString('hex').toUpperCase()
  const password = 'PhoneTestPass!2026'
  const createdUserIds = []
  const createdItemIds = []

  let memberWithPhone
  let memberNoPhone
  let custodian

  async function createSignedInUser({ email, role = 'member', fullName, phone = null }) {
    const { data: created, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName, ...(phone ? { phone } : {}) },
    })
    if (error || !created?.user) {
      throw new Error(`createUser failed for ${email}: ${error?.message}`)
    }
    const uid = created.user.id
    createdUserIds.push(uid)

    if (role !== 'member') {
      await pgClient.query('update public.profiles set role = $1 where id = $2', [role, uid])
    }

    const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    const session = await createSessionViaAdminLink(supabaseAdmin, client, email)
    await client.auth.setSession({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    })
    return { id: uid, email, token: session.access_token, client }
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
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    baseUrl = `http://127.0.0.1:${server.address().port}/api`

    memberWithPhone = await createSignedInUser({
      email: `ph_m1_${runTag}@test.local`,
      fullName: 'Phone Member 1',
      phone: '9000000801',
    })
    memberNoPhone = await createSignedInUser({
      email: `ph_m2_${runTag}@test.local`,
      fullName: 'Phone Member 2',
    })
    custodian = await createSignedInUser({
      email: `ph_cust_${runTag}@test.local`,
      role: 'custodian',
      fullName: 'Phone Custodian',
      phone: '+919000000802',
    })
  }, 25000)

  afterAll(async () => {
    try {
      if (createdItemIds.length > 0) {
        await pgClient.query('delete from public.items where id = any($1::uuid[])', [createdItemIds])
      }
      for (const uid of createdUserIds) {
        await pgClient.query('delete from public.profile_contacts where user_id = $1', [uid])
        await supabaseAdmin.auth.admin.deleteUser(uid).catch(() => {})
      }
    } finally {
      if (pgClient) await pgClient.end()
      if (server) await new Promise((r) => server.close(r))
    }
  }, 25000)

  it('enforces RLS: member cannot read another user profile_contacts and anon cannot read', async () => {
    const own = await memberWithPhone.client.from('profile_contacts').select('phone').eq('user_id', memberWithPhone.id)
    expect(own.error).toBeNull()
    expect(own.data[0].phone).toBe('+919000000801')

    const other = await memberNoPhone.client.from('profile_contacts').select('phone').eq('user_id', memberWithPhone.id)
    expect(other.data || []).toEqual([])

    const anonRead = await anonClient.from('profile_contacts').select('*')
    expect(anonRead.error).toBeTruthy()
  })

  it('rejects invalid phone in DB and normalizes valid Indian mobile', async () => {
    const badInsert = await pgClient
      .query('insert into public.profile_contacts (user_id, phone) values ($1, $2)', [memberNoPhone.id, '12345'])
      .then(() => ({ ok: true }))
      .catch((e) => ({ ok: false, msg: e.message }))
    expect(badInsert.ok).toBe(false)

    const badPrefix = await pgClient
      .query('insert into public.profile_contacts (user_id, phone) values ($1, $2)', [memberNoPhone.id, '+915123456789'])
      .then(() => ({ ok: true }))
      .catch((e) => ({ ok: false, msg: e.message }))
    expect(badPrefix.ok).toBe(false)
  })

  it('blocks claim and report with 400 PHONE_REQUIRED when user has no phone', async () => {
    const { data: foundItem, error: fErr } = await supabaseAdmin
      .from('items')
      .insert({
        type: 'found',
        category: 'Other',
        title: `Phone Gate Test ${runTag}`,
        description: 'Testing PHONE_REQUIRED gate on claims and reports',
        location: 'Desk',
        status: 'in_custody',
        created_by: memberWithPhone.id,
      })
      .select('id')
      .single()
    expect(fErr).toBeNull()
    createdItemIds.push(foundItem.id)

    const claimBlocked = await apiCall('/claims', {
      method: 'POST',
      token: memberNoPhone.token,
      body: { itemId: foundItem.id, answers: { q_1: 'test' } },
    })
    expect(claimBlocked.status).toBe(400)
    expect(claimBlocked.json.code).toBe('PHONE_REQUIRED')

    const reportBlocked = await apiCall('/items', {
      method: 'POST',
      token: memberNoPhone.token,
      body: {
        type: 'lost',
        category: 'Other',
        title: 'Lost item without phone',
        description: 'Should be blocked with PHONE_REQUIRED',
        location: 'Library',
      },
    })
    expect(reportBlocked.status).toBe(400)
    expect(reportBlocked.json.code).toBe('PHONE_REQUIRED')
  })

  it('staff contact route returns phone and writes PHONE_VIEWED audit without phone number; member gets 403', async () => {
    const memberDenied = await apiCall(`/staff/users/${memberWithPhone.id}/contact`, {
      token: memberNoPhone.token,
    })
    expect(memberDenied.status).toBe(403)

    const staffOk = await apiCall(`/staff/users/${memberWithPhone.id}/contact`, {
      token: custodian.token,
    })
    expect(staffOk.status).toBe(200)
    expect(staffOk.json.data.phone).toBe('+919000000801')

    const audit = await pgClient.query(
      "select action, actor_id, entity_id, details from public.audit_logs where action = 'PHONE_VIEWED' and entity_id = $1 order by created_at desc limit 1",
      [memberWithPhone.id]
    )
    expect(audit.rows.length).toBe(1)
    expect(audit.rows[0].actor_id).toBe(custodian.id)
    expect(JSON.stringify(audit.rows[0].details)).not.toContain('9000000801')
  })

  it('PUT /api/profile/contact updates phone and writes PHONE_CHANGED audit without phone number', async () => {
    const putRes = await apiCall('/profile/contact', {
      method: 'PUT',
      token: memberNoPhone.token,
      body: { phone: '9000000809' },
    })
    expect(putRes.status).toBe(200)
    expect(putRes.json.data.phone).toBe('+919000000809')

    const audit = await pgClient.query(
      "select action, actor_id, details from public.audit_logs where action = 'PHONE_CHANGED' and entity_id = $1 order by created_at desc limit 1",
      [memberNoPhone.id]
    )
    expect(audit.rows.length).toBe(1)
    expect(JSON.stringify(audit.rows[0].details)).not.toContain('9000000809')
  })
})
