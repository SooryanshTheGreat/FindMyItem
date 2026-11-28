import { connectPgWithSsl } from './db-run.mjs'

/**
 * Dev/throwaway-only fixture cleanup script.
 * Removes ONLY rows created by Member 3 test suites (`*@test.local` / `Probe Item %` /
 * `Fixture Item %` / `E2E %` / `IMMUTABILITY_CHECK`) without touching pre-existing data.
 *
 * Strictly guarded by:
 * 1. `ALLOW_DESTRUCTIVE_DB_TESTS=1`
 * 2. `RESET_CONFIRM_HOST=<hostname>` matching the target `DATABASE_URL` hostname
 * 3. `NODE_ENV !== 'production'`
 */
if (process.env.NODE_ENV === 'production') {
  console.error('[db-reset-dev] REFUSED: Cannot run in NODE_ENV=production.')
  process.exit(1)
}

if (process.env.ALLOW_DESTRUCTIVE_DB_TESTS !== '1') {
  console.error('[db-reset-dev] REFUSED: ALLOW_DESTRUCTIVE_DB_TESTS=1 is required.')
  process.exit(1)
}

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('[db-reset-dev] ERROR: DATABASE_URL is not set.')
  process.exit(1)
}

const targetHost = new URL(databaseUrl).hostname
if (process.env.RESET_CONFIRM_HOST !== targetHost) {
  console.error(
    `[db-reset-dev] REFUSED: Set RESET_CONFIRM_HOST=${targetHost} to confirm resetting test fixtures on that host.`
  )
  process.exit(1)
}

const { client, sslMode } = await connectPgWithSsl(databaseUrl)
console.log(`[db-reset-dev] Connected to ${targetHost} (${sslMode})`)

try {
  await client.query('BEGIN')

  // Temporarily disable immutability triggers ONLY inside this postgres-owned reset transaction
  await client.query(
    `ALTER TABLE public.audit_logs DISABLE TRIGGER trg_audit_logs_no_update_delete_stmt`
  )

  const testUserIdsSql = `
    SELECT id FROM public.profiles WHERE email LIKE '%@test.local' OR email LIKE '%@e2e.local'
  `
  const testItemIdsSql = `
    SELECT id FROM public.items WHERE reporter_id IN (${testUserIdsSql}) OR title LIKE 'Fixture Item %' OR title LIKE 'E2E %'
  `
  const testClaimIdsSql = `
    SELECT id FROM public.claims WHERE item_id IN (${testItemIdsSql}) OR claimant_id IN (${testUserIdsSql})
  `

  const delAudits = await client.query(
    `DELETE FROM public.audit_logs
     WHERE user_id IN (${testUserIdsSql})
        OR item_id IN (${testItemIdsSql})
        OR claim_id IN (${testClaimIdsSql})
        OR action_type = 'IMMUTABILITY_CHECK'`
  )

  await client.query(
    `UPDATE public.items SET active_claim_id = NULL WHERE id IN (${testItemIdsSql})`
  )

  const delHandovers = await client.query(
    `DELETE FROM public.handovers WHERE item_id IN (${testItemIdsSql}) OR claim_id IN (${testClaimIdsSql})`
  )
  const delClaims = await client.query(
    `DELETE FROM public.claims WHERE id IN (${testClaimIdsSql})`
  )
  const delItems = await client.query(
    `DELETE FROM public.items WHERE id IN (${testItemIdsSql})`
  )
  const delProfiles = await client.query(
    `DELETE FROM public.profiles WHERE id IN (${testUserIdsSql})`
  )
  const delAuthUsers = await client.query(
    `DELETE FROM auth.users WHERE email LIKE '%@test.local' OR email LIKE '%@e2e.local'`
  )

  await client.query(
    `ALTER TABLE public.audit_logs ENABLE TRIGGER trg_audit_logs_no_update_delete_stmt`
  )
  await client.query('COMMIT')

  console.log(
    JSON.stringify(
      {
        status: 'CLEANED',
        deleted: {
          audit_logs: delAudits.rowCount,
          handovers: delHandovers.rowCount,
          claims: delClaims.rowCount,
          items: delItems.rowCount,
          profiles: delProfiles.rowCount,
          auth_users: delAuthUsers.rowCount,
        },
      },
      null,
      2
    )
  )
} catch (err) {
  await client.query('ROLLBACK').catch(() => {})
  console.error('[db-reset-dev] FAILED:', err.message)
  process.exitCode = 1
} finally {
  await client.end()
}
