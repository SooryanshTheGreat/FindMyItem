import crypto from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import pg from 'pg'
import { loadSslCaCert } from '../../scripts/db-run.mjs'

const DATABASE_URL = process.env.DATABASE_URL
const describeDb = DATABASE_URL ? describe : describe.skip

async function createSslAwarePool() {
  let host
  try {
    host = new URL(DATABASE_URL).hostname
  } catch {
    host = ''
  }
  const isLocal = /^(localhost|127\.0\.0\.1|::1)$/i.test(host)
  if (isLocal) {
    return new pg.Pool({ connectionString: DATABASE_URL, max: 5, ssl: false })
  }
  const ca = loadSslCaCert()
  const strictSsl = ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true }
  const probe = new pg.Client({ connectionString: DATABASE_URL, ssl: strictSsl })
  try {
    await probe.connect()
    await probe.end()
    return new pg.Pool({ connectionString: DATABASE_URL, max: 5, ssl: strictSsl })
  } catch {
    try {
      await probe.end()
    } catch {
      // ignore
    }
    return new pg.Pool({ connectionString: DATABASE_URL, max: 5, ssl: { rejectUnauthorized: false } })
  }
}

async function runAsUser(pool, userId, fn) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(`SET LOCAL ROLE authenticated`)
    await client.query(
      `SELECT set_config('request.jwt.claims', $1, true)`,
      [JSON.stringify({ sub: userId, role: 'authenticated' })]
    )
    const res = await fn(client)
    await client.query('COMMIT')
    return res
  } catch (err) {
    try {
      await client.query('ROLLBACK')
    } catch {
      // ignore
    }
    throw err
  } finally {
    client.release()
  }
}

describeDb('Photo Privacy & Controlled Reveal Integration Tests', () => {
  let pool
  let finderId
  let claimantId
  let adminId
  let itemId
  let claimId

  beforeAll(async () => {
    pool = await createSslAwarePool()
    const runTag = crypto.randomBytes(4).toString('hex')
    finderId = crypto.randomUUID()
    claimantId = crypto.randomUUID()
    adminId = crypto.randomUUID()

    const users = [
      { id: finderId, email: `pr_finder_${runTag}@demo.local`, name: 'Finder PR', role: 'member' },
      { id: claimantId, email: `pr_claim_${runTag}@demo.local`, name: 'Claimant PR', role: 'member' },
      { id: adminId, email: `pr_admin_${runTag}@demo.local`, name: 'Admin PR', role: 'admin' },
    ]

    for (const u of users) {
      await pool.query(
        `INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, aud, role)
         VALUES ($1, $2, 'test-hash', now(), $3::jsonb, 'authenticated', 'authenticated')`,
        [u.id, u.email, JSON.stringify({ full_name: u.name })]
      )
      await pool.query(`UPDATE public.profiles SET role = $2 WHERE id = $1`, [u.id, u.role])
    }

    const itemRes = await pool.query(
      `INSERT INTO public.items (type, category, title, location, created_by, status, original_photo_path)
       VALUES ('found', 'Electronics', 'PR Test Camera', 'Library', $1, 'in_custody', $2)
       RETURNING id`,
      [finderId, `${finderId}/found/camera.jpg`]
    )
    itemId = itemRes.rows[0].id

    const claimRes = await pool.query(
      `INSERT INTO public.claims (item_id, claimant_id, claim_status, verification_notes)
       VALUES ($1, $2, 'pending', '[{"question":"Serial?","answer":"1234"}]')
       RETURNING id`,
      [itemId, claimantId]
    )
    claimId = claimRes.rows[0].id
  }, 30000)

  afterAll(async () => {
    if (!pool) return
    try {
      await pool.query(`DELETE FROM public.photo_reveals WHERE claim_id = $1`, [claimId])
      await pool.query(`DELETE FROM public.handovers WHERE claim_id = $1`, [claimId])
      await pool.query(`DELETE FROM public.claims WHERE id = $1`, [claimId])
      await pool.query(`DELETE FROM public.items WHERE id = $1`, [itemId])
      for (const uid of [finderId, claimantId, adminId]) {
        if (uid) {
          await pool.query(`DELETE FROM public.profiles WHERE id = $1`, [uid])
          await pool.query(`DELETE FROM auth.users WHERE id = $1`, [uid])
        }
      }
    } finally {
      await pool.end()
    }
  })

  it('(a) claimant with no reveal cannot access original found photo', async () => {
    const res = await pool.query(
      `SELECT public.can_view_original_item_photo($1, $2) AS allowed`,
      [itemId, claimantId]
    )
    expect(res.rows[0].allowed).toBe(false)
  })

  it('(d) a member cannot call reveal_photo_to_claimant', async () => {
    await expect(
      runAsUser(pool, claimantId, (c) =>
        c.query(`SELECT public.reveal_photo_to_claimant($1, 80)`, [claimId])
      )
    ).rejects.toThrow(/unauthorized/i)
  })

  it('(b) with an active reveal claimant can view original photo, and (e) approval is blocked until confirmed', async () => {
    const revealRes = await runAsUser(pool, adminId, (c) =>
      c.query(`SELECT public.reveal_photo_to_claimant($1, 80) AS reveal`, [claimId])
    )
    expect(revealRes.rows[0].reveal.claimant_response).toBe('pending')

    const allowedRes = await pool.query(
      `SELECT public.can_view_original_item_photo($1, $2) AS allowed`,
      [itemId, claimantId]
    )
    expect(allowedRes.rows[0].allowed).toBe(true)

    await expect(
      runAsUser(pool, adminId, (c) =>
        c.query(
          `SELECT public.approve_claim_atomically($1, $2, 'ok', 'hash123', now() + interval '1 hour', 80, true, 2)`,
          [claimId, adminId]
        )
      )
    ).rejects.toThrow(/confirms the revealed photo/i)
  })

  it('(c) after expiry claimant cannot view original photo', async () => {
    await pool.query(
      `UPDATE public.photo_reveals SET expires_at = now() - interval '1 minute' WHERE claim_id = $1`,
      [claimId]
    )
    const allowedRes = await pool.query(
      `SELECT public.can_view_original_item_photo($1, $2) AS allowed`,
      [itemId, claimantId]
    )
    expect(allowedRes.rows[0].allowed).toBe(false)
  })

  it('(e) once claimant confirms an active reveal, approval succeeds', async () => {
    await pool.query(
      `UPDATE public.photo_reveals SET expires_at = now() + interval '24 hours' WHERE claim_id = $1`,
      [claimId]
    )
    const respRes = await runAsUser(pool, claimantId, (c) =>
      c.query(`SELECT public.respond_to_photo_reveal($1, true) AS reveal`, [claimId])
    )
    expect(respRes.rows[0].reveal.claimant_response).toBe('confirmed')

    const approveRes = await runAsUser(pool, adminId, (c) =>
      c.query(
        `SELECT public.approve_claim_atomically($1, $2, 'verified', 'hash123', now() + interval '1 hour', 80, true, 2) AS res`,
        [claimId, adminId]
      )
    )
    expect(approveRes.rows[0].res.claim.claim_status).toBe('approved')
  })
})
