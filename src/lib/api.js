import { supabase } from './supabase'

const REQUEST_TIMEOUT_MS = 12000
const RAW_API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '')

/**
 * Resolves the target URL for an Express API route.
 * - Local dev (VITE_API_BASE_URL unset): `/api/...` via Vite dev proxy.
 * - Production (VITE_API_BASE_URL set): `<origin>/api/...` on the hosted backend.
 */
export function buildApiUrl(path) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (!RAW_API_BASE_URL) {
    return `/api${normalizedPath}`
  }
  return RAW_API_BASE_URL.endsWith('/api')
    ? `${RAW_API_BASE_URL}${normalizedPath}`
    : `${RAW_API_BASE_URL}/api${normalizedPath}`
}

/**
 * Authenticated fetch wrapper for Member 3 Express API routes (`/api/...`).
 * Automatically attaches the current Supabase session's access token and never
 * leaves callers stuck with an unhandled network rejection or infinite hang.
 *
 * @param {string} path - API path starting with `/` (e.g. `/claims/mine`).
 * @param {RequestInit} [options={}]
 * @returns {Promise<{ success: boolean, data?: any, error?: string, code?: string }>}
 */
export async function apiRequest(path, options = {}) {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    const { data: sessionData } = await supabase.auth.getSession()
    const accessToken = sessionData?.session?.access_token

    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    }
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`
    }

    const res = await fetch(buildApiUrl(path), {
      ...options,
      headers,
      signal: options.signal || controller.signal,
    })

    if (res.status === 401) {
      await supabase.auth.signOut().catch(() => {})
      if (typeof window !== 'undefined' && window.location) {
        const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '')
        const loginPath = `${base}/login`
        if (!/\/(login|register|reset-password)\/?$/i.test(window.location.pathname || '')) {
          try {
            window.location.assign(loginPath)
          } catch {
            // jsdom navigation mock fallback
          }
        }
      }
    }

    const payload = await res.json().catch(() => null)
    if (!payload || typeof payload !== 'object') {
      if (res.status === 502 || res.status === 503 || res.status === 504) {
        return {
          success: false,
          error: 'Cannot reach the server. If you are running locally, start it with npm run dev:all.',
        }
      }
      if (res.status >= 500) {
        return {
          success: false,
          error: `Server error (HTTP ${res.status}). The backend failed while handling this request.`,
        }
      }
      return {
        success: false,
        error: `Unexpected server response (HTTP ${res.status}).`,
      }
    }

    if (!res.ok && payload.success !== false) {
      return { success: false, error: payload.error || `HTTP ${res.status}` }
    }
    return payload
  } catch (err) {
    if (err?.name === 'AbortError') {
      return {
        success: false,
        error: 'Request timed out. If you are running locally, start the server with npm run dev:all.',
      }
    }
    return {
      success: false,
      error: 'Cannot reach the server. If you are running locally, start it with npm run dev:all.',
    }
  } finally {
    clearTimeout(timeoutId)
  }
}

export const api = {
  get: (path) => apiRequest(path, { method: 'GET' }),
  post: (path, body) =>
    apiRequest(path, { method: 'POST', body: JSON.stringify(body ?? {}) }),
}

export default api
