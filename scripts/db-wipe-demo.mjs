import { createClient } from '@supabase/supabase-js'
import { connectPgWithSsl } from './db-run.mjs'

if (process.env.NODE_ENV === 'production') {
  console.error('[db:wipe] REFUSED: Cannot run in NODE_ENV=production.')
  process.exit(1)
}

if (process.env.ALLOW_DESTRUCTIVE_DB_TESTS !== '1') {
  console.error('[db:wipe] REFUSED: ALLOW_DESTRUCTIVE_DB_TESTS=1 is required.')
  process.exit(1)
}

const DATABASE_URL = process.env.DATABASE_URL
const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!DATABASE_URL || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('[db:wipe] ERROR: DATABASE_URL, SUPABASE_URL, and SUPABASE_SERVICE_ROLE_KEY are required.')
  process.exit(1)
}

const targetHost = new URL(DATABASE_URL).hostname
if (process.env.RESET_CONFIRM_HOST !== targetHost) {
  console.error(`[db:wipe] REFUSED: Set RESET_CONFIRM_HOST=${targetHost} to confirm wiping ${targetHost}.`)
  process.exit(1)
}

const wipeAllUsers = process.env.WIPE_ALL_USERS === '1'
const keepEmails = [...new Set(
  String(process.env.KEEP_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
)]

if (keepEmails.length === 0 && !wipeAllUsers) {
  console.error('[db:wipe] REFUSED: KEEP_EMAILS is empty. Set KEEP_EMAILS or set WIPE_ALL_USERS=1.')
  process.exit(1)
}

const APP_TABLES = [
  'public.audit_logs',
  'public.handover_verification_attempts',
  'public.points_events',
  'public.handovers',
  'public.matches',
  'public.claims',
  'public.notifications',
  'public.staff_lookup_logs',
  'public.items',
  'public.proxy_reporters',
  'public.profile_contacts',
  'public.profiles',
  'auth.users',
]

async function getCounts(client) {
  const counts = {}
  for (const tbl of APP_TABLES) {
    const res = await client.query(`SELECT count(*)::int AS n FROM ${tbl}`)
    counts[tbl] = res.rows[0].n
  }
  return counts
}

async function listAllStoragePaths(supabaseAdmin, bucket, prefix = '') {
  const paths = []
  let offset = 0
  while (true) {
    const { data, error } = await supabaseAdmin.storage.from(bucket).list(prefix, {
      limit: 100,
      offset,
    })
    if (error) throw new Error(`Storage list failed (${bucket}/${prefix}): ${error.message}`)
    if (!data || data.length === 0) break

    for (const entry of data) {
      const fullPath = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.id === null) {
        paths.push(...(await listAllStoragePaths(supabaseAdmin, bucket, fullPath)))
      } else {
        paths.push(fullPath)
      }
    }
    if (data.length < 100) break
    offset += 100
  }
  return paths
}

