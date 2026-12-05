import fs from 'node:fs'
import path from 'node:path'
import { connectPgWithSsl } from './db-run.mjs'

const DATABASE_URL = process.env.DATABASE_URL
if (!DATABASE_URL) {
  console.error('[db-migrate] Missing DATABASE_URL in environment.')
  process.exit(1)
}

// 20261128234500_member3_hardening.sql targets the deprecated pre-canonical uppercase
// draft schema and was superseded by 20261129090000 + 20261129090500.
const LEGACY_PRE_CANONICAL = new Set(['20261128234500_member3_hardening.sql'])

const migrationsDir = path.resolve(process.cwd(), 'supabase/migrations')
const files = fs
  .readdirSync(migrationsDir)
  .filter((f) => f.endsWith('.sql') && !LEGACY_PRE_CANONICAL.has(f))
  .sort()

const { client, sslMode, hostPort } = await connectPgWithSsl(DATABASE_URL)
console.log(`[db-migrate] Target host: ${hostPort} (${sslMode}), ${files.length} migrations`)

client.on('notice', (msg) => {
  console.log(`[pg NOTICE] ${msg.message}`)
})

try {
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8')
    console.log(`[db-migrate] Executing: ${file}`)
    await client.query(sql)
  }
  console.log(`[db-migrate] SUCCESS: ${files.length} migration(s) executed cleanly.`)
} finally {
  await client.end()
}
