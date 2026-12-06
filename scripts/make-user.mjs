import { createClient } from '@supabase/supabase-js'
import { normalizeIndianMobile } from '../src/utils/phone.js'

if (process.env.NODE_ENV === 'production') {
  console.error('[make:user] REFUSED: Cannot run in NODE_ENV=production.')
  process.exit(1)
}

if (process.env.ALLOW_DESTRUCTIVE_DB_TESTS !== '1') {
  console.error('[make:user] REFUSED: ALLOW_DESTRUCTIVE_DB_TESTS=1 is required.')
  process.exit(1)
}

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('[make:user] ERROR: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.')
  process.exit(1)
}

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token.startsWith('--')) {
      const key = token.slice(2)
      const next = argv[i + 1]
      if (next && !next.startsWith('--')) {
        args[key] = next
        i += 1
      } else {
        args[key] = 'true'
      }
    }
  }
  return args
}

const args = parseArgs(process.argv.slice(2))
const email = String(args.email || '').trim().toLowerCase()
const fullName = String(args.name || '').trim()
const studentId = String(args.id || '').trim()
const role = String(args.role || 'MEMBER').trim().toUpperCase()
const password = args.password || process.env.DEMO_PASSWORD || ''
const rawPhone = String(args.phone || '').trim()
const normalizedPhone = rawPhone ? normalizeIndianMobile(rawPhone) : null

if (!email || !email.includes('@')) {
  console.error('[make:user] ERROR: --email is required.')
  process.exit(1)
}
if (!fullName) {
  console.error('[make:user] ERROR: --name is required.')
  process.exit(1)
}
if (!['MEMBER', 'CUSTODIAN', 'ADMIN'].includes(role)) {
  console.error('[make:user] ERROR: --role must be MEMBER, CUSTODIAN, or ADMIN.')
  process.exit(1)
}
if (!password || password.length < 12) {
  console.error('[make:user] ERROR: --password (or DEMO_PASSWORD) must be at least 12 characters.')
  process.exit(1)
}
if (rawPhone && !normalizedPhone) {
  console.error('[make:user] ERROR: --phone must be a valid Indian mobile number (10 digits starting 6-9, optional +91).')
  process.exit(1)
}

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

async function findUserByEmail(targetEmail) {
  let page = 1
  while (true) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw new Error(`listUsers failed: ${error.message}`)
    const users = data?.users || []
    const match = users.find((u) => String(u.email || '').toLowerCase() === targetEmail)
    if (match) return match
    if (users.length < 200) return null
    page += 1
  }
}

async function main() {
  const existing = await findUserByEmail(email)
  let userId

  if (existing) {
    userId = existing.id
    const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(userId, {
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName, ...(studentId ? { student_id: studentId } : {}) },
    })
    if (updErr) throw new Error(`updateUserById failed: ${updErr.message}`)
  } else {
    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName, ...(studentId ? { student_id: studentId } : {}) },
    })
    if (error || !data?.user) {
      throw new Error(`createUser failed: ${error?.message || 'unknown'}`)
    }
    userId = data.user.id
  }

  const { error: profErr } = await supabaseAdmin.from('profiles').upsert(
    {
      id: userId,
      email,
      full_name: fullName,
      ...(studentId ? { student_id: studentId } : {}),
      role: role.toLowerCase(),
    },
    { onConflict: 'id' }
  )
  if (profErr) throw new Error(`profiles upsert failed: ${profErr.message}`)

  if (normalizedPhone) {
    const { error: contactErr } = await supabaseAdmin
      .from('profile_contacts')
      .upsert({ user_id: userId, phone: normalizedPhone }, { onConflict: 'user_id' })
    if (contactErr) throw new Error(`profile_contacts upsert failed: ${contactErr.message}`)
  }

  console.log(
    JSON.stringify({
      ok: true,
      action: existing ? 'updated' : 'created',
      id: userId,
      email,
      fullName,
      studentId: studentId || null,
      role,
      hasPhone: Boolean(normalizedPhone),
    })
  )
}

main().catch((err) => {
  console.error('[make:user] FAIL:', err.message)
  process.exit(1)
})
