import crypto from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

const API_BASE = process.env.API_BASE_URL || 'http://localhost:3001'
const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('FAIL: Missing SUPABASE_URL, SUPABASE_ANON_KEY, or SUPABASE_SERVICE_ROLE_KEY in environment.')
  process.exit(1)
}

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const supabaseAnon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const results = []
const errorMessagesSeen = []

function record(name, passed, detail = '') {
  results.push({ name, passed, detail })
  const tag = passed ? 'PASS' : 'FAIL'
  console.log(`${tag}: ${name}${detail ? ` — ${detail}` : ''}`)
}

async function apiCall(path, { method = 'GET', token = null, body = null } = {}) {
  const headers = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok && typeof json?.error === 'string') {
    errorMessagesSeen.push({ path, status: res.status, error: json.error })
  }
  return { status: res.status, body: json }
}

async function createAndSignInUser(role, prefix) {
  const suffix = crypto.randomBytes(5).toString('hex')
  const email = `smoke.${prefix}.${suffix}@example.com`
  const password = `Sm0ke!${crypto.randomBytes(8).toString('hex')}`

  const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: `Smoke ${prefix}` },
  })
  if (createErr || !created?.user) {
    throw new Error(`Failed creating test ${role}: ${createErr?.message || 'unknown'}`)
  }

  const userId = created.user.id
  await supabaseAdmin
    .from('profiles')
    .upsert({ id: userId, email, full_name: `Smoke ${prefix}`, role }, { onConflict: 'id' })

  const { data: signInData, error: signInErr } = await supabaseAnon.auth.signInWithPassword({
    email,
    password,
  })
  if (signInErr || !signInData?.session?.access_token) {
    throw new Error(`Failed signing in test ${role}: ${signInErr?.message || 'no token'}`)
  }

  return {
    id: userId,
    token: signInData.session.access_token,
  }
}

