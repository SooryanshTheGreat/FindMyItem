import crypto from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { createSessionViaAdminLink } from './lib/adminSession.mjs'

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
  const email = `smoke.${prefix}.${suffix}@demo.local`
  const password = `Sm0ke!${crypto.randomBytes(8).toString('hex')}`

  const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: `Smoke ${prefix}`, phone: '+919000000901' },
  })
  if (createErr || !created?.user) {
    throw new Error(`Failed creating test ${role}: ${createErr?.message || 'unknown'}`)
  }

  const userId = created.user.id
  await supabaseAdmin
    .from('profiles')
    .upsert({ id: userId, email, full_name: `Smoke ${prefix}`, role }, { onConflict: 'id' })

  const session = await createSessionViaAdminLink(supabaseAdmin, supabaseAnon, email)

  return {
    id: userId,
    token: session.access_token,
  }
}

async function main() {
  const createdUserIds = []
  const createdItemIds = []
  let otp1
  let otp2

  try {
    const claimant = await createAndSignInUser('member', 'claimant')
    const manualClaimant = await createAndSignInUser('member', 'manual')
    const custodian = await createAndSignInUser('custodian', 'custodian')
    const admin = await createAndSignInUser('admin', 'admin')
    createdUserIds.push(claimant.id, manualClaimant.id, custodian.id, admin.id)

    try {
      const healthUnauth = await apiCall('/api/health')
      if (healthUnauth.status !== 200 || !healthUnauth.body?.ok) {
        throw new Error(`Unexpected health response (unauth=${healthUnauth.status})`)
      }
      record('Server health check returns 200 without auth', true, `${API_BASE} (unauth=200)`)
    } catch (err) {
      record('Server health check returns 200 without auth', false, `${err.message}. Start server with: npm run dev:all`)
      process.exit(1)
    }

    // Verify protected GET API routes return 401 with no token
    const getRoutes = [
      '/api/auth/me',
      '/api/items',
      '/api/items/00000000-0000-0000-0000-000000000000/questions',
      '/api/items/00000000-0000-0000-0000-000000000000/photo',
      '/api/matches?lostItemId=00000000-0000-0000-0000-000000000000',
      '/api/claims/mine',
      '/api/admin/claims',
      '/api/admin/claims/00000000-0000-0000-0000-000000000000',
      '/api/admin/inventory',
      '/api/admin/audit',
      '/api/admin/dashboard',
    ]
    const getStatuses = []
    for (const r of getRoutes) {
      const res = await apiCall(r)
      getStatuses.push(`${r}=${res.status}`)
    }
    const allGet401 = getStatuses.every((entry) => entry.endsWith('=401'))
    record('Every GET /api route returns 401 with no token', allGet401, `${getRoutes.length} routes checked`)

    // Verify PostgREST with ANON key cannot read profiles, items, claims, or audit_logs
    const anonTables = ['profiles', 'items', 'claims', 'audit_logs']
    const anonStatuses = []
    for (const tbl of anonTables) {
      const pgRes = await fetch(`${SUPABASE_URL}/rest/v1/${tbl}?select=id&limit=1`, {
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
      })
      anonStatuses.push(`${tbl}=${pgRes.status}`)
    }
    const allAnonBlocked = anonStatuses.every((s) => s.endsWith('=401') || s.endsWith('=403'))
    record(
      'PostgREST anon key cannot read profiles, items, claims, or audit_logs',
      allAnonBlocked,
      anonStatuses.join(', ')
    )

    const today = new Date().toISOString().slice(0, 10)
    const { data: insertedItems, error: itemErr } = await supabaseAdmin
      .from('items')
      .insert([
        {
          type: 'lost',
          category: 'Electronics',
          title: 'Blue Sony Headphones',
          description: 'Wireless over-ear headphones lost near main desk',
          color: 'Blue',
          location: 'Library',
          date_lost_or_found: today,
          created_by: claimant.id,
          hidden_details: '',
          status: 'reported',
        },
        {
          type: 'found',
          category: 'Electronics',
          title: 'Sony Blue Wireless Headphones',
          description: 'Found near library main desk',
          color: 'Blue',
          location: 'Library',
          date_lost_or_found: today,
          created_by: custodian.id,
          custodian_id: custodian.id,
          status: 'in_stock',
          tag_number: `SMK-${crypto.randomBytes(3).toString('hex')}`,
          shelf_location: 'Shelf-A1',
          hidden_details: JSON.stringify({ secret_answer: 'NASA' }),
        },
        {
          type: 'found',
          category: 'Electronics',
          title: 'Blue Sony Studio Headphones',
          description: 'Second test unit for lockout flow',
          color: 'Blue',
          location: 'Library',
          date_lost_or_found: today,
          created_by: custodian.id,
          custodian_id: custodian.id,
          status: 'in_stock',
          tag_number: `SMK-${crypto.randomBytes(3).toString('hex')}`,
          shelf_location: 'Shelf-A2',
          hidden_details: JSON.stringify({ secret_answer: 'Red' }),
        },
        {
          type: 'found',
          category: 'Electronics',
          title: 'Silver Sony Headphones Case',
          description: 'Third test unit for rejection flow',
          color: 'Silver',
          location: 'Auditorium',
          date_lost_or_found: today,
          created_by: custodian.id,
          custodian_id: custodian.id,
          status: 'in_stock',
          tag_number: `SMK-${crypto.randomBytes(3).toString('hex')}`,
          shelf_location: 'Shelf-A3',
          hidden_details: JSON.stringify({ secret_answer: '7744' }),
        },
        {
          type: 'found',
          category: 'Accessories',
          title: 'Smoke Manual Claim Watch',
          description: 'Fourth test unit for manual claim with no lost report',
          color: 'Silver',
          location: 'Cafeteria',
          date_lost_or_found: today,
          created_by: custodian.id,
          custodian_id: custodian.id,
          status: 'in_stock',
          tag_number: `SMK-${crypto.randomBytes(3).toString('hex')}`,
          shelf_location: 'Shelf-A4',
          hidden_details: JSON.stringify({ secret_answer: 'Seiko' }),
        },
      ])
      .select('id, type, title')

    if (itemErr || !insertedItems || insertedItems.length !== 5) {
      throw new Error(`Failed seeding test items: ${itemErr?.message || 'insert mismatch'}`)
    }

    const lostItem = insertedItems[0]
    const foundItem1 = insertedItems[1]
    const foundItem2 = insertedItems[2]
    const foundItem3 = insertedItems[3]
    const foundItem4 = insertedItems[4]
    createdItemIds.push(lostItem.id, foundItem1.id, foundItem2.id, foundItem3.id, foundItem4.id)

    // 1. Unauthenticated call returns 401
    const unauthRes = await apiCall(`/api/matches?lostItemId=${lostItem.id}`)
    record('Unauthenticated call returns 401', unauthRes.status === 401, `HTTP ${unauthRes.status}`)

    // 2. Claimant calling admin route returns 403
    const forbiddenRes = await apiCall('/api/admin/claims', { token: claimant.token })
    record('Claimant calling admin route returns 403', forbiddenRes.status === 403, `HTTP ${forbiddenRes.status}`)

    // 3. Member with own LOST report gets 200 from GET /api/matches + High match
    const myLostRes = await apiCall('/api/items?type=LOST&mine=1&open=1', { token: claimant.token })
    const ownLostListed = (myLostRes.body?.data || []).some((i) => i.id === lostItem.id)
    const matchRes = await apiCall(`/api/matches?lostItemId=${lostItem.id}`, { token: claimant.token })
    const topMatch = (matchRes.body?.data || []).find((m) => m.item?.id === foundItem1.id)
    record(
      'Member with own LOST report gets 200 from GET /api/matches',
      myLostRes.status === 200 && ownLostListed && matchRes.status === 200 && topMatch?.confidence === 'High' && topMatch.score >= 70,
      topMatch ? `HTTP ${matchRes.status}, confidence=${topMatch.confidence}, score=${topMatch.score}` : `HTTP ${matchRes.status}`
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

    // 8. Handover with correct OTP marks completed and returned
    const goodHandover = await apiCall('/api/handover/verify', {
      method: 'POST',
      token: custodian.token,
      body: { claimId: claim1.id, otp: otp1, idVerified: true, remarks: 'ID checked' },
    })
    record(
      'Handover with correct OTP marks completed and returned',
      goodHandover.status === 200 &&
        goodHandover.body?.data?.claim?.claim_status === 'completed' &&
        goodHandover.body?.data?.item?.status === 'returned',
      `claim=${goodHandover.body?.data?.claim?.claim_status}, item=${goodHandover.body?.data?.item?.status}`
    )

    // 9. Replaying the OTP fails
    const replayRes = await apiCall('/api/handover/verify', {
      method: 'POST',
      token: custodian.token,
      body: { claimId: claim1.id, otp: otp1, idVerified: true },
    })
    record('Replaying used OTP fails', replayRes.status >= 400 && replayRes.status < 500, `HTTP ${replayRes.status}`)

    // 10. 3 wrong OTPs on a second claim lock into admin_review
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
      .select('claim_status')
      .eq('id', claim2.id)
      .single()

    record(
      '3 wrong OTPs lock second claim into admin_review',
      lockStatuses[0] === 400 &&
        lockStatuses[1] === 400 &&
        lockStatuses[2] === 423 &&
        lastBody?.code === 'OTP_LOCKED' &&
        lockedClaimRow?.claim_status === 'admin_review',
      `statuses=[${lockStatuses.join(',')}], claimStatus=${lockedClaimRow?.claim_status}`
    )

    // 11. Admin rejects a claim with a reason; claimant sees rejected + reason; handover fails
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
      'Admin rejects claim with reason, claimant sees rejected + reason, handover blocked',
      rejectRes.status === 200 &&
        rejectedInMine?.claim_status === 'rejected' &&
        rejectedInMine?.admin_remarks === rejectReason &&
        handoverRejectedRes.status >= 400 &&
        handoverRejectedRes.status < 500,
      `reject=${rejectRes.status}, mineStatus=${rejectedInMine?.claim_status}, handover=${handoverRejectedRes.status}`
    )

    // 12. Item can no longer be claimed after it is returned
    const claimReturnedRes = await apiCall('/api/claims', {
      method: 'POST',
      token: claimant.token,
      body: { itemId: foundItem1.id, answers: { secret_answer: 'NASA' } },
    })
    record(
      'Claiming a returned item fails',
      claimReturnedRes.status >= 400 && claimReturnedRes.status < 500,
      `HTTP ${claimReturnedRes.status}, code=${claimReturnedRes.body?.code}`
    )

    // 13. Manually moving a returned item back to in_stock via inventory route fails
    const revertReturnedRes = await apiCall(`/api/admin/inventory/${foundItem1.id}/status`, {
      method: 'POST',
      token: admin.token,
      body: { status: 'in_stock', remarks: 'Attempt invalid revert from returned' },
    })
    record(
      'Moving returned item back to in_stock fails',
      revertReturnedRes.status === 409 && revertReturnedRes.body?.code === 'INVALID_TRANSITION',
      `HTTP ${revertReturnedRes.status}, code=${revertReturnedRes.body?.code}`
    )

    // 14. Manual claim from item page with NO lost report succeeds
    const manualQuestionsRes = await apiCall(`/api/items/${foundItem4.id}/questions`, {
      token: manualClaimant.token,
    })
    const manualClaimRes = await apiCall('/api/claims', {
      method: 'POST',
      token: manualClaimant.token,
      body: { itemId: foundItem4.id, answers: { secret_answer: 'Seiko' } },
    })
    record(
      'Manual claim from item page with NO lost report succeeds',
      manualQuestionsRes.status === 200 && manualClaimRes.status === 201 && Boolean(manualClaimRes.body?.data?.id),
      `questions=${manualQuestionsRes.status}, claim=${manualClaimRes.status}`
    )

    // 15. Reporter claiming their own FOUND item is blocked
    const selfClaimRes = await apiCall('/api/claims', {
      method: 'POST',
      token: custodian.token,
      body: { itemId: foundItem4.id, answers: { secret_answer: 'Seiko' } },
    })
    record(
      'Reporter claiming their own FOUND item is blocked',
      selfClaimRes.status === 403 && selfClaimRes.body?.code === 'UNAUTHORIZED',
      `HTTP ${selfClaimRes.status}, code=${selfClaimRes.body?.code}`
    )

    // 14. Audit rows exist for approval, rejection, handover, lockout with no plaintext OTP anywhere
    const auditRes = await apiCall('/api/admin/audit?pageSize=50', { token: admin.token })
    const allLogs = auditRes.body?.data || []
    const relevantIds = new Set([claim1.id, claim2.id, claim3.id, foundItem1.id, foundItem2.id, foundItem3.id])
    const relevantLogs = allLogs.filter(
      (l) => relevantIds.has(l.entity_id) || relevantIds.has(l.details?.claim_id) || relevantIds.has(l.details?.item_id)
    )
    const actions = new Set(relevantLogs.map((l) => l.action))
    const hasApproval = actions.has('claim_decided') && actions.has('handover_created')
    const hasHandover = actions.has('handover_verified') && actions.has('item_status_changed')
    const hasLockout = actions.has('handover_failed')

    const serializedAudit = JSON.stringify(allLogs)
    const otpLeakedInAudit =
      (otp1 && serializedAudit.includes(otp1)) || (otp2 && serializedAudit.includes(otp2))

    record(
      'Audit rows exist for approval/rejection/handover/lockout without plaintext OTP',
      auditRes.status === 200 && hasApproval && hasHandover && hasLockout && !otpLeakedInAudit,
      `approval=${hasApproval}, handover=${hasHandover}, lockout=${hasLockout}, otpLeaked=${Boolean(otpLeakedInAudit)}`
    )

    // 15. Error responses contain no raw Postgres text or internal table names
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

    // 21. Phone numbers appear in no general API response (items, matches, claims, audit)
    const probeEndpoints = [
      ['/api/items', claimant.token],
      ['/api/claims/mine', claimant.token],
      ['/api/admin/claims', admin.token],
      ['/api/admin/inventory', custodian.token],
      ['/api/admin/audit', admin.token],
      ['/api/notifications', claimant.token],
    ]
    const phoneLeaks = []
    for (const [ep, tok] of probeEndpoints) {
      const r = await apiCall(ep, { token: tok })
      const raw = JSON.stringify(r.body || {})
      if (/\+91[6-9]\d{9}/.test(raw)) phoneLeaks.push(ep)
    }
    record(
      'Phone numbers appear in no other API response',
      phoneLeaks.length === 0,
      phoneLeaks.length === 0 ? `checked ${probeEndpoints.length} endpoints` : `leaked=${phoneLeaks.join(',')}`
    )
  } finally {
    for (const itemId of createdItemIds) {
      try {
        await supabaseAdmin.from('items').update({ active_claim_id: null }).eq('id', itemId)
        await supabaseAdmin.from('claims').delete().eq('item_id', itemId)
        await supabaseAdmin.from('items').delete().eq('id', itemId)
      } catch {
        // Ignore cleanup errors
      }
    }
    for (const uid of createdUserIds) {
      try {
        await supabaseAdmin.auth.admin.deleteUser(uid)
      } catch {
        // Ignore cleanup errors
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
