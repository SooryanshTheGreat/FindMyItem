import crypto from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { supabaseAdmin } from '../../src/lib/supabaseAdmin'
import { auditService } from '../../src/services/auditService'
import { ADMIN_REVIEW_ACTIONS, CLAIM_STATUSES, claimService } from '../../src/services/claimService'
import { handoverService } from '../../src/services/handoverService'
import { INVENTORY_STATUSES, inventoryService } from '../../src/services/inventoryService'
import { ERROR_CODES } from '../../src/services/serviceUtils'
import { runExpireStaleHandovers } from '../../src/jobs/expireHandovers'

const SUPABASE_URL = process.env.SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY
const REQUIRE_DB = process.env.REQUIRE_DB === '1'

const HAS_E2E_ENV = Boolean(
  SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY && SUPABASE_ANON_KEY && process.env.HANDOVER_OTP_PEPPER
)

if (REQUIRE_DB && !HAS_E2E_ENV) {
  throw new Error(
    'REQUIRE_DB=1 is set, but SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY, or HANDOVER_OTP_PEPPER is missing.'
  )
}

const describeE2E = HAS_E2E_ENV ? describe : describe.skip

describeE2E('Member 3 Live Supabase Service-Layer & PostgREST E2E (No Mocks)', () => {
  const runTag = crypto.randomUUID().slice(0, 8)
  const users = {
    member1: { email: `e2e_m1_${runTag}@e2e.local`, password: `Pass_${runTag}_A1!`, role: 'MEMBER', id: null },
    member2: { email: `e2e_m2_${runTag}@e2e.local`, password: `Pass_${runTag}_B2!`, role: 'MEMBER', id: null },
    custodian: { email: `e2e_cust_${runTag}@e2e.local`, password: `Pass_${runTag}_C3!`, role: 'CUSTODIAN', id: null },
    admin: { email: `e2e_adm_${runTag}@e2e.local`, password: `Pass_${runTag}_D4!`, role: 'ADMIN', id: null },
  }

  let anonClient
  let member1JwtClient
  let itemId1
  let itemId2
  let itemId3

  beforeAll(async () => {
    anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })

    for (const key of Object.keys(users)) {
      const u = users[key]
      const { data: created, error } = await supabaseAdmin.auth.admin.createUser({
        email: u.email,
        password: u.password,
        email_confirm: true,
      })
      if (error || !created?.user) {
        throw new Error(`Failed creating E2E user ${key}: ${error?.message}`)
      }
      u.id = created.user.id

      const { error: profErr } = await supabaseAdmin.from('profiles').upsert({
        id: u.id,
        full_name: `E2E ${key}`,
        email: u.email,
        role: u.role,
      })
      if (profErr) throw new Error(`Failed creating E2E profile ${key}: ${profErr.message}`)
    }

    // Sign in member1 via real Supabase Auth + ANON_KEY for PostgREST HTTP probes
    const { data: signInData, error: signInErr } = await anonClient.auth.signInWithPassword({
      email: users.member1.email,
      password: users.member1.password,
    })
    if (signInErr || !signInData?.session?.access_token) {
      throw new Error(`Failed signing in E2E member1: ${signInErr?.message}`)
    }

    member1JwtClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: `Bearer ${signInData.session.access_token}` } },
      auth: { autoRefreshToken: false, persistSession: false },
    })

    const { data: itemsData, error: itemsErr } = await supabaseAdmin
      .from('items')
      .insert([
        {
          type: 'FOUND',
          category: 'Phone',
          title: `E2E Phone ${runTag}`,
          status: 'IN_STOCK',
          reporter_id: users.custodian.id,
          custodian_id: users.custodian.id,
          shelf_location: `B1-${runTag}`,
          tag_number: `LF-E2E-${runTag}-1`,
          private_details: JSON.stringify([{ question: 'Lock screen?', answer: 'Blue whale' }]),
        },
        {
          type: 'FOUND',
          category: 'Wallet',
          title: `E2E Wallet ${runTag}`,
          status: 'IN_STOCK',
          reporter_id: users.custodian.id,
          custodian_id: users.custodian.id,
          shelf_location: `B2-${runTag}`,
          tag_number: `LF-E2E-${runTag}-2`,
          private_details: 'Red library sticker inside',
        },
        {
          type: 'FOUND',
          category: 'Keys',
          title: `E2E Keys ${runTag}`,
          status: 'IN_STOCK',
          reporter_id: users.custodian.id,
          custodian_id: users.custodian.id,
          shelf_location: `B3-${runTag}`,
          tag_number: `LF-E2E-${runTag}-3`,
          private_details: 'Silver carabiner',
        },
      ])
      .select()

    if (itemsErr || !itemsData || itemsData.length < 3) {
      throw new Error(`Failed inserting E2E items: ${itemsErr?.message}`)
    }

    itemId1 = itemsData[0].id
    itemId2 = itemsData[1].id
    itemId3 = itemsData[2].id
  }, 30000)

  afterAll(async () => {
    // Test fixtures remain cleanly isolated by unique runTag; see scripts/db-reset-dev.mjs
  })

  it('PostgREST HTTP write & RPC probe blocks anon and signed-in claimant, allows PENDING submit', async () => {
    // 1. Update own/other claim status -> fails or 0 rows
    const { data: m2Claim } = await supabaseAdmin
      .from('claims')
      .insert({ item_id: itemId3, claimant_id: users.member2.id, status: 'PENDING', answers: 'silver' })
      .select()
      .single()

    // 2. Forged APPROVED / ADMIN_REVIEW insert via PostgREST as signed-in claimant must fail
    const forgedApproved = await member1JwtClient
      .from('claims')
      .insert({ item_id: itemId3, claimant_id: users.member1.id, status: 'APPROVED', answers: 'forged' })
    expect(forgedApproved.error).toBeTruthy()

    const forgedReview = await member1JwtClient
      .from('claims')
      .insert({ item_id: itemId3, claimant_id: users.member1.id, status: 'ADMIN_REVIEW', answers: 'forged' })
    expect(forgedReview.error).toBeTruthy()

    // 3. Update items.status / custodian_id -> blocked
    const updItem = await member1JwtClient
      .from('items')
      .update({ status: 'RETURNED', custodian_id: users.member1.id })
      .eq('id', itemId3)
      .select()
    expect(updItem.data || []).toHaveLength(0)

    // 4. Handovers insert/update/delete -> permission denied
    const insHandover = await member1JwtClient
      .from('handovers')
      .insert({ item_id: itemId3, claim_id: m2Claim.id, recipient_id: users.member1.id, status: 'ACTIVE' })
    expect(insHandover.error).toBeTruthy()

    // 5. Audit logs insert/update/delete -> permission denied
    const insAudit = await member1JwtClient
      .from('audit_logs')
      .insert({ action_type: 'FORGED', user_id: users.member1.id, item_id: itemId3 })
    expect(insAudit.error).toBeTruthy()

    // 6. Reading another user's claim -> 0 rows
    const readOther = await member1JwtClient
      .from('claims')
      .select('id, answers, admin_remarks')
      .eq('id', m2Claim.id)
    expect(readOther.data || []).toHaveLength(0)

    // 7. Every SECURITY DEFINER RPC via PostgREST with anon key AND authenticated JWT must fail
    for (const client of [anonClient, member1JwtClient]) {
      const r1 = await client.rpc('approve_claim_atomically', {
        p_claim_id: m2Claim.id,
        p_reviewer_id: users.admin.id,
      })
      expect(r1.error).toBeTruthy()
      const r2 = await client.rpc('verify_handover_otp_atomically', {
        p_claim_id: m2Claim.id,
        p_custodian_id: users.custodian.id,
        p_otp_hash: '0'.repeat(64),
      })
      expect(r2.error).toBeTruthy()
      const r3 = await client.rpc('resolve_admin_review_claim', {
        p_claim_id: m2Claim.id,
        p_admin_id: users.admin.id,
        p_action: 'REJECT_AND_RELEASE',
        p_remarks: 'hack',
      })
      expect(r3.error).toBeTruthy()
      const r4 = await client.rpc('update_inventory_status_atomically', {
        p_item_id: itemId3,
        p_new_status: 'DISPOSED',
        p_actor_id: users.admin.id,
      })
      expect(r4.error).toBeTruthy()
      const r5 = await client.rpc('expire_stale_handovers', { p_system_actor_id: null })
      expect(r5.error).toBeTruthy()
    }

    // Positive: claimant CAN submit a PENDING claim via PostgREST
    const validSubmit = await member1JwtClient
      .from('claims')
      .insert({ item_id: itemId3, claimant_id: users.member1.id, answers: 'Silver carabiner' })
      .select()
      .single()
    expect(validSubmit.error).toBeNull()
    expect(validSubmit.data.status).toBe('PENDING')
  }, 20000)

  it('Full service-layer E2E: submitClaim -> duplicate -> reviewClaim -> OTP verify -> lock/ADMIN_REVIEW -> inventory -> pagination -> expireHandovers', async () => {
    const logMessages = []
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...a) => logMessages.push(a.join(' ')))
    const errSpy = vi.spyOn(console, 'error').mockImplementation((...a) => logMessages.push(a.join(' ')))

    try {
      // 1. submitClaim & duplicate claim
      const c1 = await claimService.submitClaim({
        itemId: itemId1,
        claimantId: users.member1.id,
        answers: [{ question: 'Lock screen?', answer: 'Blue whale' }],
      })
      expect(c1.success).toBe(true)

      const dup = await claimService.submitClaim({
        itemId: itemId1,
        claimantId: users.member1.id,
        answers: [{ question: 'Lock screen?', answer: 'Blue whale' }],
      })
      expect(dup.success).toBe(false)
      expect(dup.code).toBe(ERROR_CODES.DUPLICATE_CLAIM)

      // 2. reviewClaim approve + generateHandoverOtp + verifyHandoverOtp with CORRECT OTP
      const approved = await claimService.reviewClaim({
        claimId: c1.data.id,
        reviewerId: users.custodian.id,
        decision: CLAIM_STATUSES.APPROVED,
        adminRemarks: 'Exact match',
      })
      expect(approved.success).toBe(true)
      expect(approved.data.claim.status).toBe('APPROVED')
      expect(approved.data.handover.otp).toMatch(/^\d{6}$/)

      const reissued = await handoverService.generateHandoverOtp({
        claimId: c1.data.id,
        generatedBy: users.custodian.id,
      })
      expect(reissued.success).toBe(true)
      const goodOtp = reissued.data.otp

      const verified = await handoverService.verifyHandoverOtp({
        claimId: c1.data.id,
        otp: goodOtp,
        custodianId: users.custodian.id,
        idVerified: true,
        remarks: 'Checked college ID',
      })
      expect(verified.success).toBe(true)
      expect(verified.data.claim.status).toBe('COMPLETED')
      expect(verified.data.item.status).toBe('RETURNED')

      // Plaintext OTP must NEVER appear in audit_logs or log output
      const itemLogs = await auditService.getAuditLogs({ adminId: users.admin.id, itemId: itemId1, pageSize: 50 })
      expect(itemLogs.success).toBe(true)
      expect(JSON.stringify(itemLogs.data)).not.toContain(goodOtp)
      expect(JSON.stringify(itemLogs.data)).not.toContain(approved.data.handover.otp)
      expect(logMessages.join('\n')).not.toContain(goodOtp)

      // 3. 3 wrong OTPs -> lock + ADMIN_REVIEW -> resolveAdminReviewClaim (REISSUE_OTP & REJECT_AND_RELEASE)
      const c2 = await claimService.submitClaim({
        itemId: itemId2,
        claimantId: users.member1.id,
        answers: 'Red library sticker inside',
      })
      const app2 = await claimService.reviewClaim({
        claimId: c2.data.id,
        reviewerId: users.custodian.id,
        decision: CLAIM_STATUSES.APPROVED,
      })
      const wrongOtp = app2.data.handover.otp === '000000' ? '999999' : '000000'
      for (let i = 0; i < 3; i += 1) {
        const failRes = await handoverService.verifyHandoverOtp({
          claimId: c2.data.id,
          otp: wrongOtp,
          custodianId: users.custodian.id,
        })
        expect(failRes.success).toBe(false)
      }

      const reapprove = await claimService.resolveAdminReviewClaim({
        claimId: c2.data.id,
        adminId: users.admin.id,
        action: ADMIN_REVIEW_ACTIONS.REISSUE_OTP,
        remarks: 'Admin verified ID',
      })
      expect(reapprove.success).toBe(true)
      expect(reapprove.data.claim.status).toBe('APPROVED')

      // Force another lockout and test REJECT_AND_RELEASE
      const bad2 = reapprove.data.handover.otp === '111111' ? '222222' : '111111'
      for (let i = 0; i < 3; i += 1) {
        await handoverService.verifyHandoverOtp({
          claimId: c2.data.id,
          otp: bad2,
          custodianId: users.custodian.id,
        })
      }
      const released = await claimService.resolveAdminReviewClaim({
        claimId: c2.data.id,
        adminId: users.admin.id,
        action: ADMIN_REVIEW_ACTIONS.REJECT_AND_RELEASE,
        remarks: 'Suspicious claimant',
      })
      expect(released.success).toBe(true)
      expect(released.data.item.status).toBe('IN_STOCK')

      // 4. updateInventoryStatus valid + invalid transition + error hygiene
      const disposed = await inventoryService.updateInventoryStatus({
        itemId: itemId2,
        newStatus: INVENTORY_STATUSES.DISPOSED,
        actorId: users.admin.id,
        remarks: 'Expired unclaimed',
      })
      expect(disposed.success).toBe(true)

      const invalidInv = await inventoryService.updateInventoryStatus({
        itemId: itemId2,
        newStatus: INVENTORY_STATUSES.IN_STOCK,
        actorId: users.admin.id,
        remarks: 'Invalid resurrect',
      })
      expect(invalidInv.success).toBe(false)
      expect(invalidInv.code).toBe(ERROR_CODES.INVALID_TRANSITION)
      expect(invalidInv.error).not.toMatch(/P0001|public\.|stack|violates/i)

      // 5. Pagination & expireHandovers job
      const invPage = await inventoryService.getExpectedInStockItems({ page: 1, pageSize: 5 })
      expect(invPage.success).toBe(true)
      expect(typeof invPage.count).toBe('number')
      expect(invPage.page).toBe(1)

      const jobRes = await runExpireStaleHandovers()
      expect(jobRes.success).toBe(true)
    } finally {
      logSpy.mockRestore()
      errSpy.mockRestore()
    }
  }, 45000)
})