async function main() {
  const { client, sslMode } = await connectPgWithSsl(DATABASE_URL)
  console.log(`[db:wipe] Target host: ${targetHost} (${sslMode})`)

  try {
    const beforeCounts = await getCounts(client)
    console.log('[db:wipe] Counts BEFORE:', JSON.stringify(beforeCounts))

    let keepIds = []
    if (keepEmails.length > 0) {
      const { rows: keptAuthRows } = await client.query(
        `SELECT id, lower(email) AS email FROM auth.users WHERE lower(email) = ANY($1::text[])`,
        [keepEmails]
      )
      const foundEmails = new Set(keptAuthRows.map((r) => r.email))
      const missingEmails = keepEmails.filter((e) => !foundEmails.has(e))
      if (missingEmails.length > 0) {
        throw new Error(`KEEP_EMAILS missing from auth.users: ${missingEmails.join(', ')}`)
      }
      keepIds = keptAuthRows.map((r) => r.id)
      const { rows: keptProfiles } = await client.query(
        `SELECT lower(email) AS email, role FROM public.profiles WHERE id = ANY($1::uuid[]) ORDER BY email`,
        [keepIds]
      )
      console.log('[db:wipe] KEEP_EMAILS surviving:', JSON.stringify(keptProfiles))
    } else {
      console.log('[db:wipe] WIPE_ALL_USERS=1: deleting ALL auth.users and profiles.')
    }
    console.log(`[db:wipe] auth.users to delete: ${beforeCounts['auth.users'] - keepIds.length}`)

    await client.query('BEGIN')
    try {
      await client.query(`ALTER TABLE public.audit_logs DISABLE TRIGGER trg_audit_logs_no_update_delete_stmt`)
      await client.query(`ALTER TABLE public.audit_logs DISABLE TRIGGER trg_audit_logs_no_truncate`)

      await client.query(`DELETE FROM public.audit_logs`)
      await client.query(`DELETE FROM public.handover_verification_attempts`)
      await client.query(`DELETE FROM public.points_events`)
      await client.query(`DELETE FROM public.handovers`)
      await client.query(`DELETE FROM public.matches`)
      await client.query(`UPDATE public.items SET active_claim_id = NULL`)
      await client.query(`DELETE FROM public.claims`)
      await client.query(`DELETE FROM public.notifications`)
      await client.query(`DELETE FROM public.staff_lookup_logs`)
      await client.query(`DELETE FROM public.items`)
      await client.query(`DELETE FROM public.proxy_reporters`)
      await client.query(`DELETE FROM public.profile_contacts`)
      if (keepIds.length > 0) {
        await client.query(`DELETE FROM public.profiles WHERE id <> ALL($1::uuid[])`, [keepIds])
        await client.query(`DELETE FROM auth.users WHERE id <> ALL($1::uuid[])`, [keepIds])
      } else {
        await client.query(`DELETE FROM public.profiles`)
        await client.query(`DELETE FROM auth.users`)
      }

      await client.query(`ALTER TABLE public.audit_logs ENABLE TRIGGER trg_audit_logs_no_update_delete_stmt`)
      await client.query(`ALTER TABLE public.audit_logs ENABLE TRIGGER trg_audit_logs_no_truncate`)
      await client.query('COMMIT')
    } catch (txErr) {
      try {
        await client.query('ROLLBACK')
      } catch {
        // ignore rollback error
      }
      throw txErr
    }

    // Clear all objects in item-images storage bucket via Storage API
    const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    const objectPaths = await listAllStoragePaths(supabaseAdmin, 'item-images')
    for (let i = 0; i < objectPaths.length; i += 100) {
      const batch = objectPaths.slice(i, i + 100)
      const { error: rmErr } = await supabaseAdmin.storage.from('item-images').remove(batch)
      if (rmErr) throw new Error(`Storage remove failed: ${rmErr.message}`)
    }
    console.log(`[db:wipe] Removed ${objectPaths.length} object(s) from item-images bucket.`)

    // Proof checks
    const afterCounts = await getCounts(client)
    console.log('[db:wipe] Counts AFTER:', JSON.stringify(afterCounts))
    const nonZeroData = Object.entries(afterCounts).filter(
      ([tbl, n]) => tbl !== 'public.profiles' && tbl !== 'auth.users' && n !== 0
    )
    if (nonZeroData.length > 0) {
      throw new Error(`Expected all non-user tables empty, remaining: ${JSON.stringify(nonZeroData)}`)
    }
    if (afterCounts['public.profiles'] !== keepIds.length || afterCounts['auth.users'] !== keepIds.length) {
      throw new Error(`Kept user count mismatch: expected ${keepIds.length}`)
    }

    const trgRes = await client.query(`
      SELECT tgname, tgenabled
      FROM pg_trigger
      WHERE tgrelid = 'public.audit_logs'::regclass AND NOT tgisinternal
      ORDER BY tgname
    `)
    console.log('[db:wipe] Triggers:', JSON.stringify(trgRes.rows))
    if (trgRes.rows.length < 2 || trgRes.rows.some((r) => r.tgenabled !== 'O')) {
      throw new Error('audit_logs immutability triggers are not enabled!')
    }

    let updateBlocked = false
    let deleteBlocked = false
    let truncateBlocked = false
    try {
      await client.query(`UPDATE public.audit_logs SET action = 'x'`)
    } catch (e) {
      updateBlocked = /immutable/i.test(e.message) || e.code === '42501'
    }
    try {
      await client.query(`DELETE FROM public.audit_logs`)
    } catch (e) {
      deleteBlocked = /immutable/i.test(e.message) || e.code === '42501'
    }
    try {
      await client.query(`TRUNCATE TABLE public.audit_logs`)
    } catch (e) {
      truncateBlocked = /immutable|truncate/i.test(e.message) || e.code === '42501'
    }
    console.log(
      `[db:wipe] Immutability proof: updateBlocked=${updateBlocked}, deleteBlocked=${deleteBlocked}, truncateBlocked=${truncateBlocked}`
    )
    if (!updateBlocked || !deleteBlocked || !truncateBlocked) {
      throw new Error('audit_logs UPDATE/DELETE/TRUNCATE immutability check failed!')
    }

    console.log('[db:wipe] PASS: Data wiped, KEEP_EMAILS preserved, item-images cleared, triggers active.')
  } finally {
    await client.end()
  }
}

main().catch((err) => {
  console.error('[db:wipe] FAIL:', err.message)
  process.exit(1)
})
