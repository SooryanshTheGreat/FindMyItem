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

// Integration tests require a real throwaway Supabase/PostgreSQL database with
// schema.sql + 20261128234500_member3_hardening.sql applied.
// Skipped only when REQUIRE_DB !== '1' and DATABASE_URL is not configured.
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
      // ignore
    }
    if (ca) throw err
    console.warn(
      '[integration-tls] WARNING (TEST-ONLY): Strict TLS failed and DATABASE_SSL_CA is unset; using rejectUnauthorized: false.'
    )
    return {
      pool: new pg.Pool({ connectionString: DATABASE_URL, max: 10, ssl: { rejectUnauthorized: false } }),
      sslOpt: { rejectUnauthorized: false },
    }
  }
}

describeDb('Member 3 Real PostgreSQL Integration, Concurrency & Privilege Tests', () => {
  /** @type {pg.Pool} */
  let pool
  let sslOpt = false

  beforeAll(async () => {
    const setup = await createSslAwarePool()
    pool = setup.pool
    sslOpt = setup.sslOpt
  })

  afterAll(async () => {
    if (pool) await pool.end()
  })

  async function seedFixture({ itemStatus = 'IN_STOCK' } = {}) {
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
      `INSERT INTO public.profiles (id, full_name, email, role)
       VALUES ($1, 'M1', $5, 'MEMBER'),
              ($2, 'M2', $6, 'MEMBER'),
              ($3, 'Cust', $7, 'CUSTODIAN'),
              ($4, 'Adm', $8, 'ADMIN')`,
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
      `INSERT INTO public.items (id, type, category, title, status, reporter_id, custodian_id, private_details)
       VALUES ($1, 'FOUND', 'Phone', $2, $3, $4, $4, 'orange cat')`,
      [ids.item, `Fixture Item ${runTag}`, itemStatus, ids.custodian]
    )

    return ids
  }

  async function openSeparateConnection() {
    const conn = new pg.Client({ connectionString: DATABASE_URL, ssl: sslOpt })
    await conn.connect()
    return conn
  }

  it('4a. 5 parallel wrong OTPs give failed_attempts == 3, handover LOCKED, claim ADMIN_REVIEW, 1 lock audit row, and persist', async () => {
    const ids = await seedFixture()
    const claimId = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, status, answers)
         VALUES ($1, $2, 'PENDING', 'orange cat') RETURNING id`,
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
          await c.end()
        }
      })
    )

    expect(results.some((r) => r.status === 'LOCKED')).toBe(true)

    const hRow = await pool.query(
      `SELECT failed_attempts, is_locked, status FROM public.handovers WHERE claim_id = $1 AND status = 'LOCKED'`,
      [claimId]
    )
    expect(hRow.rows[0].failed_attempts).toBe(3)
    expect(hRow.rows[0].is_locked).toBe(true)

    const cRow = await pool.query(`SELECT status FROM public.claims WHERE id = $1`, [claimId])
    expect(cRow.rows[0].status).toBe('ADMIN_REVIEW')

    const lockAudits = await pool.query(
      `SELECT COUNT(*)::INT AS cnt FROM public.audit_logs WHERE claim_id = $1 AND action_type = 'OTP_LOCKED_ADMIN_REVIEW'`,
      [claimId]
    )
    expect(lockAudits.rows[0].cnt).toBe(1)
  })

  it('4b. parallel approval of two competing claims gives exactly one APPROVED', async () => {
    const ids = await seedFixture()
    const c1 = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, status, answers) VALUES ($1, $2, 'PENDING', 'a') RETURNING id`,
        [ids.item, ids.member1]
      )
    ).rows[0].id
    const c2 = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, status, answers) VALUES ($1, $2, 'PENDING', 'b') RETURNING id`,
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
          await conn.end()
        }
      })
    )

    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1)

    const approvedCount = await pool.query(
      `SELECT COUNT(*)::INT AS cnt FROM public.claims WHERE item_id = $1 AND status = 'APPROVED'`,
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
            `INSERT INTO public.claims (item_id, claimant_id, status, answers) VALUES ($1, $2, 'PENDING', 'dup') RETURNING id`,
            [ids.item, ids.member1]
          )
          await conn.query('COMMIT')
          return res
        } catch (err) {
          await conn.query('ROLLBACK').catch(() => {})
          throw err
        } finally {
          await conn.end()
        }
      })
    )

    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1)
    expect(
      outcomes.filter((o) => o.status === 'rejected' && o.reason?.code === '23505')
    ).toHaveLength(3)

    // Clean up un-audited duplicate fixture rows cleanly
    await pool.query(`DELETE FROM public.claims WHERE item_id = $1`, [ids.item])
    await pool.query(`DELETE FROM public.items WHERE id = $1`, [ids.item])
    await pool.query(`DELETE FROM public.profiles WHERE id IN ($1, $2, $3, $4)`, [
      ids.member1,
      ids.member2,
      ids.custodian,
      ids.admin,
    ])
    await pool.query(`DELETE FROM auth.users WHERE id IN ($1, $2, $3, $4)`, [
      ids.member1,
      ids.member2,
      ids.custodian,
      ids.admin,
    ])
  })

  it('4d-1. ADMIN_REVIEW resolution via REISSUE_OTP re-approves claim and completes handover', async () => {
    const ids = await seedFixture()
    const claimId = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, status, answers) VALUES ($1, $2, 'PENDING', 'orange') RETURNING id`,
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
    expect(res.rows[0].res.claim.status).toBe('APPROVED')

    const verified = await pool.query(
      `SELECT public.verify_handover_otp_atomically($1, $2, $3, true, 'Released') AS res`,
      [claimId, ids.custodian, reissuedHash]
    )
    expect(verified.rows[0].res.status).toBe('VERIFIED')
    expect(verified.rows[0].res.item.status).toBe('RETURNED')
  })

  it('4d-2. ADMIN_REVIEW resolution via REJECT_AND_RELEASE returns the item to IN_STOCK', async () => {
    const ids = await seedFixture()
    const claimId = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, status, answers) VALUES ($1, $2, 'PENDING', 'orange') RETURNING id`,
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
    expect(res.rows[0].res.claim.status).toBe('REJECTED')
    expect(res.rows[0].res.item.status).toBe('IN_STOCK')
    expect(res.rows[0].res.item.active_claim_id).toBeNull()
  })

  it('4e-1. expire_stale_handovers restores claim to PENDING and item to IN_STOCK when active_claim_id matches', async () => {
    const ids = await seedFixture()
    const claimId = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, status, answers) VALUES ($1, $2, 'PENDING', 'orange') RETURNING id`,
        [ids.item, ids.member1]
      )
    ).rows[0].id

    await pool.query(
      `SELECT public.approve_claim_atomically($1, $2, 'ok', $3, NOW() - INTERVAL '1 hour', 90, true, 1)`,
      [claimId, ids.custodian, hmacOtp('123456')]
    )

    await pool.query(`SELECT public.expire_stale_handovers(NULL)`)

    const claimAfter = await pool.query(`SELECT status FROM public.claims WHERE id = $1`, [claimId])
    const itemAfter = await pool.query(`SELECT status, active_claim_id FROM public.items WHERE id = $1`, [ids.item])
    expect(claimAfter.rows[0].status).toBe('PENDING')
    expect(itemAfter.rows[0].status).toBe('IN_STOCK')
    expect(itemAfter.rows[0].active_claim_id).toBeNull()
  })

  it('4e-2. expire_stale_handovers does NOT overwrite items moved to DISPOSED, TRANSFERRED, or RETURNED', async () => {
    for (const movedStatus of ['DISPOSED', 'TRANSFERRED', 'RETURNED']) {
      const ids = await seedFixture()
      const claimId = (
        await pool.query(
          `INSERT INTO public.claims (item_id, claimant_id, status, answers) VALUES ($1, $2, 'PENDING', 'orange') RETURNING id`,
          [ids.item, ids.member1]
        )
      ).rows[0].id

      await pool.query(
        `SELECT public.approve_claim_atomically($1, $2, 'ok', $3, NOW() - INTERVAL '1 hour', 90, true, 1)`,
        [claimId, ids.custodian, hmacOtp('123456')]
      )

      await pool.query(
        `SELECT public.update_inventory_status_atomically($1, $2, $3, 'Moved by admin', 'Security')`,
        [ids.item, movedStatus, ids.admin]
      )

      await pool.query(`SELECT public.expire_stale_handovers(NULL)`)

      const itemAfter = await pool.query(`SELECT status FROM public.items WHERE id = $1`, [ids.item])
      expect(itemAfter.rows[0].status).toBe(movedStatus)
    }
  })

  it('4f. invalid inventory status transitions (e.g. DISPOSED -> IN_STOCK) are rejected', async () => {
    const ids = await seedFixture({ itemStatus: 'DISPOSED' })
    await expect(
      pool.query(
        `SELECT public.update_inventory_status_atomically($1, 'IN_STOCK', $2, 'Bad', NULL)`,
        [ids.item, ids.admin]
      )
    ).rejects.toThrow(/Invalid status transition/)

    await pool.query(`DELETE FROM public.items WHERE id = $1`, [ids.item])
    await pool.query(`DELETE FROM public.profiles WHERE id IN ($1, $2, $3, $4)`, [
      ids.member1,
      ids.member2,
      ids.custodian,
      ids.admin,
    ])
    await pool.query(`DELETE FROM auth.users WHERE id IN ($1, $2, $3, $4)`, [
      ids.member1,
      ids.member2,
      ids.custodian,
      ids.admin,
    ])
  })

  it('5a. SECURITY DEFINER function EXECUTE privileges: false for anon/authenticated, true for service_role, no PUBLIC in proacl', async () => {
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
          'expire_stale_handovers',
          'constant_time_hash_equals'
        )
    `)
    expect(privRes.rows).toHaveLength(7)
    for (const row of privRes.rows) {
      expect(row.anon_exec).toBe(false)
      expect(row.auth_exec).toBe(false)
      expect(row.service_exec).toBe(true)
      // Ensure no PUBLIC ACL entry (=X/...) exists in proacl
      expect(row.proacl_str.split(',').some((entry) => entry.startsWith('='))).toBe(false)
    }
  })

  it('5b. table & column privileges deny anon/authenticated access to private_details and handover secrets', async () => {
    const privs = await pool.query(`
      SELECT
        has_table_privilege('anon', 'public.handovers', 'SELECT') AS anon_handover_tbl,
        has_table_privilege('authenticated', 'public.handovers', 'SELECT') AS auth_handover_tbl,
        has_table_privilege('anon', 'public.items', 'SELECT') AS anon_items_tbl,
        has_table_privilege('authenticated', 'public.items', 'SELECT') AS auth_items_tbl,
        has_column_privilege('anon', 'public.items', 'private_details', 'SELECT') AS anon_item_secret,
        has_column_privilege('authenticated', 'public.items', 'private_details', 'SELECT') AS auth_item_secret,
        has_column_privilege('anon', 'public.handovers', 'handover_code_hash', 'SELECT') AS anon_otp_hash,
        has_column_privilege('authenticated', 'public.handovers', 'handover_code_hash', 'SELECT') AS auth_otp_hash,
        has_column_privilege('anon', 'public.handovers', 'failed_attempts', 'SELECT') AS anon_attempts,
        has_column_privilege('authenticated', 'public.handovers', 'failed_attempts', 'SELECT') AS auth_attempts,
        has_column_privilege('anon', 'public.handovers', 'is_locked', 'SELECT') AS anon_locked,
        has_column_privilege('authenticated', 'public.handovers', 'is_locked', 'SELECT') AS auth_locked
    `)
    const row = privs.rows[0]
    expect(row.anon_handover_tbl).toBe(false)
    expect(row.auth_handover_tbl).toBe(false)
    expect(row.anon_items_tbl).toBe(false)
    expect(row.auth_items_tbl).toBe(false)
    expect(row.anon_item_secret).toBe(false)
    expect(row.auth_item_secret).toBe(false)
    expect(row.anon_otp_hash).toBe(false)
    expect(row.auth_otp_hash).toBe(false)
    expect(row.anon_attempts).toBe(false)
    expect(row.auth_attempts).toBe(false)
    expect(row.anon_locked).toBe(false)
    expect(row.auth_locked).toBe(false)
  })

  it('5c. claimant impersonation via SET ROLE + request.jwt.claims reads own claim only and cannot read others or secrets', async () => {
    const ids = await seedFixture()
    const claim1Id = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, status, answers) VALUES ($1, $2, 'PENDING', 'secret-1') RETURNING id`,
        [ids.item, ids.member1]
      )
    ).rows[0].id

    const conn = await openSeparateConnection()
    try {
      // Impersonate member2 (cannot see member1's claim, handover secrets, or item private_details)
      await conn.query('BEGIN')
      await conn.query(`SET LOCAL ROLE authenticated`)
      await conn.query(
        `SELECT set_config('request.jwt.claims', $1, true)`,
        [JSON.stringify({ sub: ids.member2, role: 'authenticated' })]
      )

      const otherClaims = await conn.query(`SELECT id FROM public.claims WHERE id = $1`, [claim1Id])
      expect(otherClaims.rows).toHaveLength(0)

      await expect(
        conn.query(`SELECT handover_code_hash FROM public.handovers LIMIT 1`)
      ).rejects.toThrow()

      await expect(
        conn.query(`SELECT private_details FROM public.items WHERE id = $1`, [ids.item])
      ).rejects.toThrow()
      await conn.query('ROLLBACK')

      // Impersonate member1 (CAN read own claim)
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
      await conn.end()
    }

    // Clean up un-audited fixture rows
    await pool.query(`DELETE FROM public.claims WHERE id = $1`, [claim1Id])
    await pool.query(`DELETE FROM public.items WHERE id = $1`, [ids.item])
    await pool.query(`DELETE FROM public.profiles WHERE id IN ($1, $2, $3, $4)`, [
      ids.member1,
      ids.member2,
      ids.custodian,
      ids.admin,
    ])
    await pool.query(`DELETE FROM auth.users WHERE id IN ($1, $2, $3, $4)`, [
      ids.member1,
      ids.member2,
      ids.custodian,
      ids.admin,
    ])
  }, 60000)

  it('5d-5e. audit_logs immutability across postgres/service_role/authenticated/anon & ON DELETE RESTRICT on referenced profile', async () => {
    const ids = await seedFixture()
    await pool.query(
      `INSERT INTO public.audit_logs (action_type, user_id, item_id, actor_type, actor_label)
       VALUES ('IMMUTABILITY_CHECK', $1, $2, 'USER', NULL)`,
      [ids.custodian, ids.item]
    )

    const conn = await openSeparateConnection()
    try {
      for (const role of ['postgres', 'service_role', 'authenticated', 'anon']) {
        for (const stmt of [
          `UPDATE public.audit_logs SET action_type = 'TAMPERED'`,
          `DELETE FROM public.audit_logs`,
          `TRUNCATE TABLE public.audit_logs`,
        ]) {
          await conn.query('BEGIN')
          await conn.query(`SET LOCAL ROLE ${role}`)
          if (role === 'postgres') {
            await expect(conn.query(stmt)).rejects.toThrow(/append-only/i)
          } else {
            await expect(conn.query(stmt)).rejects.toThrow()
          }
          await conn.query('ROLLBACK')
        }
      }
    } finally {
      await conn.end()
    }

    // Deleting a profile referenced by audit_logs must fail cleanly with 23503 (ON DELETE RESTRICT)
    await expect(
      pool.query(`DELETE FROM public.profiles WHERE id = $1`, [ids.custodian])
    ).rejects.toMatchObject({ code: '23503' })
  }, 15000)

  it('5f. write-privilege probe as authenticated claimant blocks forged statuses/roles/tables and allows PENDING insert', async () => {
    const ids = await seedFixture()
    const m1Claim = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, status, answers) VALUES ($1, $2, 'PENDING', 'mine') RETURNING id`,
        [ids.item, ids.member1]
      )
    ).rows[0].id
    const m2Claim = (
      await pool.query(
        `INSERT INTO public.claims (item_id, claimant_id, status, answers, admin_remarks) VALUES ($1, $2, 'PENDING', 'theirs', 'staff-note') RETURNING id`,
        [ids.item, ids.member2]
      )
    ).rows[0].id

    const freshItem = crypto.randomUUID()
    await pool.query(
      `INSERT INTO public.items (id, type, category, title, status, reporter_id, custodian_id, private_details)
       VALUES ($1, 'FOUND', 'Wallet', 'Fresh Probe Item', 'IN_STOCK', $2, $2, 'hidden')`,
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
          await conn.query('ROLLBACK')
        }
      }

      // (1) UPDATE own claim SET status='APPROVED' -> 0 rows updated
      const updClaim = await runAs(ids.member1, () =>
        conn.query(`UPDATE public.claims SET status = 'APPROVED' WHERE id = $1 RETURNING id`, [m1Claim])
      )
      expect(updClaim.rowCount).toBe(0)

      // (2) INSERT claim with status 'APPROVED' or 'ADMIN_REVIEW' on fresh item -> 42501
      await expect(
        runAs(ids.member1, () =>
          conn.query(
            `INSERT INTO public.claims (item_id, claimant_id, status, answers) VALUES ($1, $2, 'APPROVED', 'hack')`,
            [freshItem, ids.member1]
          )
        )
      ).rejects.toMatchObject({ code: '42501' })

      await expect(
        runAs(ids.member1, () =>
          conn.query(
            `INSERT INTO public.claims (item_id, claimant_id, status, answers) VALUES ($1, $2, 'ADMIN_REVIEW', 'hack')`,
            [freshItem, ids.member1]
          )
        )
      ).rejects.toMatchObject({ code: '42501' })

      // (3) UPDATE items.status or custodian_id -> 0 rows updated
      const updItem = await runAs(ids.member1, () =>
        conn.query(`UPDATE public.items SET status = 'RETURNED', custodian_id = $2 WHERE id = $1 RETURNING id`, [
          ids.item,
          ids.member1,
        ])
      )
      expect(updItem.rowCount).toBe(0)

      // (4) INSERT / UPDATE / DELETE on handovers -> 42501
      await expect(
        runAs(ids.member1, () =>
          conn.query(
            `INSERT INTO public.handovers (item_id, claim_id, recipient_id, status) VALUES ($1, $2, $3, 'ACTIVE')`,
            [ids.item, m1Claim, ids.member1]
          )
        )
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        runAs(ids.member1, () =>
          conn.query(`UPDATE public.handovers SET id_verified = true WHERE claim_id = $1`, [m1Claim])
        )
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        runAs(ids.member1, () => conn.query(`DELETE FROM public.handovers WHERE claim_id = $1`, [m1Claim]))
      ).rejects.toMatchObject({ code: '42501' })

      // (5) INSERT / UPDATE / DELETE on audit_logs -> 42501
      await expect(
        runAs(ids.member1, () =>
          conn.query(`INSERT INTO public.audit_logs (action_type, user_id, item_id) VALUES ('X', $1, $2)`, [
            ids.member1,
            ids.item,
          ])
        )
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        runAs(ids.member1, () => conn.query(`UPDATE public.audit_logs SET action_type = 'X'`))
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        runAs(ids.member1, () => conn.query(`DELETE FROM public.audit_logs`))
      ).rejects.toMatchObject({ code: '42501' })

      // (6) Claimant cannot read another user's claim, answers, or admin_remarks
      const otherClaim = await runAs(ids.member1, () =>
        conn.query(`SELECT id, answers, admin_remarks FROM public.claims WHERE id = $1`, [m2Claim])
      )
      expect(otherClaim.rowCount).toBe(0)

      // (7) Profile role self-escalation blocked (42501 column privilege on role)
      await expect(
        runAs(ids.member1, () =>
          conn.query(`UPDATE public.profiles SET role = 'ADMIN' WHERE id = $1`, [ids.member1])
        )
      ).rejects.toMatchObject({ code: '42501' })

      // Positive check: claimant CAN submit a PENDING claim with (item_id, claimant_id, answers)
      const validInsert = await runAs(ids.member1, () =>
        conn.query(
          `INSERT INTO public.claims (item_id, claimant_id, answers) VALUES ($1, $2, 'my-wallet-details') RETURNING id, status`,
          [freshItem, ids.member1]
        )
      )
      expect(validInsert.rows[0].status).toBe('PENDING')
    } finally {
      await conn.end()
    }

    // Clean up un-audited probe fixtures
    await pool.query(`DELETE FROM public.claims WHERE item_id IN ($1, $2)`, [ids.item, freshItem])
    await pool.query(`DELETE FROM public.items WHERE id IN ($1, $2)`, [ids.item, freshItem])
    await pool.query(`DELETE FROM public.profiles WHERE id IN ($1, $2, $3, $4)`, [
      ids.member1,
      ids.member2,
      ids.custodian,
      ids.admin,
    ])
    await pool.query(`DELETE FROM auth.users WHERE id IN ($1, $2, $3, $4)`, [
      ids.member1,
      ids.member2,
      ids.custodian,
      ids.admin,
    ])
  }, 60000)
})
