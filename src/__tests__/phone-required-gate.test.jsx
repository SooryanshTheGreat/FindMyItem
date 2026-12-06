// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { PhoneRequiredGate } from '../components/common/PhoneRequiredGate'

vi.mock('../lib/api', () => ({
  api: {
    get: vi.fn(),
    put: vi.fn(),
  },
}))

import { api } from '../lib/api'

describe('PhoneRequiredGate UI guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('blocks protected children and shows Add your phone number prompt when phone is missing', async () => {
    api.get.mockResolvedValue({ success: true, data: { has_phone: false, phone: null } })

    render(
      <PhoneRequiredGate userId="user-1">
        <div>Protected Report Form</div>
      </PhoneRequiredGate>
    )

    await waitFor(() => {
      expect(screen.getAllByText(/Add your phone number/i).length).toBeGreaterThan(0)
    })
    expect(screen.queryByText(/Protected Report Form/i)).toBeNull()
  })

  it('renders children when user already has a phone number', async () => {
    api.get.mockResolvedValue({ success: true, data: { has_phone: true, phone: '+919000000001' } })

    render(
      <PhoneRequiredGate userId="user-1">
        <div>Protected Report Form</div>
      </PhoneRequiredGate>
    )

    await waitFor(() => {
      expect(screen.getByText(/Protected Report Form/i)).toBeTruthy()
    })
  })
})
