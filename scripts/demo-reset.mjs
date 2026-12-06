import { createClient } from '@supabase/supabase-js'
import { claimService } from '../src/services/claimService.js'

if (process.env.NODE_ENV === 'production') {
  console.error('[demo:reset] REFUSED: Cannot run in NODE_ENV=production.')
  process.exit(1)
}

if (process.env.ALLOW_DESTRUCTIVE_DB_TESTS !== '1') {
  console.error('[demo:reset] REFUSED: Set ALLOW_DESTRUCTIVE_DB_TESTS=1 to reset demo state.')
  process.exit(1)
}

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('[demo:reset] ERROR: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.')
  process.exit(1)
}

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const DEMO_LOST_TITLES = [
  'Black boAt Airdopes case',
  'Navy Milton water bottle with a dent',
  'Grey Dell laptop charger 65W',
  'Student ID card',
  'Blue Wildcraft backpack',
  'Green Yonex badminton racket',
  'Yellow umbrella with wooden handle',
  'Purple eyeglasses in hard case',
]

async function main() {
  const { data: profiles } = await supabaseAdmin
    .from('profiles')
    .select('id, email')
    .in('email', [
      'demo.custodian@demo.local',
      'student1@demo.local',
      'student2@demo.local',
      'student3@demo.local',
      'student4@demo.local',
    ])

  const byEmail = new Map((profiles || []).map((p) => [p.email, p.id]))
  const custodianId = byEmail.get('demo.custodian@demo.local')

  // Reset only active demo FOUND items (`DEMO-FOUND-%`, `DEMO-PROXY-%`) and 8 demo LOST items.
  // Never deletes `audit_logs` and never touches `DEMO-RET-%` returned history.
  const { data: demoFound } = await supabaseAdmin
    .from('items')
    .select('id, tag_number')
    .or('tag_number.like.DEMO-FOUND-%,tag_number.like.DEMO-PROXY-%')

  const { data: demoLost } = await supabaseAdmin
    .from('items')
    .select('id, title')
    .eq('type', 'lost')
    .in('title', DEMO_LOST_TITLES)

  const activeItemIds = [
    ...new Set([...(demoFound || []).map((f) => f.id), ...(demoLost || []).map((l) => l.id)]),
  ]

  if (activeItemIds.length > 0) {
    await supabaseAdmin
      .from('items')
      .update({ active_claim_id: null, pre_claim_status: null })
      .in('id', activeItemIds)

    const { data: activeClaims } = await supabaseAdmin
      .from('claims')
      .select('id')
      .in('item_id', activeItemIds)

    const claimIds = (activeClaims || []).map((c) => c.id)
    if (claimIds.length > 0) {
      await supabaseAdmin.from('handovers').delete().in('claim_id', claimIds)
    }
    await supabaseAdmin.from('handovers').delete().in('item_id', activeItemIds)
    if (claimIds.length > 0) {
      await supabaseAdmin.from('claims').delete().in('id', claimIds)
    }
  }

  if (demoLost && demoLost.length > 0) {
    await supabaseAdmin
      .from('items')
      .update({ status: 'reported', active_claim_id: null, pre_claim_status: null })
      .in('id', demoLost.map((l) => l.id))
  }

  if (demoFound && demoFound.length > 0) {
    await supabaseAdmin
      .from('items')
      .update({
        status: 'in_custody',
        active_claim_id: null,
        pre_claim_status: null,
        ...(custodianId ? { custodian_id: custodianId } : {}),
      })
      .in('id', demoFound.map((f) => f.id))
  }

  // Restore the 3 pending claims on DEMO-FOUND-003..005
  const pendingTargets = [
    { tag: 'DEMO-FOUND-003', email: 'student2@demo.local', answers: { q_1: 'Bottom right rim', q_2: 'D.M.' } },
    { tag: 'DEMO-FOUND-004', email: 'student3@demo.local', answers: { q_1: 'Formula for Laplace transform', q_2: 'Yellow tape' } },
    { tag: 'DEMO-FOUND-005', email: 'student4@demo.local', answers: { q_1: 'Metro smart card', q_2: 'Passport photo and library receipt' } },
  ]
  for (const pt of pendingTargets) {
    const item = (demoFound || []).find((f) => f.tag_number === pt.tag)
    const claimantId = byEmail.get(pt.email)
    if (item && claimantId) {
      const res = await claimService.submitClaim({ itemId: item.id, claimantId, answers: pt.answers })
      if (!res.success) throw new Error(`Failed restoring pending claim on ${pt.tag}: ${res.error}`)
    }
  }

  // Restore the 3 awaiting-drop-off demo items (DR-DEMO01..03) back to awaiting state
  await supabaseAdmin
    .from('items')
    .update({
      status: 'reported',
      received_at: null,
      received_by: null,
      receipt_id: null,
      custodian_id: null,
      shelf_location: null,
      tag_number: null,
      is_dropoff_expired: false,
      active_claim_id: null,
      pre_claim_status: null,
      dropoff_deadline: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
    })
    .in('dropoff_ref', ['DR-DEMO01', 'DR-DEMO02', 'DR-DEMO03'])

  console.log(
    `[demo:reset] Reset ${demoLost?.length || 0} lost + ${demoFound?.length || 0} found demo items, restored 3 pending claims & 3 awaiting drop-offs; audit_logs and returned items untouched.`
  )
}

main().catch((err) => {
  console.error('[demo:reset] ERROR:', err.message)
  process.exit(1)
})
