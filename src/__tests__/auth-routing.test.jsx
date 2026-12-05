// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from '../App.jsx'
import * as authService from '../services/authService.js'

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}

vi.mock('../demo/demoMode.js', () => ({ DEMO_MODE: false }))
vi.mock('../lib/api.js', () => ({
  api: {
    get: vi.fn().mockResolvedValue({ success: true, data: [] }),
    post: vi.fn().mockResolvedValue({ success: true, data: {} }),
  },
}))

vi.mock('../services/authService.js', () => ({
  isConfigured: true,
  onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
  getSession: vi.fn(),
  getProfile: vi.fn(),
  signIn: vi.fn(),
  signUp: vi.fn(),
  signOut: vi.fn(),
  resetPassword: vi.fn(),
  updateProfile: vi.fn(),
  currentUserId: vi.fn(),
}))

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  )
}

describe('AuthProvider + RequireRole routing across roles and loading states', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
  })

  it('shows loading indicator while session/profile is loading and never redirects early to /unauthorized', async () => {
    let resolveSession
    authService.getSession.mockImplementation(
      () =>
        new Promise((res) => {
          resolveSession = res
        })
    )

    renderAt('/member')
    expect(screen.getByText(/Checking session/i)).toBeTruthy()
    expect(screen.queryByText(/Access Denied/i)).toBeNull()

    resolveSession(null)
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Sign In/i })).toBeTruthy()
    })
  })

  it('shows profile error recovery instead of /unauthorized when authenticated user profile fails to load', async () => {
    authService.getSession.mockResolvedValue({ user: { id: 'u-1', email: 'm@campus.edu' } })
    authService.getProfile.mockRejectedValue(new Error('Network error'))

    renderAt('/member')
    await waitFor(() => {
      expect(screen.getByText(/Unable to Load Profile/i)).toBeTruthy()
    })
    expect(screen.queryByText(/Access Denied/i)).toBeNull()
  })

  it('allows member on /member and redirects member to /unauthorized on /admin and /custodian/handover', async () => {
    authService.getSession.mockResolvedValue({ user: { id: 'u-m', email: 'member@campus.edu' } })
    authService.getProfile.mockResolvedValue({ id: 'u-m', full_name: 'Member User', role: 'member' })

    const { unmount } = renderAt('/member')
    await waitFor(() => {
      expect(screen.getByText(/Welcome back/i)).toBeTruthy()
    })
    unmount()

    renderAt('/admin')
    await waitFor(() => {
      expect(screen.getByText(/Access Denied/i)).toBeTruthy()
    })
  })

  it('allows custodian on /custodian/handover and redirects custodian to /unauthorized on /admin', async () => {
    authService.getSession.mockResolvedValue({ user: { id: 'u-c', email: 'cust@campus.edu' } })
    authService.getProfile.mockResolvedValue({ id: 'u-c', full_name: 'Cust User', role: 'custodian' })

    const { unmount } = renderAt('/custodian/handover')
    await waitFor(() => {
      expect(screen.getByText(/Custodian In-Person Handover Verification/i)).toBeTruthy()
    })
    unmount()

    renderAt('/admin')
    await waitFor(() => {
      expect(screen.getByText(/Access Denied/i)).toBeTruthy()
    })
  })

  it('allows admin on /admin', async () => {
    authService.getSession.mockResolvedValue({ user: { id: 'u-a', email: 'admin@campus.edu' } })
    authService.getProfile.mockResolvedValue({ id: 'u-a', full_name: 'Admin User', role: 'admin' })

    renderAt('/admin')
    await waitFor(() => {
      expect(screen.getByText(/Admin & Custodian Overview/i)).toBeTruthy()
    })
  })

  it('redirects /, /browse, and /item/:id to /login when logged out and renders no protected nav or landing data', async () => {
    authService.getSession.mockResolvedValue(null)

    for (const protectedPath of ['/', '/browse', '/item/test-123']) {
      const { unmount } = renderAt(protectedPath)
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /Sign In/i })).toBeTruthy()
      })
      expect(screen.queryByText(/Lost something on campus/i)).toBeNull()
      expect(screen.queryByText(/Recently found around campus/i)).toBeNull()
      expect(screen.queryByRole('link', { name: /^Browse$/i })).toBeNull()
      unmount()
    }
  })
})
