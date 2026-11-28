/**
 * Demo-mode switch.
 *
 * Demo mode is active when either:
 *  - `VITE_DEMO_MODE === 'true'`, or
 *  - the Supabase env vars are missing (a fresh checkout with no `.env`).
 *
 * It is deliberately OFF under Vitest (`MODE === 'test'`) so the existing
 * Supabase-mocked tests keep exercising the real service code paths.
 *
 * Values used by the demo store are TODAY's `supabase/schema.sql` values
 * (`reporter_id`, UPPERCASE enums) — no contract guessing.
 */

const env = import.meta.env || {}

/**
 * @type {boolean}
 */
export const DEMO_MODE =
  env.VITE_DEMO_MODE === 'true' ||
  (env.MODE !== 'test' &&
    (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY))

/**
 * @returns {boolean}
 */
export function isDemoMode() {
  return DEMO_MODE
}

export default DEMO_MODE
