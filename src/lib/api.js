import { supabase } from './supabase'

/**
 * Authenticated fetch wrapper for Member 3 Express API routes (`/api/...`).
 * Automatically attaches the current Supabase session's access token.
 *
 * @param {string} path - API path starting with `/` (e.g. `/claims/mine`).
 * @param {RequestInit} [options={}]
 * @returns {Promise<{ success: boolean, data?: any, error?: string, code?: string }>}
 */
export async function apiRequest(path, options = {}) {
  const { data: sessionData } = await supabase.auth.getSession()
  const accessToken = sessionData?.session?.access_token

  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  }
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`
  }

  const res = await fetch(`/api${path}`, {
    ...options,
    headers,
  })

  const payload = await res.json().catch(() => ({
    success: false,
    error: `HTTP ${res.status}`,
  }))

  if (!res.ok && payload.success !== false) {
    return { success: false, error: payload.error || `HTTP ${res.status}` }
  }
  return payload
}

export const api = {
  get: (path) => apiRequest(path, { method: 'GET' }),
  post: (path, body) =>
    apiRequest(path, { method: 'POST', body: JSON.stringify(body ?? {}) }),
}

export default api
