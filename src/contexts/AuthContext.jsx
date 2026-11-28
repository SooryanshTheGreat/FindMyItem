import React, { createContext, useContext, useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'

// Context
const AuthContext = createContext({
  user: null,
  loading: true,
  signIn: () => {},
  signUp: () => {},
  signOut: () => {},
  role: 'MEMBER',
})

async function fetchProfileRole(userId) {
  if (!userId) return null
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', userId)
      .single()
    if (error || !data?.role) return 'MEMBER'
    return String(data.role)
  } catch {
    return 'MEMBER'
  }
}

// Provider
export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null)
  const [role, setRole] = useState(null)
  const [loading, setLoading] = useState(true)

  // Initialize session and resolved string role on mount
  useEffect(() => {
    let active = true

    const syncSession = async (session) => {
      const nextUser = session?.user ?? null
      if (!nextUser) {
        if (!active) return
        setUser(null)
        setRole(null)
        setLoading(false)
        return
      }
      const nextRole = await fetchProfileRole(nextUser.id)
      if (!active) return
      setUser(nextUser)
      setRole(nextRole)
      setLoading(false)
    }

    supabase.auth.getSession().then(({ data }) => syncSession(data.session))

    // Defer profile lookup off the auth callback stack to avoid Supabase lock re-entrancy
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      queueMicrotask(() => {
        syncSession(session)
      })
    })

    return () => {
      active = false
      authListener.subscription.unsubscribe()
    }
  }, [])

  // Sign in with email/password
  const signIn = async (email, password) => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    })
    if (error) throw error
    const nextRole = await fetchProfileRole(data.user?.id)
    setUser(data.user)
    setRole(nextRole)
    setLoading(false)
    return data.user
  }

  // Sign up with email/password
  const signUp = async (email, password, fullName, initialRole = 'MEMBER') => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          role: initialRole,
        },
      },
    })
    if (error) throw error
    return data.user
  }

  // Sign out
  const signOut = async () => {
    const { error } = await supabase.auth.signOut()
    if (error) throw error
    setUser(null)
    setRole(null)
  }

  const value = {
    user,
    loading,
    signIn,
    signUp,
    signOut,
    role,
  }

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  )
}

// Hook
export const useAuth = () => {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}

AuthContext.displayName = 'AuthContext'