async function main() {
  // 0. Health check against running server
  try {
    const health = await fetch(`${API_BASE}/api/health`)
    const healthJson = await health.json()
    if (!health.ok || !healthJson?.ok) {
      throw new Error(`Unexpected health response (${health.status})`)
    }
    record('Server health check', true, API_BASE)
  } catch (err) {
    record('Server health check', false, `${err.message}. Start server with: npm run dev:server`)
    process.exit(1)
  }

  const createdUserIds = []
  const createdItemIds = []
  let otp1
  let otp2

  try {
    const claimant = await createAndSignInUser('MEMBER', 'claimant')
    const custodian = await createAndSignInUser('CUSTODIAN', 'custodian')
    const admin = await createAndSignInUser('ADMIN', 'admin')
    createdUserIds.push(claimant.id, custodian.id, admin.id)

    const today = new Date().toISOString().slice(0, 10)
    const { data: insertedItems, error: itemErr } = await supabaseAdmin
      .from('items')
      .insert([
        {
          type: 'LOST',
          category: 'Electronics',
          title: 'Blue Sony Headphones',
          description: 'Wireless over-ear headphones lost near main desk',
          color: 'Blue',
          location: 'Library',
          date_reported: today,
          reporter_id: claimant.id,
          status: 'REPORTED',
        },
        {
          type: 'FOUND',
          category: 'Electronics',
          title: 'Sony Blue Wireless Headphones',
          description: 'Found near library main desk',
          color: 'Blue',
          location: 'Library',
          date_reported: today,
          reporter_id: custodian.id,
          custodian_id: custodian.id,
          status: 'IN_STOCK',
          tag_number: `SMK-${crypto.randomBytes(3).toString('hex')}`,
          shelf_location: 'Shelf-A1',
          private_details: {
            secret_question: 'What sticker is on the left cup?',
            secret_answer: 'NASA',
          },
        },
        {
          type: 'FOUND',
          category: 'Electronics',
          title: 'Blue Sony Studio Headphones',
          description: 'Second test unit for lockout flow',
          color: 'Blue',
          location: 'Library',
          date_reported: today,
          reporter_id: custodian.id,
          custodian_id: custodian.id,
          status: 'IN_STOCK',
          tag_number: `SMK-${crypto.randomBytes(3).toString('hex')}`,
          shelf_location: 'Shelf-A2',
          private_details: {
            secret_question: 'Case zipper color?',
            secret_answer: 'Red',
          },
        },
        {
          type: 'FOUND',
          category: 'Electronics',
          title: 'Silver Sony Headphones Case',
          description: 'Third test unit for rejection flow',
          color: 'Silver',
          location: 'Auditorium',
          date_reported: today,
          reporter_id: custodian.id,
          custodian_id: custodian.id,
          status: 'IN_STOCK',
          tag_number: `SMK-${crypto.randomBytes(3).toString('hex')}`,
          shelf_location: 'Shelf-A3',
          private_details: {
            secret_question: 'Serial suffix?',
            secret_answer: '7744',
          },
        },
      ])
      .select('id, type, title')

    if (itemErr || !insertedItems || insertedItems.length !== 4) {
      throw new Error(`Failed seeding test items: ${itemErr?.message || 'insert mismatch'}`)
    }

    const lostItem = insertedItems[0]
    const foundItem1 = insertedItems[1]
    const foundItem2 = insertedItems[2]
    const foundItem3 = insertedItems[3]
    createdItemIds.push(lostItem.id, foundItem1.id, foundItem2.id, foundItem3.id)

    // 1. Unauthenticated call returns 401
    const unauthRes = await apiCall(`/api/matches?lostItemId=${lostItem.id}`)
    record('Unauthenticated call returns 401', unauthRes.status === 401, `HTTP ${unauthRes.status}`)

    // 2. Claimant calling admin route returns 403
    const forbiddenRes = await apiCall('/api/admin/claims', { token: claimant.token })
    record('Claimant calling admin route returns 403', forbiddenRes.status === 403, `HTTP ${forbiddenRes.status}`)

    // 3. Matching returns expected High match
    const matchRes = await apiCall(`/api/matches?lostItemId=${lostItem.id}`, { token: claimant.token })
    const topMatch = (matchRes.body?.data || []).find((m) => m.item?.id === foundItem1.id)
    record(
      'Matching returns expected High match',
      matchRes.status === 200 && topMatch?.confidence === 'High' && topMatch.score >= 70,
      topMatch ? `confidence=${topMatch.confidence}, score=${topMatch.score}` : 'match not found'
    )

    // 4. Claim submits
    const submit1 = await apiCall('/api/claims', {
      method: 'POST',
      token: claimant.token,
      body: { itemId: foundItem1.id, answers: { secret_answer: 'NASA' } },
    })
    const claim1 = submit1.body?.data
    record('Claim submits', submit1.status === 201 && Boolean(claim1?.id), `HTTP ${submit1.status}`)

    // 5. Duplicate claim fails
    const dupRes = await apiCall('/api/claims', {
      method: 'POST',
      token: claimant.token,
      body: { itemId: foundItem1.id, answers: { secret_answer: 'NASA' } },
    })
    record(
      'Duplicate claim fails',
      dupRes.status === 409 && dupRes.body?.code === 'DUPLICATE_CLAIM',
      `HTTP ${dupRes.status}, code=${dupRes.body?.code}`
    )

    // 6. Admin approves and receives OTP
    const approve1 = await apiCall(`/api/admin/claims/${claim1.id}/review`, {
      method: 'POST',
      token: admin.token,
      body: { action: 'approve', remarks: 'Ownership verified' },
    })
    otp1 = approve1.body?.data?.handover?.otp || null
    record(
      'Admin approves claim and receives 6-digit OTP',
      approve1.status === 200 && typeof otp1 === 'string' && /^\d{6}$/.test(otp1),
      `HTTP ${approve1.status}`
    )

    // 7. Handover with wrong OTP and SQLi payload fails
    const wrongOtp1 = otp1 === '000000' ? '111111' : '000000'
    const badOtpRes = await apiCall('/api/handover/verify', {
      method: 'POST',
      token: custodian.token,
      body: { claimId: claim1.id, otp: wrongOtp1, idVerified: true },
    })
    const sqliOtpRes = await apiCall('/api/handover/verify', {
      method: 'POST',
      token: custodian.token,
      body: { claimId: claim1.id, otp: "' OR '1'='1", idVerified: true },
    })
    record(
      "Wrong OTP and \"' OR '1'='1\" fail safely",
      badOtpRes.status === 400 && sqliOtpRes.status === 400,
      `wrong=${badOtpRes.status}, sqli=${sqliOtpRes.status}`
    )

    // 8. Handover with correct OTP marks COMPLETED and RETURNED
    const goodHandover = await apiCall('/api/handover/verify', {
      method: 'POST',
      token: custodian.token,
      body: { claimId: claim1.id, otp: otp1, idVerified: true, remarks: 'ID checked' },
    })
    record(
      'Handover with correct OTP marks COMPLETED and RETURNED',
      goodHandover.status === 200 &&
        goodHandover.body?.data?.claim?.status === 'COMPLETED' &&
        goodHandover.body?.data?.item?.status === 'RETURNED',
      `claim=${goodHandover.body?.data?.claim?.status}, item=${goodHandover.body?.data?.item?.status}`
    )

    // 9. Replaying the OTP fails
    const replayRes = await apiCall('/api/handover/verify', {
      method: 'POST',
      token: custodian.token,
      body: { claimId: claim1.id, otp: otp1, idVerified: true },
    })
    record('Replaying used OTP fails', replayRes.status >= 400 && replayRes.status < 500, `HTTP ${replayRes.status}`)

    // 10. 3 wrong OTPs on a second claim lock into ADMIN_REVIEW
    const submit2 = await apiCall('/api/claims', {
      method: 'POST',
      token: claimant.token,
      body: { itemId: foundItem2.id, answers: { secret_answer: 'Red' } },
    })
    const claim2 = submit2.body?.data
    const approve2 = await apiCall(`/api/admin/claims/${claim2.id}/review`, {
      method: 'POST',
      token: admin.token,
      body: { action: 'approve', remarks: 'Approved for lockout test' },
    })
    otp2 = approve2.body?.data?.handover?.otp || null

    const wrongCandidates = ["' OR '1'='1", '000000', '111111', '222222'].filter((v) => v !== otp2).slice(0, 3)
    const lockStatuses = []
    let lastBody = null
    for (const bad of wrongCandidates) {
      const attempt = await apiCall('/api/handover/verify', {
        method: 'POST',
        token: custodian.token,
        body: { claimId: claim2.id, otp: bad, idVerified: true },
      })
      lockStatuses.push(attempt.status)
      lastBody = attempt.body
    }
    const { data: lockedClaimRow } = await supabaseAdmin
      .from('claims')
      .select('status')
      .eq('id', claim2.id)
      .single()

    record(
      '3 wrong OTPs lock second claim into ADMIN_REVIEW',
      lockStatuses[0] === 400 &&
        lockStatuses[1] === 400 &&
        lockStatuses[2] === 423 &&
        lastBody?.code === 'OTP_LOCKED' &&
        lockedClaimRow?.status === 'ADMIN_REVIEW',
      `statuses=[${lockStatuses.join(',')}], claimStatus=${lockedClaimRow?.status}`
    )

    // 11. Admin rejects a claim with a reason; claimant sees REJECTED + reason; handover fails
    const rejectReason = 'Does not match serial suffix'
    const submit3 = await apiCall('/api/claims', {
      method: 'POST',
      token: claimant.token,
      body: { itemId: foundItem3.id, answers: { secret_answer: '0000' } },
    })
    const claim3 = submit3.body?.data
    const rejectRes = await apiCall(`/api/admin/claims/${claim3.id}/review`, {
      method: 'POST',
      token: admin.token,
      body: { action: 'reject', remarks: rejectReason },
    })
    const myClaimsRes = await apiCall('/api/claims/mine', { token: claimant.token })
    const rejectedInMine = (myClaimsRes.body?.data || []).find((c) => c.id === claim3.id)
    const handoverRejectedRes = await apiCall('/api/handover/verify', {
      method: 'POST',
      token: custodian.token,
      body: { claimId: claim3.id, otp: '123456', idVerified: true },
    })
    record(
      'Admin rejects claim with reason, claimant sees REJECTED + reason, handover blocked',
      rejectRes.status === 200 &&
        rejectedInMine?.status === 'REJECTED' &&
        rejectedInMine?.admin_remarks === rejectReason &&
        handoverRejectedRes.status >= 400 &&
        handoverRejectedRes.status < 500,
      `reject=${rejectRes.status}, mineStatus=${rejectedInMine?.status}, handover=${handoverRejectedRes.status}`
    )

    // 12. Item can no longer be claimed after it is RETURNED
    const claimReturnedRes = await apiCall('/api/claims', {
      method: 'POST',
      token: claimant.token,
      body: { itemId: foundItem1.id, answers: { secret_answer: 'NASA' } },
    })
    record(
      'Claiming a RETURNED item fails',
      claimReturnedRes.status >= 400 && claimReturnedRes.status < 500,
      `HTTP ${claimReturnedRes.status}, code=${claimReturnedRes.body?.code}`
    )

    // 13. Manually moving a RETURNED item back to IN_STOCK via inventory route fails
    const revertReturnedRes = await apiCall(`/api/admin/inventory/${foundItem1.id}/status`, {
      method: 'POST',
      token: admin.token,
      body: { status: 'IN_STOCK', remarks: 'Attempt invalid revert from RETURNED' },
    })
    record(
      'Moving RETURNED item back to IN_STOCK fails',
      revertReturnedRes.status === 409 && revertReturnedRes.body?.code === 'INVALID_TRANSITION',
      `HTTP ${revertReturnedRes.status}, code=${revertReturnedRes.body?.code}`
    )

    // 14. Audit rows exist for approval, rejection, handover, lockout with no plaintext OTP anywhere
    const auditRes = await apiCall('/api/admin/audit?pageSize=50', { token: admin.token })
    const allLogs = auditRes.body?.data || []
    const relevantLogs = allLogs.filter(
      (l) =>
        l.claim_id === claim1.id ||
        l.claim_id === claim2.id ||
        l.claim_id === claim3.id ||
        l.item_id === foundItem1.id ||
        l.item_id === foundItem2.id ||
        l.item_id === foundItem3.id
    )
    const actions = new Set(relevantLogs.map((l) => l.action_type))
    const hasApproval = actions.has('CLAIM_APPROVED')
    const hasRejection = actions.has('CLAIM_REJECTED')
    const hasHandover = actions.has('OTP_VERIFIED') && actions.has('ITEM_HANDED_OVER')
    const hasLockout = actions.has('OTP_LOCKED_ADMIN_REVIEW')

    const serializedAudit = JSON.stringify(allLogs)
    const otpLeakedInAudit =
      (otp1 && serializedAudit.includes(otp1)) || (otp2 && serializedAudit.includes(otp2))

    record(
      'Audit rows exist for approval/rejection/handover/lockout without plaintext OTP',
      auditRes.status === 200 && hasApproval && hasRejection && hasHandover && hasLockout && !otpLeakedInAudit,
      `approval=${hasApproval}, rejection=${hasRejection}, handover=${hasHandover}, lockout=${hasLockout}, otpLeaked=${Boolean(otpLeakedInAudit)}`
    )

    // 12. Error responses contain no raw Postgres text or internal table names
    const leakPattern =
      /sqlstate|pgrst|violates|relation\s+"|public\.|duplicate key|constraint\s+"|pg_|audit_logs|handovers/i
    const leakyErrors = errorMessagesSeen.filter((e) => leakPattern.test(e.error))
    record(
      'Error responses contain no raw Postgres text or internal table names',
      leakyErrors.length === 0,
      leakyErrors.length === 0
        ? `checked ${errorMessagesSeen.length} error responses`
        : `leaks=${JSON.stringify(leakyErrors)}`
    )
  } finally {
    // Best-effort cleanup (audit_logs rows are intentionally immutable)
    for (const itemId of createdItemIds) {
      try {
        await supabaseAdmin.from('items').update({ active_claim_id: null }).eq('id', itemId)
        await supabaseAdmin.from('claims').delete().eq('item_id', itemId)
        await supabaseAdmin.from('items').delete().eq('id', itemId)
      } catch {
        // Ignore FK restriction from immutable audit_logs
      }
    }
    for (const uid of createdUserIds) {
      try {
        await supabaseAdmin.auth.admin.deleteUser(uid)
      } catch {
        // Ignore cleanup errors on immutable audit references
      }
    }
  }

  const failed = results.filter((r) => !r.passed)
  console.log(`\nSmoke Summary: ${results.length - failed.length}/${results.length} passed`)
  if (failed.length > 0) {
    process.exit(1)
  }
}

main().catch((err) => {
  console.error('FAIL: Unhandled smoke error:', err.message)
  process.exit(1)
})
