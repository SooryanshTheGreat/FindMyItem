import { createClient } from '@supabase/supabase-js'

if (typeof window !== 'undefined') {
  throw new Error(
    'SECURITY VIOLATION: src/lib/supabaseAdmin.js must NEVER be imported in browser/client-facing code.'
  )
}

let cachedAdminClient = null

/**
 * Lazily initializes and returns the server-side Supabase client configured
 * with the `service_role` key. Never import this module from React/browser code.
 *
 * @returns {import('@supabase/supabase-js').SupabaseClient}
 */
export function getSupabaseAdmin() {
  if (typeof window !== 'undefined') {
    throw new Error(
      'SECURITY VIOLATION: Service-role Supabase client cannot be used in browser code.'
    )
  }

  if (cachedAdminClient) return cachedAdminClient

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      'Missing server Supabase credentials: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.'
    )
  }

  cachedAdminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  })

  return cachedAdminClient
}

/**
 * Lazy Proxy over the server-only service-role Supabase client.
 * Preserves standard `supabaseAdmin.from(...)` / `supabaseAdmin.rpc(...)` ergonomics
 * while preventing browser usage and deferring env checks until first invocation.
 */
export const supabaseAdmin = new Proxy(
  {},
  {
    get(_target, prop) {
      const client = getSupabaseAdmin()
      const value = client[prop]
      return typeof value === 'function' ? value.bind(client) : value
    },
  }
)

export default supabaseAdmin
