import crypto from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import pg from 'pg'
import { loadSslCaCert } from '../../scripts/db-run.mjs'

const DATABASE_URL = process.env.DATABASE_URL
const REQUIRE_DB = process.env.REQUIRE_DB === '1'
const HAS_DB = Boolean(DATABASE_URL)

if (REQUIRE_DB && !HAS_DB) {
  throw new Error('REQUIRE_DB=1 is set, but DATABASE_URL is missing.')
}

const describeDb = HAS_DB ? describe : describe.skip

const PEPPER =
  process.env.HANDOVER_OTP_PEPPER ||
  'integration-test-pepper-at-least-32-chars-long-001'

function hmacOtp(otp) {
  return crypto.createHmac('sha256', PEPPER).update(otp, 'utf8').digest('hex')
}

async function createSslAwarePool() {
  let host
  try {
    host = new URL(DATABASE_URL).hostname
  } catch {
    host = ''
  }
  const isLocal = /^(localhost|127\.0\.0\.1|::1)$/i.test(host)
  if (isLocal) {
    return { pool: new pg.Pool({ connectionString: DATABASE_URL, max: 10, ssl: false }), sslOpt: false }
  }

  const ca = loadSslCaCert()
  const strictSsl = ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true }
  const probe = new pg.Client({ connectionString: DATABASE_URL, ssl: strictSsl })
  try {
    await probe.connect()
    await probe.end()
    return {
      pool: new pg.Pool({ connectionString: DATABASE_URL, max: 10, ssl: strictSsl }),
      sslOpt: strictSsl,
    }
  } catch (err) {
    try {
      await probe.end()
    } catch {
      // ignore cleanup
    }
    const tlsErrCodes = new Set([
      'SELF_SIGNED_CERT_IN_CHAIN',
      'DEPTH_ZERO_SELF_SIGNED_CERT',
      'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      'CERT_UNTRUSTED',
    ])
    if (tlsErrCodes.has(err?.code) && !ca) {
      console.warn('[integration-tls] WARNING (TEST-ONLY): Strict TLS failed and DATABASE_SSL_CA is unset; using rejectUnauthorized: false.')
      const devSsl = { rejectUnauthorized: false }
      return { pool: new pg.Pool({ connectionString: DATABASE_URL, max: 10, ssl: devSsl }), sslOpt: devSsl }
    }
    throw err
  }
}

