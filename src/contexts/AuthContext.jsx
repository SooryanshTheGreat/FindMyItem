import { createContext, useCallback, useEffect, useState } from 'react'
import * as authService from '../services/authService.js'

/**
 * AuthContext — single source of truth for the signed-in user, their
 * profile, and their role.
 *
 * FAIL-CLOSED: `ready` is only true after BOTH the session and the profile
 * have been resolved. While `ready` is false, usePermissions() denies all
 * elevated access, so a missing profile can never look like "admin".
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

  const value = {
    user,
    profile,
    role,
    ready: !sessionLoading && !profileLoading,
    sessionLoading,
    profileLoading,
    error,
    actions: {
      signUp: authService.signUp,
      signIn: authService.signIn,
      signOut,
      resetPassword: authService.resetPassword,
      getProfile: authService.getProfile,
      updateProfile: authService.updateProfile,
      refreshProfile,
    },
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
