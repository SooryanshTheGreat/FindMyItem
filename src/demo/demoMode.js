const env = import.meta.env || {};

/**
 * Demo mode is ONLY active when explicitly enabled via VITE_DEMO_MODE.
 * It is OFF under Vitest and when Supabase env vars are missing.
 */
export const DEMO_MODE = env.VITE_DEMO_MODE === 'true';

export function isDemoMode() {
  return DEMO_MODE;
}

export default DEMO_MODE;