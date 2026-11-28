import { useContext } from 'react'
import { AuthContext } from '../contexts/AuthContext.jsx'

/**
 * useAuth — access the AuthContext state.
 *
 * Returns: { user, profile, role, ready, sessionLoading, profileLoading, error, actions }
 * `ready` gates the whole app: until the session AND the profile are both
 * resolved, elevated access is denied (fail-closed).
 */
export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>')
  }
  return ctx
}
