import fs from 'node:fs'
import path from 'node:path'
import pg from 'pg'

/**
 * Resolves `DATABASE_SSL_CA` (inline PEM or file path) if configured.
 * @returns {string|undefined}
 */
export function loadSslCaCert() {
  const raw = process.env.DATABASE_SSL_CA
  if (!raw || !raw.trim()) return undefined
  if (raw.includes('-----BEGIN CERTIFICATE-----')) {
    return raw.replace(/\\n/g, '\n')
  }
  const resolved = path.resolve(process.cwd(), raw.trim())
  if (!fs.existsSync(resolved)) {
    throw new Error(`DATABASE_SSL_CA file not found: ${resolved}`)
  }
  return fs.readFileSync(resolved, 'utf8')
}

/**
 * Connects a `pg.Client` with strict TLS verification (using `DATABASE_SSL_CA` if provided),
 * falling back to `ssl: { rejectUnauthorized: false }` ONLY for test/dev environments when
 * `DATABASE_SSL_CA` is unset and the server presents a self-signed/untrusted CA chain.
 *
 * @param {string} databaseUrl
 * @returns {Promise<{ client: pg.Client, sslMode: string }>}
 */
export async function connectPgWithSsl(databaseUrl) {
  const u = new URL(databaseUrl)
  const hostPort = `${u.hostname}:${u.port || 5432}`
  const isLocalHost = /^(localhost|127\.0\.0\.1|::1):/i.test(hostPort)

  if (isLocalHost) {
    const client = new pg.Client({ connectionString: databaseUrl, ssl: false })
    await client.connect()
    return { client, sslMode: 'disabled (localhost)', hostPort }
  }

  const ca = loadSslCaCert()
  const strictSsl = ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true }
  const strictClient = new pg.Client({ connectionString: databaseUrl, ssl: strictSsl })

  try {
    await strictClient.connect()
    return {
      client: strictClient,
      sslMode: ca ? 'verified TLS (DATABASE_SSL_CA)' : 'verified TLS',
      hostPort,
    }
  } catch (err) {
    try {
      await strictClient.end()
    } catch {
      // ignore cleanup error
    }

    const tlsErrCodes = new Set([
      'SELF_SIGNED_CERT_IN_CHAIN',
      'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      'DEPTH_ZERO_SELF_SIGNED_CERT',
      'ERR_TLS_CERT_ALTNAME_INVALID',
    ])
    const isCertChainError =
      tlsErrCodes.has(err?.code) || /self[- ]signed certificate|unable to verify/i.test(err?.message || '')

    if (ca || !isCertChainError) {
      throw err
    }

    console.warn(
      `[db-tls] WARNING (TEST-ONLY): Strict TLS failed (${err.code || err.message}) and DATABASE_SSL_CA is unset; falling back to ssl: { rejectUnauthorized: false }. Set DATABASE_SSL_CA to the Supabase root CA for production verification.`
    )
    const relaxedClient = new pg.Client({
      connectionString: databaseUrl,
      ssl: { rejectUnauthorized: false },
    })
    await relaxedClient.connect()
    return { client: relaxedClient, sslMode: 'TEST-ONLY TLS (rejectUnauthorized: false)', hostPort }
  }
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('db-run.mjs')

if (isDirectExecution) {
  const sqlFileArg = process.argv[2]

  if (!sqlFileArg) {
    console.error('[db-run] Usage: node --env-file=.env.local scripts/db-run.mjs <path-to-sql-file>')
    process.exit(1)
  }

  if (process.env.ALLOW_DESTRUCTIVE_DB_TESTS !== '1') {
    console.error(
      '[db-run] REFUSED: ALLOW_DESTRUCTIVE_DB_TESTS=1 must be set in .env.local or environment before running SQL against the database.'
    )
    process.exit(1)
  }

  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    console.error('[db-run] ERROR: DATABASE_URL is not set.')
    process.exit(1)
  }

  let parsedHost = 'unknown'
  try {
    const u = new URL(databaseUrl)
    parsedHost = `${u.hostname}:${u.port || 5432}`
  } catch {
    console.error('[db-run] ERROR: DATABASE_URL is not a valid URL.')
    process.exit(1)
  }

  const resolvedSqlPath = path.resolve(process.cwd(), sqlFileArg)
  if (!fs.existsSync(resolvedSqlPath)) {
    console.error(`[db-run] ERROR: SQL file not found: ${sqlFileArg}`)
    process.exit(1)
  }

  const sqlText = fs.readFileSync(resolvedSqlPath, 'utf8')

  const formatSqlError = (err, sql) => {
    const pos = err?.position ? Number(err.position) : null
    let line = null
    let column = null
    let lineText = null

    if (pos && Number.isFinite(pos) && pos > 0) {
      const prefix = sql.slice(0, pos - 1)
      const lines = prefix.split(/\r?\n/)
      line = lines.length
      column = lines[lines.length - 1].length + 1
      const allLines = sql.split(/\r?\n/)
      lineText = allLines[line - 1] ?? null
    }

    return {
      message: err?.message || String(err),
      code: err?.code || null,
      position: pos,
      line,
      column,
      lineText,
    }
  }

  console.log(`[db-run] Target host: ${parsedHost}`)
  console.log(`[db-run] Executing: ${sqlFileArg}`)

  let client
  try {
    const conn = await connectPgWithSsl(databaseUrl)
    client = conn.client
    console.log(`[db-run] Connected (${conn.sslMode})`)

    client.on('notice', (msg) => {
      console.log(`[pg NOTICE] ${msg.message}`)
    })

    await client.query(sqlText)
    console.log(`[db-run] SUCCESS: ${sqlFileArg} executed cleanly.`)
  } catch (err) {
    const details = formatSqlError(err, sqlText)
    console.error('[db-run] FAILED:', JSON.stringify(details, null, 2))
    process.exitCode = 1
  } finally {
    if (client) {
      try {
        await client.end()
      } catch {
        // ignore close error
      }
    }
  }
}
