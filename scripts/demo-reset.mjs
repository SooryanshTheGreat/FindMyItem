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
  'Black wireless earbuds',
  'Blue Hydro Flask water bottle',
  'Student ID card',
  'Grey laptop charger',
]

async function main() {
  const { data: profiles } = await supabaseAdmin
    .from('profiles')
    .select('id, email')
    .in('email', ['demo.claimant@demo.local', 'demo.custodian@demo.local', 'demo.finder5@demo.local', 'demo.finder6@demo.local'])

  const claimant = (profiles || []).find((p) => p.email === 'demo.claimant@demo.local')
  const custodian = (profiles || []).find((p) => p.email === 'demo.custodian@demo.local')
  const lostOwnerIds = (profiles || [])
    .filter((p) => p.email !== 'demo.custodian@demo.local')
    .map((p) => p.id)

  // Only reset active demo FOUND items (`DEMO-FOUND-%`, `DEMO-PROXY-%`) and 4 demo LOST items.
  // Never deletes `audit_logs` and never recreates `DEMO-RET-%` returned history.
  const { data: demoFound } = await supabaseAdmin
    .from('items')
    .select('id, tag_number')
    .or('tag_number.like.DEMO-FOUND-%,tag_number.like.DEMO-PROXY-%')

  const { data: demoLost } = lostOwnerIds.length
    ? await supabaseAdmin
        .from('items')
        .select('id, title')
        .eq('type', 'lost')
        .in('created_by', lostOwnerIds)
        .in('title', DEMO_LOST_TITLES)
    : { data: [] }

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
        status: 'in_stock',
        active_claim_id: null,
        pre_claim_status: null,
        ...(custodian?.id ? { custodian_id: custodian.id } : {}),
      })
      .in('id', demoFound.map((f) => f.id))
  }

  // Restore the single PENDING claim on DEMO-FOUND-005 ("Brown leather wallet")
  const wallet = (demoFound || []).find((f) => f.tag_number === 'DEMO-FOUND-005')
  if (wallet && claimant?.id) {
    const res = await claimService.submitClaim({
      itemId: wallet.id,
      claimantId: claimant.id,
      answers: { q_1: 'Metro transit card' },
    })
    if (!res.success) {
      throw new Error(`Failed restoring pending claim on Brown leather wallet: ${res.error}`)
    }
  }

  console.log(
    `[demo:reset] Reset ${demoLost?.length || 0} lost + ${demoFound?.length || 0} found demo items, restored 1 pending wallet claim; audit_logs and returned items untouched.`
  )
}

main().catch((err) => {
  console.error('[demo:reset] Failed:', err.message)
  process.exit(1)
})
