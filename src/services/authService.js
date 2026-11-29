import { supabase, supabaseConfigured } from '../lib/supabase.js'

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
export async function signUp({ email, password, fullName = '' }) {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { full_name: fullName } },
  })
  if (error) throw new AuthError('signUp', error)
  return data
}

/** Sign in with email + password. Returns `{ user, session }`. */
export async function signIn({ email, password }) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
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
export async function resetPassword(
  email,
  redirectTo = `${window.location.origin}${import.meta.env.BASE_URL}`
) {
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo })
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
