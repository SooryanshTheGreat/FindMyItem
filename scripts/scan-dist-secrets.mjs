import fs from 'node:fs'
import path from 'node:path'

const dirFlagIndex = process.argv.indexOf('--dir')
const targetDirArg =
  dirFlagIndex !== -1 && process.argv[dirFlagIndex + 1]
    ? process.argv[dirFlagIndex + 1]
    : 'dist'

const distDir = path.resolve(process.cwd(), targetDirArg)

if (!fs.existsSync(distDir)) {
  console.error(`[scan-dist-secrets] FAIL: ${targetDirArg}/ directory does not exist. Run \`npm run build\` first.`)
  process.exit(1)
}

// Confirm no VITE_-prefixed env var holds a server secret
for (const [key, val] of Object.entries(process.env)) {
  if (key.startsWith('VITE_') && /SERVICE_ROLE|PEPPER|SECRET/i.test(key) && val) {
    console.error(`[scan-dist-secrets] FAIL: VITE_-prefixed secret env var detected: ${key}`)
    process.exit(1)
  }
}

const forbiddenLiterals = ['SERVICE_ROLE', 'SUPABASE_SERVICE_ROLE_KEY', 'HANDOVER_OTP_PEPPER']
const envSecrets = [
  { name: 'SUPABASE_SERVICE_ROLE_KEY', value: process.env.SUPABASE_SERVICE_ROLE_KEY },
  { name: 'HANDOVER_OTP_PEPPER', value: process.env.HANDOVER_OTP_PEPPER },
].filter((s) => typeof s.value === 'string' && s.value.length >= 8)

function walkDir(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...walkDir(fullPath))
    } else if (entry.isFile()) {
      files.push(fullPath)
    }
  }
  return files
}

const files = walkDir(distDir)
const findings = []

for (const filePath of files) {
  const content = fs.readFileSync(filePath, 'utf8')
  const relPath = path.relative(process.cwd(), filePath)

  for (const literal of forbiddenLiterals) {
    if (content.includes(literal)) {
      findings.push({ file: relPath, reason: `Forbidden literal "${literal}" found in bundle` })
    }
  }

  for (const secret of envSecrets) {
    if (content.includes(secret.value)) {
      findings.push({ file: relPath, reason: `Live secret value for ${secret.name} found in bundle` })
    }
  }
}

if (findings.length > 0) {
  console.error(`[scan-dist-secrets] FAIL: Secrets or forbidden service-role markers detected in ${targetDirArg}/:`)
  for (const f of findings) {
    console.error(`  - ${f.file}: ${f.reason}`)
  }
  process.exit(1)
}

console.log(
  `[scan-dist-secrets] PASS: Scanned ${files.length} file(s) in ${targetDirArg}/ — no SERVICE_ROLE markers or secret values found.`
)
