import fs from 'node:fs'
import net from 'node:net'
import { spawn } from 'node:child_process'

const ENV_FILE = '.env.local'
const REQUIRED_ENV_VARS = [
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'DATABASE_URL',
  'HANDOVER_OTP_PEPPER',
]
const REQUIRED_PORTS = [3001, 5173]

function parseEnvKeys(filePath) {
  const keys = new Set()
  const content = fs.readFileSync(filePath, 'utf8')
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eqIdx = line.indexOf('=')
    if (eqIdx <= 0) continue
    const key = line.slice(0, eqIdx).trim()
    const val = line.slice(eqIdx + 1).trim()
    if (val) keys.add(key)
  }
  return keys
}

function checkPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.unref()
    server.once('error', (err) => {
      resolve(err.code === 'EADDRINUSE' ? false : false)
    })
    server.once('listening', () => {
      server.close(() => resolve(true))
    })
    server.listen(port)
  })
}

async function main() {
  if (!fs.existsSync(ENV_FILE)) {
    console.error(`[dev:all] Missing ${ENV_FILE}. Copy .env.example to ${ENV_FILE} and configure: ${REQUIRED_ENV_VARS.join(', ')}`)
    process.exit(1)
  }

  const presentKeys = parseEnvKeys(ENV_FILE)
  const missing = REQUIRED_ENV_VARS.filter((k) => !presentKeys.has(k))
  if (missing.length > 0) {
    console.error(`[dev:all] ${ENV_FILE} is missing required variable(s): ${missing.join(', ')}`)
    process.exit(1)
  }

  for (const port of REQUIRED_PORTS) {
    const isFree = await checkPortFree(port)
    if (!isFree) {
      console.error(`[dev:all] Port ${port} is already in use. Stop the process using port ${port} before running npm run dev:all.`)
      process.exit(1)
    }
  }

  console.log(`[dev:all] Preflight OK (${ENV_FILE} verified; ports ${REQUIRED_PORTS.join(', ')} free). Starting Vite + Express...`)
  const child = spawn(
    'npx',
    ['concurrently', '"npm run dev"', '"npm run dev:server"'],
    { stdio: 'inherit', shell: true }
  )
  child.on('exit', (code) => process.exit(code ?? 0))
}

main().catch((err) => {
  console.error('[dev:all] Startup check failed:', err?.message || err)
  process.exit(1)
})
