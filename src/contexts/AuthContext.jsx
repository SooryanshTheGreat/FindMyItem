import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import * as authService from '../services/authService.js'

/**
 * AuthContext — single source of truth for the signed-in user, their
 * profile, and their role.
 *
 * FAIL-CLOSED: `ready` is only true after BOTH the session and the profile
 * have been resolved. While `ready` is false (`loading: true`), route guards
 * render a loading state instead of prematurely redirecting to `/unauthorized`.
 */
export const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [profile, setProfile] = useState(null)
  const [role, setRole] = useState(null)
  const [sessionLoading, setSessionLoading] = useState(true)
  const [profileLoading, setProfileLoading] = useState(false)
  const [profileError, setProfileError] = useState(null)
  const [error, setError] = useState(null)
  const profileReqIdRef = useRef(0)

  const loadProfile = useCallback(async (userId) => {
    if (!userId) {
      setProfile(null)
      setRole(null)
      setProfileError(null)
      setProfileLoading(false)
      return null
    }

    const reqId = ++profileReqIdRef.current
    setProfileLoading(true)
    setProfileError(null)
    try {
      const p = await authService.getProfile(userId)
      if (reqId !== profileReqIdRef.current) return null
      setProfile(p)
      setRole(p?.role ? String(p.role).toLowerCase() : null)
      return p
    } catch (err) {
      if (reqId !== profileReqIdRef.current) return null
      // Fail closed: unreadable/missing profile => no role, no elevated access,
      // and surface profileError so route guards don't mislabel it as Unauthorized.
      setProfile(null)
      setRole(null)
      setProfileError(err)
      setError(err)
      return null
    } finally {
      if (reqId === profileReqIdRef.current) {
        setProfileLoading(false)
      }
    }
  }, [])

  /** Re-fetch the current user's profile (after updateProfile, retry, etc.). */
  const refreshProfile = useCallback(async () => {
    const uid = user?.id || (await authService.currentUserId())
    if (uid) return loadProfile(uid)
    return null
  }, [loadProfile, user?.id])

  // Restore the persisted session on mount + stay in sync afterwards.
  useEffect(() => {
    let cancelled = false

    const { data: sub } = authService.onAuthStateChange((_event, session) => {
      if (cancelled) return
      const nextUser = session?.user ?? null
      setUser(nextUser)
      if (nextUser) {
        // Set loading synchronously before async profile fetch so guards wait
        setProfileLoading(true)
        queueMicrotask(() => {
          if (!cancelled) loadProfile(nextUser.id)
        })
      } else {
        profileReqIdRef.current += 1
        setProfile(null)
        setRole(null)
        setProfileError(null)
        setProfileLoading(false)
      }
    })

    ;(async () => {
      try {
        const session = await authService.getSession()
        if (cancelled) return
        const nextUser = session?.user ?? null
        setUser(nextUser)
        if (nextUser) {
          await loadProfile(nextUser.id)
        } else {
          setProfile(null)
          setRole(null)
          setProfileError(null)
        }
      } catch (err) {
        if (!cancelled) setError(err)
      } finally {
        if (!cancelled) setSessionLoading(false)
      }
    })()

    return () => {
      cancelled = true
      sub?.subscription?.unsubscribe?.()
    }
  }, [loadProfile])

  const signOut = useCallback(async () => {
    await authService.signOut()
    profileReqIdRef.current += 1
    setUser(null)
    setProfile(null)
    setRole(null)
    setProfileError(null)
    setError(null)
  }, [])

  /**
   * Signs in and awaits profile/role resolution before returning so post-login
   * redirects always have the resolved role without racing route guards.
   */
  const signIn = useCallback(
    async (emailOrCredentials, password) => {
      const credentials =
        typeof emailOrCredentials === 'string'
          ? { email: emailOrCredentials, password }
          : emailOrCredentials
      const data = await authService.signIn(credentials)
      if (data?.user) {
        setUser(data.user)
        const resolvedProfile = await loadProfile(data.user.id)
        return {
          ...data,
          profile: resolvedProfile,
          role: resolvedProfile?.role ? String(resolvedProfile.role).toLowerCase() : null,
        }
      }
      return data
    },
    [loadProfile]
  )

  /** `signUp(email, password, fullName, studentId)` or `signUp({ email, ... })`. */
  const signUp = useCallback(
    async (emailOrFields, password, fullName, studentId) => {
      const fields =
        typeof emailOrFields === 'string'
          ? { email: emailOrFields, password, fullName, studentId }
          : emailOrFields
      const data = await authService.signUp(fields ?? {})
      if (data?.session && data?.user) {
        setUser(data.user)
        const resolvedProfile = await loadProfile(data.user.id)
        return {
          ...data,
          profile: resolvedProfile,
          role: resolvedProfile?.role ? String(resolvedProfile.role).toLowerCase() : null,
        }
      }
      return data
    },
    [loadProfile]
  )

  const verifySignupOtp = useCallback(
    async ({ email, token }) => {
      const data = await authService.verifySignupOtp({ email, token })
      if (data?.user) {
        setUser(data.user)
        const resolvedProfile = await loadProfile(data.user.id)
        return {
          ...data,
          profile: resolvedProfile,
          role: resolvedProfile?.role ? String(resolvedProfile.role).toLowerCase() : null,
        }
      }
      return data
    },
    [loadProfile]
  )

  const resendSignupOtp = useCallback((email) => authService.resendSignupOtp(email), [])
  const checkRegistrationIdAvailable = useCallback(
    (studentId) => authService.checkRegistrationIdAvailable(studentId),
    []
  )

  const ready = !sessionLoading && !profileLoading

  const value = {
    user,
    profile,
    role,
    ready,
    loading: !ready,
    sessionLoading,
    profileLoading,
    profileError,
    error,
    signIn,
    signUp,
    verifySignupOtp,
    resendSignupOtp,
    checkRegistrationIdAvailable,
    signOut,
    actions: {
      signUp,
      verifySignupOtp,
      resendSignupOtp,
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
