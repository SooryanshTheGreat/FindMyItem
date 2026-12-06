import { supabase, supabaseConfigured } from '../lib/supabase.js'
import { normalizeIndianMobile } from '../utils/phone.js'

/**
 * authService — all Supabase authentication + profile access for FindMyItem.
 *
 * Design rules:
 * - Every call throws an `AuthError` (wrapping the Supabase error) so UI
 *   components have ONE place to handle failures.
 * - Only the anon key is used (see src/lib/supabase.js). Sensitive
 *   operations go through trusted SECURITY DEFINER functions, never the
 *   service-role key.
 * - Users can only edit their own SAFE_PROFILE_FIELDS. The database trigger
 *   `protect_profile_fields` is the final guard; filtering here is
 *   defense-in-depth.
 */

export class AuthError extends Error {
  constructor(operation, err) {
    super(`${operation}: ${err.message}`, { cause: err })
    this.name = 'AuthError'
    this.operation = operation
  }
}

/** True when VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are present. */
export const isConfigured = supabaseConfigured

/** The only profile fields a user may change about themselves. */
export const SAFE_PROFILE_FIELDS = ['full_name', 'student_id', 'phone', 'avatar_url']

/**
 * Sign up with email + password.
 * Sends `full_name` as user metadata; the DB trigger `handle_new_user`
 * picks it up and creates the profile with role 'member'.
 * If the project has "Confirm email" enabled, `data.session` is null until
 * the user clicks the confirmation link (session restored via
 * detectSessionInUrl in src/lib/supabase.js).
 */
function getAuthRedirectUrl() {
  const base = import.meta.env?.BASE_URL || '/'
  const siteUrl = String(import.meta.env?.VITE_SITE_URL || '').trim().replace(/\/+$/, '')
  if (siteUrl) {
    const cleanBase = base.replace(/\/+$/, '')
    if (cleanBase && siteUrl.endsWith(cleanBase)) {
      return `${siteUrl}/`
    }
    return base === '/' ? `${siteUrl}/` : `${siteUrl}${base.startsWith('/') ? base : `/${base}`}`
  }
  if (typeof window !== 'undefined') {
    return `${window.location.origin}${base}`
  }
  return undefined
}

export async function signUp({ email, password, fullName = '', studentId = '', phone = '', captchaToken = '' }) {
  const emailRedirectTo = getAuthRedirectUrl()
  const normalizedPhone = normalizeIndianMobile(phone)
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      ...(emailRedirectTo ? { emailRedirectTo } : {}),
      ...(captchaToken ? { captchaToken } : {}),
      data: {
        full_name: fullName,
        student_id: String(studentId || '').trim(),
        ...(normalizedPhone || String(phone || '').trim()
          ? { phone: normalizedPhone || String(phone || '').trim() }
          : {}),
      },
    },
  })
  if (error) {
    if (/rate limit/i.test(error.message || '')) {
      throw new AuthError(
        'signUp',
        new Error('Email rate limit reached. Wait a few minutes or configure Custom SMTP in Supabase.')
      )
    }
    throw new AuthError('signUp', error)
  }
  if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new AuthError(
      'signUp',
      new Error('An account with this email already exists. Please sign in or resend the confirmation link.')
    )
  }
  return data
}

/** Check if a Student/Staff Registration ID is available for a new account. */
export async function checkRegistrationIdAvailable(studentId) {
  const { data, error } = await supabase.rpc('check_registration_id_available', {
    p_student_id: String(studentId || '').trim(),
  })
  // Anon callers have no schema public RPC grants after DB lockdown; `handle_new_user()`
  // trigger still enforces student_id uniqueness authoritatively during signUp().
  if (error) {
    if (error.code === '42501' || /permission denied/i.test(error.message || '')) {
      return true
    }
    throw new AuthError('checkRegistrationIdAvailable', error)
  }
  return Boolean(data)
}

/** Verify a 6-digit email OTP code after signup. */
export async function verifySignupOtp({ email, token }) {
  const { data, error } = await supabase.auth.verifyOtp({
    email: String(email || '').trim(),
    token: String(token || '').trim(),
    type: 'signup',
  })
  if (error) throw new AuthError('verifySignupOtp', error)
  return data
}

/** Resend the signup confirmation link. */
export async function resendSignupOtp(email) {
  const emailRedirectTo = getAuthRedirectUrl()
  const { error } = await supabase.auth.resend({
    type: 'signup',
    email: String(email || '').trim(),
    ...(emailRedirectTo ? { options: { emailRedirectTo } } : {}),
  })
  if (error) throw new AuthError('resendSignupOtp', error)
}

/** Sign in with email + password. Returns `{ user, session }`. */
export async function signIn({ email, password, captchaToken = '' }) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
    ...(captchaToken ? { options: { captchaToken } } : {}),
  })
  if (error) throw new AuthError('signIn', error)
  return data
}

/** Sign out on every device (supabase.auth.signOut default). */
export async function signOut() {
  const { error } = await supabase.auth.signOut()
  if (error) throw new AuthError('signOut', error)
}

/** Restore the persisted session, or null when not signed in. */
export async function getSession() {
  const { data, error } = await supabase.auth.getSession()
  if (error) throw new AuthError('getSession', error)
  return data.session
}

/**
 * Email a password-reset link.
 * `redirectTo` MUST be a URL registered in Supabase -> Authentication ->
 * URL Configuration (default here: the app's own origin).
 */
export async function resetPassword(email, optionsOrRedirectTo) {
  const opts =
    typeof optionsOrRedirectTo === 'string'
      ? { redirectTo: optionsOrRedirectTo }
      : (optionsOrRedirectTo || {})
  const redirectTo = opts.redirectTo || getAuthRedirectUrl()
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    ...(redirectTo ? { redirectTo } : {}),
    ...(opts.captchaToken ? { captchaToken: opts.captchaToken } : {}),
  })
  if (error) throw new AuthError('resetPassword', error)
}

/** The signed-in user's id, or null. */
export async function currentUserId() {
  const { data } = await supabase.auth.getUser()
  return data.user?.id ?? null
}

/** Fetch one profile row (self, or another profile when RLS allows). */
export async function getProfile(id) {
  const uid = id ?? (await currentUserId())
  const { data, error } = await supabase.from('profiles').select('*').eq('id', uid).single()
  if (error) throw new AuthError('getProfile', error)
  return data
}

/**
 * Update the caller's own profile. Keys outside SAFE_PROFILE_FIELDS are
 * silently dropped (role/email are trigger-locked server-side anyway).
 */
export async function updateProfile(fields) {
  const safe = Object.fromEntries(
    Object.entries(fields ?? {}).filter(([key]) => SAFE_PROFILE_FIELDS.includes(key))
  )
  const { data, error } = await supabase
    .from('profiles')
    .update(safe)
    .eq('id', await currentUserId())
    .select()
    .single()
  if (error) throw new AuthError('updateProfile', error)
  return data
}

/** Subscribe to auth state changes; returns the Supabase subscription. */
export function onAuthStateChange(callback) {
  return supabase.auth.onAuthStateChange(callback)
}
