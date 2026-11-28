/**
 * Demo-aware auth.
 *
 * `src/contexts/AuthContext.jsx` is owned by another member, so it is NOT edited.
 * In demo mode this hook returns a fake signed-in MEMBER user on top of whatever
 * the real context provides; in real mode it is a transparent passthrough.
 *
 * Demo mode mounts no <AuthProvider> (there is no Supabase session to restore),
 * so the real context is read with `useContext` rather than the throwing
 * `useAuth` hook and may legitimately be `null`.
 *
 * The demo user id matches the `reporter_id` on several seeded items, so
 * "View Matches" / private details behave like a signed-in reporter's session.
 */

import { useContext } from 'react'
import { AuthContext } from '../contexts/AuthContext'
import { ROLES } from '../utils/dbContract.js'
import { DEMO_USER } from './demoData.js'
import { DEMO_MODE } from './demoMode.js'

export { DEMO_USER }

/**
 * @returns {{
 *   user: object | null,
 *   loading: boolean,
 *   ready: boolean,
 *   role: string | null,
 *   signIn: Function,
 *   signUp: Function,
 *   signOut: Function,
 *   isDemo: boolean
 * }}
 */
export function useAuth() {
  const real = useContext(AuthContext)

  if (!DEMO_MODE) {
    if (!real) {
      throw new Error('useAuth must be used inside <AuthProvider>')
    }
    return { ...real, isDemo: false }
  }

  return {
    ...(real ?? {}),
    user: DEMO_USER,
    loading: false,
    ready: true,
    role: ROLES.MEMBER,
    signIn: async () => DEMO_USER,
    signUp: async () => DEMO_USER,
    signOut: async () => {},
    isDemo: true,
  }
}

/**
 * Minimal route guard. No guard component existed in the repo, so this is the
 * demo one: it always passes in demo mode (there is a fake session) and in real
 * mode it simply renders its children, leaving real auth to the AuthContext
 * owner.
 *
 * @param {{ children: React.ReactNode }} props
 */
export function RequireAuth({ children }) {
  return children
}

export default useAuth
