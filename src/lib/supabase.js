import { createClient } from '@supabase/supabase-js'

/**
 * Supabase client for the FindMyItem frontend.
 *
 * SECURITY:
 * - Only the ANON (public) key and the project URL are exposed here.
 * - NEVER put the service-role key in frontend code. Sensitive operations
 *   must be performed through trusted server-side operations (Edge
 *   Functions / SQL functions owned by the postgres role). See
 *   docs/DATABASE.md for the list of trusted operations.
 *
 * Environment variables (see .env.example):
 * - VITE_SUPABASE_URL       Project URL, e.g. https://xxxx.supabase.co
 * - VITE_SUPABASE_ANON_KEY  The anon/public API key
 */

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

function missingConfig() {
  console.warn(
    '[FindMyItem] Supabase environment variables are not set. ' +
      'Copy .env.example to .env and fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY. ' +
      'All Supabase calls will fail until then.'
  )
}

if (!supabaseUrl || !supabaseAnonKey) {
  missingConfig()
}

// When credentials are missing we still create the client with placeholders
// so the app can boot (for layout/UI work) without crashing.
export const supabase = createClient(
  supabaseUrl ?? 'http://missing.supabase.local',
  supabaseAnonKey ?? 'missing-anon-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true, // handles the password-reset redirect flow
    },
  }
)

export const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey)
