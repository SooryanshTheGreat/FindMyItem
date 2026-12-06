import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import pg from 'pg'
import sharp from 'sharp'
import { app } from '../../server/index.js'
import { createSessionViaAdminLink } from '../../scripts/lib/adminSession.mjs'

const RUN_DB = process.env.REQUIRE_DB === '1' && Boolean(process.env.DATABASE_URL)

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

const describePhoto = RUN_DB ? describe : describe.skip

describePhoto('Server-Side Found-Item Photo Privacy & Sharp Pipeline (Real Files)', () => {
  let srv
  let apiBase
  let supabaseAdmin
  let supabaseAnon
  let pool
  const createdUserIds = []
  const createdItemIds = []

  beforeAll(async () => {
    supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    supabaseAnon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
    })
    await new Promise((resolve) => {
      srv = app.listen(0, '127.0.0.1', () => {
        apiBase = `http://127.0.0.1:${srv.address().port}/api`
        resolve()
      })
    })
  }, 30000)

  afterAll(async () => {
    for (const itemId of createdItemIds) {
      try {
        await supabaseAdmin.from('items').update({ active_claim_id: null }).eq('id', itemId)
        await supabaseAdmin.from('handovers').delete().eq('item_id', itemId)
        await supabaseAdmin.from('claims').delete().eq('item_id', itemId)
        await supabaseAdmin.from('items').delete().eq('id', itemId)
      } catch {
        // ignore cleanup errors
      }
    }
    for (const uid of createdUserIds) {
      try {
        await supabaseAdmin.auth.admin.deleteUser(uid)
      } catch {
        // ignore cleanup errors
      }
    }
    if (pool) await pool.end()
    if (srv) await new Promise((resolve) => srv.close(resolve))
  }, 30000)

  async function createUserAndToken(role, prefix) {
    const email = `photo.${prefix}.${crypto.randomBytes(4).toString('hex')}@demo.local`
    const password = `Ph0to!${crypto.randomBytes(6).toString('hex')}`
    const { data: created, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: `Photo ${prefix}`, phone: '+919000000903' },
    })
    if (error) throw error
    const uid = created.user.id
    createdUserIds.push(uid)
    await supabaseAdmin
      .from('profiles')
      .upsert({ id: uid, email, full_name: `Photo ${prefix}`, role }, { onConflict: 'id' })

    const session = await createSessionViaAdminLink(supabaseAdmin, supabaseAnon, email)
    return { id: uid, token: session.access_token }
  }

  it('enforces 24px blurred preview (<2KB), blocks originals/anon/pending, and reveals 60s signed URL on approve', async () => {
    const reporter = await createUserAndToken('member', 'reporter')
    const claimant = await createUserAndToken('member', 'claimant')
    const bystander = await createUserAndToken('member', 'bystander')
    const admin = await createUserAndToken('admin', 'admin')

    // (b) High-contrast "SECRET 492" PNG
    const svg = `<svg width="640" height="360" xmlns="http://www.w3.org/2000/svg">
      <rect width="640" height="360" fill="#ffffff"/>
      <text x="40" y="220" font-family="Arial, sans-serif" font-size="96" font-weight="bold" fill="#000000">SECRET 492</text>
    </svg>`
    const secretPng = await sharp(Buffer.from(svg)).png().toBuffer()

    // Upload via authenticated endpoint
    const upRes = await fetch(`${apiBase}/uploads/item-photo?type=found`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${reporter.token}`,
        'Content-Type': 'image/png',
      },
      body: secretPng,
    })
    const upJson = await upRes.json()
    expect(upRes.status).toBe(201)
    expect(upJson.data?.photoUrl).toContain('/found-item-previews/')
    expect(upJson.data?.originalPhotoPath).toMatch(/^originals\/[0-9a-f-]+\.png$/)

    // Insert found item with preview + private original_photo_path
    const { data: item, error: insErr } = await supabaseAdmin
      .from('items')
      .insert({
        type: 'found',
        category: 'Other',
        title: 'Secret Note Card Photo QA',
        description: 'Found note card with hidden code for photo privacy test.',
        color: 'White',
        location: 'Library',
        status: 'in_stock',
        created_by: reporter.id,
        custodian_id: admin.id,
        photo_url: upJson.data.photoUrl,
        original_photo_path: upJson.data.originalPhotoPath,
        hidden_details: JSON.stringify([{ id: 'q_1', question: 'Code?', answer: 'SECRET 492' }]),
      })
      .select('id, photo_url, original_photo_path')
      .single()
    if (insErr) throw insErr
    createdItemIds.push(item.id)

    // (a) Fetch stored preview as non-owner MEMBER -> width/height <= 24 and size < 2 KB
    const previewRes = await fetch(item.photo_url)
    expect(previewRes.status).toBe(200)
    const previewBuf = Buffer.from(await previewRes.arrayBuffer())
    const previewMeta = await sharp(previewBuf).metadata()
    expect(previewMeta.width).toBeLessThanOrEqual(24)
    expect(previewMeta.height).toBeLessThanOrEqual(24)
    expect(previewBuf.length).toBeLessThan(2048)

    // Save upscaled preview screenshot to artifacts scratch folder
    const scratchDir = path.join(
      'C:',
      'Users',
      'Sooryansh',
      '.gemini',
      'antigravity',
      'brain',
      '601b236a-a4b1-4eff-8698-534448adfade',
      'scratch'
    )
    fs.mkdirSync(scratchDir, { recursive: true })
    const upscaledPath = path.join(scratchDir, 'found-preview-upscaled.png')
    await sharp(previewBuf).resize(480, 270, { kernel: 'cubic' }).png().toFile(upscaledPath)
    expect(fs.existsSync(upscaledPath)).toBe(true)

    // (c) MEMBER and ANON cannot read found-item-originals bucket or original_photo_path
    const anonBucketRes = await fetch(
      `${SUPABASE_URL}/storage/v1/object/found-item-originals/${item.original_photo_path}`,
      { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` } }
    )
    expect([400, 401, 403, 404]).toContain(anonBucketRes.status)

    const memberBucketRes = await fetch(
      `${SUPABASE_URL}/storage/v1/object/authenticated/found-item-originals/${item.original_photo_path}`,
      { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${bystander.token}` } }
    )
    expect([400, 401, 403, 404]).toContain(memberBucketRes.status)

    const conn = await pool.connect()
    try {
      await conn.query('BEGIN')
      await conn.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ sub: bystander.id, role: 'authenticated' }),
      ])
      await conn.query('SET LOCAL ROLE authenticated')
      await expect(
        conn.query(`SELECT original_photo_path FROM public.items WHERE id = $1`, [item.id])
      ).rejects.toMatchObject({ code: '42501' })
      await conn.query('ROLLBACK')
    } finally {
      conn.release()
    }

    // (d) Bystander gets 403; PENDING claimant gets 403; APPROVED claimant gets 200 + Cache-Control: no-store, private
    const bystanderPhotoRes = await fetch(`${apiBase}/items/${item.id}/photo`, {
      headers: { Authorization: `Bearer ${bystander.token}` },
    })
    expect(bystanderPhotoRes.status).toBe(403)

    const claimRes = await fetch(`${apiBase}/claims`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${claimant.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId: item.id, answers: { q_1: 'SECRET 492' } }),
    })
    const claimJson = await claimRes.json()
    expect(claimRes.status).toBe(201)

    const pendingPhotoRes = await fetch(`${apiBase}/items/${item.id}/photo`, {
      headers: { Authorization: `Bearer ${claimant.token}` },
    })
    expect(pendingPhotoRes.status).toBe(403)

    const approveRes = await fetch(`${apiBase}/admin/claims/${claimJson.data.id}/review`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'approve', reason: 'Verified' }),
    })
    expect(approveRes.status).toBe(200)

    const approvedPhotoRes = await fetch(`${apiBase}/items/${item.id}/photo`, {
      headers: { Authorization: `Bearer ${claimant.token}` },
    })
    expect(approvedPhotoRes.status).toBe(200)
    expect(approvedPhotoRes.headers.get('cache-control')).toContain('no-store')
    expect(approvedPhotoRes.headers.get('cache-control')).toContain('private')
    const approvedPhotoJson = await approvedPhotoRes.json()
    expect(approvedPhotoJson.data?.signedUrl).toContain('token=')

    const origFetch = await fetch(approvedPhotoJson.data.signedUrl)
    expect(origFetch.status).toBe(200)
    const origMeta = await sharp(Buffer.from(await origFetch.arrayBuffer())).metadata()
    expect(origMeta.width).toBe(640)
    expect(origMeta.height).toBe(360)
  }, 60000)
})
