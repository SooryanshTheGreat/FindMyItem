import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import * as authService from '../services/authService.js'

/**
 * AuthContext — single source of truth for the signed-in user, their
 * profile, and their role.
 *
 * FAIL-CLOSED: `ready` is only true after BOTH the session and the profile
 * have been resolved. While `ready` is false, usePermissions() denies all
 * elevated access, so a missing profile can never look like "admin".
 *
 * The context exposes two equivalent surfaces because the routed pages were
 * written against both:
 *  - Member 1 style: `{ user, profile, role, ready, actions }`
 *  - Member 3 style: `{ user, role, loading, signIn(email, password), signOut }`
 * `actions` and the top-level sign* helpers delegate to the same
 * `authService` calls, so either style drives the same session.
 */
export const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [profile, setProfile] = useState(null)
  const [role, setRole] = useState(null)
  const [sessionLoading, setSessionLoading] = useState(true)
  const [profileLoading, setProfileLoading] = useState(false)
  const [error, setError] = useState(null)

  const loadProfile = useCallback(async (userId) => {
    setProfileLoading(true)
    try {
      const p = await authService.getProfile(userId)
      setProfile(p)
      setRole(p?.role ?? null)
    } catch (err) {
      // Fail closed: unreadable profile => no role, no elevated access.
      setProfile(null)
      setRole(null)
      setError(err)
    } finally {
      setProfileLoading(false)
    }
  }, [])

  /** Re-fetch the current user's profile (after updateProfile, etc.). */
  const refreshProfile = useCallback(async () => {
    const uid = await authService.currentUserId()
    if (uid) await loadProfile(uid)
  }, [loadProfile])

  // Restore the persisted session on mount + stay in sync afterwards.
  useEffect(() => {
    let cancelled = false
    const { data: sub } = authService.onAuthStateChange((_event, session) => {
      if (cancelled) return
      setUser(session?.user ?? null)
      if (session?.user) loadProfile(session.user.id)
      else {
        setProfile(null)
        setRole(null)
      }
    })

    authService
      .getSession()
      .then((session) => {
        if (cancelled) return
        setUser(session?.user ?? null)
        if (session?.user) loadProfile(session.user.id)
      })
      .catch((err) => {
        if (!cancelled) setError(err)
      })
      .finally(() => {
        if (!cancelled) setSessionLoading(false)
      })

    return () => {
      cancelled = true
      sub?.subscription?.unsubscribe?.()
    }
  }, [loadProfile])

  const signOut = useCallback(async () => {
    await authService.signOut()
    setUser(null)
    setProfile(null)
    setRole(null)
  }, [])

  /**
   * `authService.signIn` takes `{ email, password }`; LoginPage calls
   * `signIn(email, password)`. Accept both so neither caller changes.
   */
  const signIn = useCallback(async (emailOrCredentials, password) => {
    const credentials =
      typeof emailOrCredentials === 'string'
        ? { email: emailOrCredentials, password }
        : emailOrCredentials
    return authService.signIn(credentials)
  }, [])

  /** `signUp(email, password, fullName)` or `signUp({ email, ... })`. */
  const signUp = useCallback(async (emailOrFields, password, fullName) => {
    const fields =
      typeof emailOrFields === 'string'
        ? { email: emailOrFields, password, fullName }
        : emailOrFields
    return authService.signUp(fields ?? {})
  }, [])

  const ready = !sessionLoading && !profileLoading

  const value = {
    user,
    profile,
    role,
    ready,
    // Member 3's pages gate on `loading`; it is the inverse of `ready`.
    loading: !ready,
    sessionLoading,
    profileLoading,
    error,
    signIn,
    signUp,
    signOut,
    actions: {
      signUp,
      signIn,
      signOut,
      resetPassword: authService.resetPassword,
      getProfile: authService.getProfile,
      updateProfile: authService.updateProfile,
      refreshProfile,
    },
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export const useAuth = () => {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}

AuthContext.displayName = 'AuthContext'
