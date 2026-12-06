/**
 * Obtains a real user session without calling signInWithPassword (works when
 * Supabase CAPTCHA / Turnstile is enabled) via admin.generateLink + verifyOtp.
 */
export async function createSessionViaAdminLink(supabaseAdmin, supabaseAnon, email) {
  const { data: linkData, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
    type: 'magiclink',
    email,
  })
  const tokenHash = linkData?.properties?.hashed_token
  if (linkErr || !tokenHash) {
    throw new Error(
      `admin.generateLink failed for ${email}: ${linkErr?.message || 'missing hashed_token'}`
    )
  }

  const { data: otpData, error: otpErr } = await supabaseAnon.auth.verifyOtp({
    token_hash: tokenHash,
    type: 'magiclink',
  })
  if (otpErr || !otpData?.session?.access_token) {
    throw new Error(
      `verifyOtp failed for ${email}: ${otpErr?.message || 'missing session'}`
    )
  }

  return otpData.session
}
