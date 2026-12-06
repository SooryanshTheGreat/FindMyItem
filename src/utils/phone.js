/**
 * Validates and normalises an Indian mobile number.
 * Accepts optional `+91` prefix and 10 digits starting with 6-9.
 * Returns `+91XXXXXXXXXX` or `null` if invalid.
 */
export function normalizeIndianMobile(raw) {
  const clean = String(raw || '').trim().replace(/[\s\-()]/g, '')
  const match = clean.match(/^(?:\+91)?([6-9][0-9]{9})$/)
  return match ? `+91${match[1]}` : null
}

export const PHONE_HELPER_TEXT =
  'Used by the campus desk to reach you about items. Never shown to other students.'