describeDb('Member 3 Real PostgreSQL Integration, Concurrency & Privilege Tests', () => {
  /** @type {pg.Pool} */
  let pool
  let sslOpt

  beforeAll(async () => {
    const created = await createSslAwarePool()
    pool = created.pool
    sslOpt = created.sslOpt
  })

  afterAll(async () => {
    if (pool) await pool.end()
  })

  async function seedFixture({ itemStatus = 'in_stock' } = {}) {
    const runTag = crypto.randomUUID().slice(0, 8)
    const ids = {
      member1: crypto.randomUUID(),
      member2: crypto.randomUUID(),
      custodian: crypto.randomUUID(),
      admin: crypto.randomUUID(),
      item: crypto.randomUUID(),
    }

    await pool.query(
      `INSERT INTO auth.users (id, email)
       VALUES ($1, $5), ($2, $6), ($3, $7), ($4, $8)`,
      [
        ids.member1,
        ids.member2,
        ids.custodian,
        ids.admin,
        `m1_${runTag}@test.local`,
        `m2_${runTag}@test.local`,
        `cust_${runTag}@test.local`,
        `adm_${runTag}@test.local`,
      ]
    )

    await pool.query(
      `INSERT INTO public.profile_contacts (user_id, phone)
       VALUES ($1, '+919000000701'),
              ($2, '+919000000702'),
              ($3, '+919000000703'),
              ($4, '+919000000704')
       ON CONFLICT (user_id) DO NOTHING`,
      [ids.member1, ids.member2, ids.custodian, ids.admin]
    )

    await pool.query(
      `INSERT INTO public.profiles (id, full_name, email, role)
       VALUES ($1, 'M1', $5, 'member'),
              ($2, 'M2', $6, 'member'),
              ($3, 'Cust', $7, 'custodian'),
              ($4, 'Adm', $8, 'admin')
       ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role`,
      [
        ids.member1,
        ids.member2,
        ids.custodian,
        ids.admin,
        `m1_${runTag}@test.local`,
        `m2_${runTag}@test.local`,
        `cust_${runTag}@test.local`,
        `adm_${runTag}@test.local`,
      ]
    )

    await pool.query(
      `INSERT INTO public.profile_contacts (user_id, phone)
       VALUES ($1, '+919000000701'),
              ($2, '+919000000702'),
              ($3, '+919000000703'),
              ($4, '+919000000704')
       ON CONFLICT (user_id) DO NOTHING`,
      [ids.member1, ids.member2, ids.custodian, ids.admin]
    )

    await pool.query(
      `INSERT INTO public.items (id, type, category, title, status, created_by, custodian_id, hidden_details)
       VALUES ($1, 'found', 'Phone', $2, $3, $4, $4, 'orange cat')`,
      [ids.item, `Fixture Item ${runTag}`, itemStatus, ids.custodian]
    )

    return ids
  }

  async function openSeparateConnection() {
    const conn = new pg.Client({ connectionString: DATABASE_URL, ssl: sslOpt })
    await conn.connect()
    return conn
  }

  async function resetSessionState(conn) {
    await conn.query('ROLLBACK').catch(() => {})
    await conn.query('RESET ROLE').catch(() => {})
    await conn.query(`SELECT set_config('request.jwt.claims', '', true)`).catch(() => {})
  }

  it('4a. 5 parallel wrong OTPs give failed_attempts == 3, handover void/locked, claim admin_review, and persist', async () => {
    const ids = await seedFixture()
    const claimId = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, claim_status, verification_notes)
         VALUES ($1, $2, 'pending', 'orange cat') RETURNING id`,
        [ids.item, ids.member1]
      )
    ).rows[0].id

    await pool.query(
      `SELECT public.approve_claim_atomically($1, $2, 'ok', $3, NOW() + INTERVAL '24 hours', 100, true, 1)`,
      [claimId, ids.custodian, hmacOtp('123456')]
    )

    const badHash = hmacOtp('999999')
    const results = await Promise.all(
      Array.from({ length: 5 }, async () => {
        const c = await openSeparateConnection()
        try {
          await c.query('BEGIN')
          const res = await c.query(
            `SELECT public.verify_handover_otp_atomically($1, $2, $3, true, '') AS res`,
            [claimId, ids.custodian, badHash]
          )
          await c.query('COMMIT')
          return res.rows[0].res
        } catch (err) {
          await c.query('ROLLBACK').catch(() => {})
          throw err
        } finally {
          await resetSessionState(c)
          await c.end()
        }
      })
    )

    expect(results.some((r) => r.status === 'LOCKED')).toBe(true)

    const hRow = await pool.query(
      `SELECT failed_attempts, is_locked, handover_status FROM public.handovers WHERE claim_id = $1 AND is_locked = true`,
      [claimId]
    )
    expect(hRow.rows[0].failed_attempts).toBe(3)
    expect(hRow.rows[0].is_locked).toBe(true)
    expect(hRow.rows[0].handover_status).toBe('pending')

    const cRow = await pool.query(`SELECT claim_status FROM public.claims WHERE id = $1`, [claimId])
    expect(cRow.rows[0].claim_status).toBe('admin_review')
  })

  it('4b. parallel approval of two competing claims gives exactly one approved', async () => {
    const ids = await seedFixture()
    const c1 = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, claim_status, verification_notes) VALUES ($1, $2, 'pending', 'a') RETURNING id`,
        [ids.item, ids.member1]
      )
    ).rows[0].id
    const c2 = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, claim_status, verification_notes) VALUES ($1, $2, 'pending', 'b') RETURNING id`,
        [ids.item, ids.member2]
      )
    ).rows[0].id

    const outcomes = await Promise.allSettled(
      [c1, c2].map(async (cid) => {
        const conn = await openSeparateConnection()
        try {
          await conn.query('BEGIN')
          const res = await conn.query(
            `SELECT public.approve_claim_atomically($1, $2, 'ok', $3, NOW() + INTERVAL '24 hours', 90, true, 1)`,
            [cid, ids.custodian, hmacOtp('654321')]
          )
          await conn.query('COMMIT')
          return res
        } catch (err) {
          await conn.query('ROLLBACK').catch(() => {})
          throw err
        } finally {
          await resetSessionState(conn)
          await conn.end()
        }
      })
    )

    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1)

    const approvedCount = await pool.query(
      `SELECT COUNT(*)::INT AS cnt FROM public.claims WHERE item_id = $1 AND claim_status = 'approved'`,
      [ids.item]
    )
    expect(approvedCount.rows[0].cnt).toBe(1)
  })

  it('4c. parallel duplicate claim inserts by the same user give one success and rest 23505 (DUPLICATE_CLAIM)', async () => {
    const ids = await seedFixture()
    const outcomes = await Promise.allSettled(
      Array.from({ length: 4 }, async () => {
        const conn = await openSeparateConnection()
        try {
          await conn.query('BEGIN')
          const res = await conn.query(
            `INSERT INTO public.claims (item_id, claimant_id, claim_status, verification_notes) VALUES ($1, $2, 'pending', 'dup') RETURNING id`,
            [ids.item, ids.member1]
          )
          await conn.query('COMMIT')
          return res
        } catch (err) {
          await conn.query('ROLLBACK').catch(() => {})
          throw err
        } finally {
          await resetSessionState(conn)
          await conn.end()
        }
      })
    )

    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1)
    expect(
      outcomes.filter((o) => o.status === 'rejected' && o.reason?.code === '23505')
    ).toHaveLength(3)
  })

  it('4d-1. admin_review resolution via REISSUE_OTP re-approves claim and completes handover', async () => {
    const ids = await seedFixture()
    const claimId = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, claim_status, verification_notes) VALUES ($1, $2, 'pending', 'orange') RETURNING id`,
        [ids.item, ids.member1]
      )
    ).rows[0].id

    await pool.query(
      `SELECT public.approve_claim_atomically($1, $2, 'ok', $3, NOW() + INTERVAL '24 hours', 90, true, 1)`,
      [claimId, ids.custodian, hmacOtp('111111')]
    )
    for (let i = 0; i < 3; i += 1) {
      await pool.query(
        `SELECT public.verify_handover_otp_atomically($1, $2, $3, true, '')`,
        [claimId, ids.custodian, hmacOtp('000000')]
      )
    }

    const reissuedHash = hmacOtp('222222')
    const res = await pool.query(
      `SELECT public.resolve_admin_review_claim($1, $2, 'REISSUE_OTP', 'Verified at desk', $3, NOW() + INTERVAL '24 hours', 1) AS res`,
      [claimId, ids.admin, reissuedHash]
    )
    expect(res.rows[0].res.claim.claim_status).toBe('approved')

    const verified = await pool.query(
      `SELECT public.verify_handover_otp_atomically($1, $2, $3, true, 'Released') AS res`,
      [claimId, ids.custodian, reissuedHash]
    )
    expect(verified.rows[0].res.status).toBe('VERIFIED')
    expect(verified.rows[0].res.item.status).toBe('returned')
  })

  it('4d-2. admin_review resolution via REJECT_AND_RELEASE returns the item to in_stock', async () => {
    const ids = await seedFixture()
    const claimId = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, claim_status, verification_notes) VALUES ($1, $2, 'pending', 'orange') RETURNING id`,
        [ids.item, ids.member1]
      )
    ).rows[0].id

    await pool.query(
      `SELECT public.approve_claim_atomically($1, $2, 'ok', $3, NOW() + INTERVAL '24 hours', 90, true, 1)`,
      [claimId, ids.custodian, hmacOtp('111111')]
    )
    for (let i = 0; i < 3; i += 1) {
      await pool.query(
        `SELECT public.verify_handover_otp_atomically($1, $2, $3, true, '')`,
        [claimId, ids.custodian, hmacOtp('000000')]
      )
    }

    const res = await pool.query(
      `SELECT public.resolve_admin_review_claim($1, $2, 'REJECT_AND_RELEASE', 'Impostor rejected', NULL, NULL, 1) AS res`,
      [claimId, ids.admin]
    )
    expect(res.rows[0].res.claim.claim_status).toBe('rejected')
    expect(res.rows[0].res.item.status).toBe('in_stock')
    expect(res.rows[0].res.item.active_claim_id).toBeNull()
  })

  it('4e-1. expire_stale_handovers marks claim expired and restores item to in_stock when active_claim_id matches', async () => {
    const ids = await seedFixture()
    const claimId = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, claim_status, verification_notes) VALUES ($1, $2, 'pending', 'orange') RETURNING id`,
        [ids.item, ids.member1]
      )
    ).rows[0].id

    await pool.query(
      `SELECT public.approve_claim_atomically($1, $2, 'ok', $3, NOW() - INTERVAL '1 hour', 90, true, 1)`,
      [claimId, ids.custodian, hmacOtp('123456')]
    )

    await pool.query(`SELECT public.expire_stale_handovers(NULL)`)

    const claimAfter = await pool.query(`SELECT claim_status FROM public.claims WHERE id = $1`, [claimId])
    const itemAfter = await pool.query(`SELECT status, active_claim_id FROM public.items WHERE id = $1`, [ids.item])
    expect(claimAfter.rows[0].claim_status).toBe('expired')
    expect(itemAfter.rows[0].status).toBe('in_stock')
    expect(itemAfter.rows[0].active_claim_id).toBeNull()
  })

  it('4e-2. expire_stale_handovers does NOT overwrite items moved to disposed, transferred, or returned', async () => {
    for (const movedStatus of ['disposed', 'transferred', 'returned']) {
      const ids = await seedFixture()
      const claimId = (
        await pool.query(
          `INSERT INTO public.claims (item_id, claimant_id, claim_status, verification_notes) VALUES ($1, $2, 'pending', 'orange') RETURNING id`,
          [ids.item, ids.member1]
        )
      ).rows[0].id

      await pool.query(
        `SELECT public.approve_claim_atomically($1, $2, 'ok', $3, NOW() - INTERVAL '1 hour', 90, true, 1)`,
        [claimId, ids.custodian, hmacOtp('123456')]
      )

      await pool.query(`UPDATE public.items SET status = $2::public.item_status WHERE id = $1`, [
        ids.item,
        movedStatus,
      ])

      await pool.query(`SELECT public.expire_stale_handovers(NULL)`)

      const itemAfter = await pool.query(`SELECT status FROM public.items WHERE id = $1`, [ids.item])
      expect(itemAfter.rows[0].status).toBe(movedStatus)
    }
  })

  it('4f. invalid inventory status transitions (e.g. disposed -> in_stock) are rejected', async () => {
    const ids = await seedFixture({ itemStatus: 'disposed' })
    await expect(
      pool.query(
        `SELECT public.update_inventory_status_atomically($1, 'in_stock'::public.item_status, $2, 'Bad', NULL)`,
        [ids.item, ids.admin]
      )
    ).rejects.toThrow(/Invalid status transition/)
  })

  it('5a. SECURITY DEFINER function EXECUTE privileges: false for anon, true for service_role, no PUBLIC in proacl', async () => {
    const privRes = await pool.query(`
      SELECT p.proname,
             has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
             has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_exec,
             COALESCE(array_to_string(p.proacl, ','), '') AS proacl_str
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname IN (
          'approve_claim_atomically',
          'resolve_admin_review_claim',
          'issue_handover_otp_atomically',
          'verify_handover_otp_atomically',
          'update_inventory_status_atomically',
          'expire_stale_handovers'
        )
    `)
    expect(privRes.rows).toHaveLength(6)
    for (const row of privRes.rows) {
      expect(row.anon_exec).toBe(false)
      expect(row.service_exec).toBe(true)
      if (row.proname === 'expire_stale_handovers') {
        expect(row.auth_exec).toBe(false)
      }
      expect(row.proacl_str.split(',').some((entry) => entry.startsWith('='))).toBe(false)
    }
  })

  it('5b. sensitive lookup/attempt tables are denied to anon/authenticated and items_public_view omits hidden_details', async () => {
    const privs = await pool.query(`
      SELECT
        has_table_privilege('anon', 'public.handover_verification_attempts', 'SELECT') AS anon_attempts_tbl,
        has_table_privilege('authenticated', 'public.handover_verification_attempts', 'SELECT') AS auth_attempts_tbl,
        has_table_privilege('authenticated', 'public.audit_event_types', 'SELECT') AS auth_events_tbl,
        EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'items_public_view' AND column_name = 'hidden_details'
        ) AS public_view_has_hidden
    `)
    const row = privs.rows[0]
    expect(row.anon_attempts_tbl).toBe(false)
    expect(row.auth_attempts_tbl).toBe(false)
    expect(row.auth_events_tbl).toBe(false)
    expect(row.public_view_has_hidden).toBe(false)
  })

  it('5c. claimant impersonation via SET LOCAL ROLE + request.jwt.claims reads own claim only and cannot read others or secrets', async () => {
    const ids = await seedFixture()
    const claim1Id = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, claim_status, verification_notes) VALUES ($1, $2, 'pending', 'secret-1') RETURNING id`,
        [ids.item, ids.member1]
      )
    ).rows[0].id

    const conn = await openSeparateConnection()
    try {
      await conn.query('BEGIN')
      await conn.query(`SET LOCAL ROLE authenticated`)
      await conn.query(
        `SELECT set_config('request.jwt.claims', $1, true)`,
        [JSON.stringify({ sub: ids.member2, role: 'authenticated' })]
      )

      const otherClaims = await conn.query(`SELECT id FROM public.claims WHERE id = $1`, [claim1Id])
      expect(otherClaims.rows).toHaveLength(0)

      const handovers = await conn.query(`SELECT handover_code_hash FROM public.handovers LIMIT 1`)
      expect(handovers.rows).toHaveLength(0)

      await conn.query('SAVEPOINT sp_secret_probe')
      await expect(
        conn.query(`SELECT hidden_details FROM public.items WHERE id = $1`, [ids.item])
      ).rejects.toThrow(/permission denied/i)
      await conn.query('ROLLBACK TO SAVEPOINT sp_secret_probe')

      await conn.query('SAVEPOINT sp_orig_probe')
      await expect(
        conn.query(`SELECT original_photo_path FROM public.items WHERE id = $1`, [ids.item])
      ).rejects.toThrow(/permission denied/i)
      await conn.query('ROLLBACK TO SAVEPOINT sp_orig_probe')
      await conn.query('ROLLBACK')

      await conn.query('BEGIN')
      await conn.query(`SET LOCAL ROLE authenticated`)
      await conn.query(
        `SELECT set_config('request.jwt.claims', $1, true)`,
        [JSON.stringify({ sub: ids.member1, role: 'authenticated' })]
      )
      const ownClaims = await conn.query(`SELECT id FROM public.claims WHERE id = $1`, [claim1Id])
      expect(ownClaims.rows).toHaveLength(1)
      await conn.query('ROLLBACK')
    } finally {
      await resetSessionState(conn)
      await conn.end()
    }
  }, 60000)

  it('5d-5e. audit_logs immutability across service_role/authenticated/anon', async () => {
    const ids = await seedFixture()
    await pool.query(
      `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, details)
       VALUES ($1, 'item_updated', 'item', $2, '{}'::jsonb)`,
      [ids.custodian, ids.item]
    )

    const conn = await openSeparateConnection()
    try {
      for (const role of ['service_role', 'authenticated', 'anon']) {
        for (const stmt of [
          `UPDATE public.audit_logs SET action = 'tampered'`,
          `DELETE FROM public.audit_logs`,
          `TRUNCATE TABLE public.audit_logs`,
        ]) {
          await conn.query('BEGIN')
          await conn.query(`SET LOCAL ROLE ${role}`)
          await expect(conn.query(stmt)).rejects.toThrow()
          await conn.query('ROLLBACK')
        }
      }
    } finally {
      await resetSessionState(conn)
      await conn.end()
    }
  }, 60000)

  it('5f. write-privilege probe as authenticated claimant blocks forged claims/items/handovers/audit_logs/profiles.role and allows own pending insert', async () => {
    const ids = await seedFixture()
    const m1Claim = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, claim_status, verification_notes) VALUES ($1, $2, 'pending', 'mine') RETURNING id`,
        [ids.item, ids.member1]
      )
    ).rows[0].id
    const m2Claim = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, claim_status, verification_notes, admin_remarks) VALUES ($1, $2, 'pending', 'theirs', 'staff-note') RETURNING id`,
        [ids.item, ids.member2]
      )
    ).rows[0].id

    const freshItem = crypto.randomUUID()
    await pool.query(
      `INSERT INTO public.items (id, type, category, title, status, created_by, custodian_id, hidden_details)
       VALUES ($1, 'found', 'Wallet', 'Fresh Probe Item', 'in_stock', $2, $2, 'hidden')`,
      [freshItem, ids.custodian]
    )

    const conn = await openSeparateConnection()
    try {
      const runAs = async (uid, fn) => {
        await conn.query('BEGIN')
        try {
          await conn.query('SET LOCAL ROLE authenticated')
          await conn.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
            JSON.stringify({ sub: uid, role: 'authenticated' }),
          ])
          return await fn()
        } finally {
          await resetSessionState(conn)
        }
      }

      // (1) UPDATE own claim -> 0 rows updated (no claimant UPDATE policy)
      const updClaim = await runAs(ids.member1, () =>
        conn.query(`UPDATE public.claims SET claim_status = 'approved' WHERE id = $1 RETURNING id`, [m1Claim])
      )
      expect(updClaim.rowCount).toBe(0)

      // (2) INSERT claim impersonating another claimant -> 42501
      await expect(
        runAs(ids.member1, () =>
          conn.query(
            `INSERT INTO public.claims (item_id, claimant_id, claim_status, verification_notes) VALUES ($1, $2, 'pending', 'hack')`,
            [freshItem, ids.member2]
          )
        )
      ).rejects.toMatchObject({ code: '42501' })

      // (3) UPDATE items.status -> 0 rows updated
      const updItem = await runAs(ids.member1, () =>
        conn.query(`UPDATE public.items SET status = 'returned' WHERE id = $1 RETURNING id`, [ids.item])
      )
      expect(updItem.rowCount).toBe(0)

      // (4) INSERT / UPDATE / DELETE on handovers -> 42501 / 0 rows
      await expect(
        runAs(ids.member1, () =>
          conn.query(
            `INSERT INTO public.handovers (item_id, claim_id, custodian_id, handover_code_hash) VALUES ($1, $2, $3, 'x')`,
            [ids.item, m1Claim, ids.custodian]
          )
        )
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        runAs(ids.member1, () => conn.query(`DELETE FROM public.handovers WHERE claim_id = $1`, [m1Claim]))
      ).rejects.toMatchObject({ code: '42501' })

      // (5) INSERT / UPDATE / DELETE on audit_logs -> 42501
      await expect(
        runAs(ids.member1, () =>
          conn.query(`INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id) VALUES ($1, 'item_updated', 'item', $2)`, [
            ids.member1,
            ids.item,
          ])
        )
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        runAs(ids.member1, () => conn.query(`UPDATE public.audit_logs SET action = 'x'`))
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        runAs(ids.member1, () => conn.query(`DELETE FROM public.audit_logs`))
      ).rejects.toMatchObject({ code: '42501' })

      // (6) Claimant cannot read another user's claim
      const otherClaim = await runAs(ids.member1, () =>
        conn.query(`SELECT id, verification_notes, admin_remarks FROM public.claims WHERE id = $1`, [m2Claim])
      )
      expect(otherClaim.rowCount).toBe(0)

      // (7) Profile role self-escalation is blocked (profiles_protect_fields keeps role = 'member')
      await runAs(ids.member1, () =>
        conn.query(`UPDATE public.profiles SET role = 'admin' WHERE id = $1`, [ids.member1])
      )
      const profAfter = await pool.query(`SELECT role::text AS role FROM public.profiles WHERE id = $1`, [ids.member1])
      expect(profAfter.rows[0].role).toBe('member')

      // Positive check: claimant CAN submit own pending claim
      const validInsert = await runAs(ids.member1, () =>
        conn.query(
          `INSERT INTO public.claims (item_id, claimant_id, verification_notes) VALUES ($1, $2, 'my-wallet-details') RETURNING id, claim_status`,
          [freshItem, ids.member1]
        )
      )
      expect(validInsert.rows[0].claim_status).toBe('pending')
    } finally {
      await resetSessionState(conn)
      await conn.end()
    }
  }, 60000)

  it('6. Anti-abuse DB limits: 6th/hr & duplicate & 4th claim blocked, 2 reports ok, ADMIN exempt, removed hidden + audited', async () => {
    const ids = await seedFixture()
    const conn = await openSeparateConnection()
    const runAs = async (uid, fn) => {
      await conn.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: uid, role: 'authenticated' })])
      await conn.query(`SET LOCAL ROLE authenticated`)
      const r = await fn()
      await conn.query(`RESET ROLE`)
      return r
    }

    try {
      await conn.query('BEGIN')

      // (a) Normal user with 2 reports is not blocked
      for (let i = 1; i <= 2; i++) {
        await runAs(ids.member1, () =>
          conn.query(
            `INSERT INTO public.items (type, category, title, description, location, created_by)
             VALUES ('lost', 'Keys', $1, 'Silver key ring with blue tag', $2, $3)`,
            [`Dorm Key ${i}`, `Block ${i}`, ids.member1]
          )
        )
      }

      // (b) Duplicate (same user + title + category + location within 24h) is rejected
      await conn.query('SAVEPOINT sp_dup')
      let dupMsg = ''
      try {
        await runAs(ids.member1, () =>
          conn.query(
            `INSERT INTO public.items (type, category, title, description, location, created_by)
             VALUES ('lost', 'Keys', 'Dorm Key 1', 'Duplicate report description test', 'Block 1', $1)`,
            [ids.member1]
          )
        )
      } catch (e) {
        dupMsg = e.message
        await conn.query('ROLLBACK TO SAVEPOINT sp_dup')
        await conn.query('RESET ROLE')
      }
      expect(dupMsg).toMatch(/Duplicate report.*In a hurry\? Visit the campus desk\./i)

      // (c) 3 more reports (total 5) succeed; 6th report within an hour is blocked with friendly message
      for (let i = 3; i <= 5; i++) {
        await runAs(ids.member1, () =>
          conn.query(
            `INSERT INTO public.items (type, category, title, description, location, created_by)
             VALUES ('lost', 'Keys', $1, 'Silver key ring with blue tag', $2, $3)`,
            [`Dorm Key ${i}`, `Block ${i}`, ids.member1]
          )
        )
      }
      await conn.query('SAVEPOINT sp_sixth')
      let sixthMsg = ''
      try {
        await runAs(ids.member1, () =>
          conn.query(
            `INSERT INTO public.items (type, category, title, description, location, created_by)
             VALUES ('lost', 'Keys', 'Dorm Key 6', 'Sixth report within one hour test', 'Block 6', $1)`,
            [ids.member1]
          )
        )
      } catch (e) {
        sixthMsg = e.message
        await conn.query('ROLLBACK TO SAVEPOINT sp_sixth')
        await conn.query('RESET ROLE')
      }
      expect(sixthMsg).toMatch(/limit of 5 reports per hour.*In a hurry\? Visit the campus desk\./i)

      // (d) ADMIN is exempt (6 reports in <1 min succeed)
      const adminItems = []
      for (let i = 1; i <= 6; i++) {
        const res = await runAs(ids.admin, () =>
          conn.query(
            `INSERT INTO public.items (type, category, title, description, location, status, created_by)
             VALUES ('found', 'Electronics', $1, 'Admin exempt found item description', $2, 'in_stock', $3) RETURNING id`,
            [`Admin Exempt Item ${i}`, `Desk ${i}`, ids.admin]
          )
        )
        adminItems.push(res.rows[0].id)
      }
      expect(adminItems).toHaveLength(6)

      // (e) 4th simultaneous active claim is blocked
      for (let i = 0; i < 3; i++) {
        await conn.query(
          `INSERT INTO public.claims (item_id, claimant_id, claim_status, verification_notes)
           VALUES ($1, $2, 'pending', 'Claim answer test')`,
          [adminItems[i], ids.member1]
        )
      }
      await conn.query('SAVEPOINT sp_fourth_claim')
      let fourthClaimMsg = ''
      try {
        await conn.query(
          `INSERT INTO public.claims (item_id, claimant_id, claim_status, verification_notes)
           VALUES ($1, $2, 'pending', 'Fourth active claim test')`,
          [adminItems[3], ids.member1]
        )
      } catch (e) {
        fourthClaimMsg = e.message
        await conn.query('ROLLBACK TO SAVEPOINT sp_fourth_claim')
      }
      expect(fourthClaimMsg).toMatch(/3 active claims.*In a hurry\? Visit the campus desk\./i)

      // (f) Removing item as spam/fake sets status='removed', excludes from active Browse/matches, and writes audit row
      await conn.query(
        `SELECT public.update_inventory_status_atomically($1, 'removed'::public.item_status, $2, 'Spam test item', NULL)`,
        [adminItems[4], ids.admin]
      )
      const removedCheck = await conn.query(`SELECT status::text FROM public.items WHERE id = $1`, [adminItems[4]])
      expect(removedCheck.rows[0].status).toBe('removed')
      const browseCheck = await conn.query(
        `SELECT id FROM public.items_public_view WHERE id = $1 AND status IN ('reported', 'in_stock', 'in_custody', 'claimed')`,
        [adminItems[4]]
      )
      expect(browseCheck.rowCount).toBe(0)
      const auditCheck = await conn.query(
        `SELECT action::text, details FROM public.audit_logs WHERE entity_id = $1 AND action = 'item_status_changed' ORDER BY created_at DESC LIMIT 1`,
        [adminItems[4]]
      )
      expect(auditCheck.rowCount).toBe(1)
      expect(auditCheck.rows[0].details?.new_status).toBe('removed')
      expect(auditCheck.rows[0].details?.spam_removed).toBe(true)

      await conn.query('ROLLBACK')
    } finally {
      await conn.end()
    }
  }, 60000)
})
