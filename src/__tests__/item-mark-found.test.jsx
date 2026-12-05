// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import ItemDetailPage from '../pages/items/ItemDetailPage'

const mockGetItemById = vi.fn()
const mockGetItemPrivateDetails = vi.fn()
const mockUpdateItemStatus = vi.fn()
const mockApiGet = vi.fn()
const mockToastSuccess = vi.fn()
const mockToastError = vi.fn()

let mockAuthState = {
  user: { id: 'owner-1', email: 'owner@demo.local' },
  role: 'MEMBER',
}

vi.mock('../demo/demoAuth.js', () => ({
  useAuth: () => mockAuthState,
}))

vi.mock('../lib/api.js', () => ({
  api: {
    get: (...args) => mockApiGet(...args),
  },
}))

vi.mock('../services/itemService.js', () => ({
  getItemById: (...args) => mockGetItemById(...args),
  getItemPrivateDetails: (...args) => mockGetItemPrivateDetails(...args),
  updateItemStatus: (...args) => mockUpdateItemStatus(...args),
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args) => mockToastSuccess(...args),
    error: (...args) => mockToastError(...args),
  },
}))

function renderDetail(itemId = 'lost-1') {
  return render(
    <MemoryRouter
      initialEntries={[`/item/${itemId}`]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route path="/item/:id" element={<ItemDetailPage />} />
      </Routes>
    </MemoryRouter>
  )
}

describe('ItemDetailPage Mark as Found', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthState = {
      user: { id: 'owner-1', email: 'owner@demo.local' },
      role: 'MEMBER',
    }
    mockGetItemPrivateDetails.mockResolvedValue({ data: null, error: null })
    mockApiGet.mockResolvedValue({ success: true, data: [] })
  })

  it('shows Mark as Found for owner of a reported lost item and updates to returned on confirm', async () => {
    mockGetItemById
      .mockResolvedValueOnce({
        data: {
          id: 'lost-1',
          type: 'lost',
          category: 'Electronics',
          title: 'Black wireless earbuds',
          status: 'reported',
          created_by: 'owner-1',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          id: 'lost-1',
          type: 'lost',
          category: 'Electronics',
          title: 'Black wireless earbuds',
          status: 'returned',
          created_by: 'owner-1',
        },
        error: null,
      })

    mockUpdateItemStatus.mockResolvedValue({
      data: { id: 'lost-1', status: 'returned' },
      error: null,
    })

    renderDetail('lost-1')

    const markBtn = await screen.findByRole('button', { name: /Mark as Found/i })
    fireEvent.click(markBtn)

    expect(await screen.findByText(/Confirm Mark as Found/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Confirm Found/i }))

    await waitFor(() => {
      expect(mockUpdateItemStatus).toHaveBeenCalledWith('lost-1', 'returned', {
        strictTransition: true,
      })
      expect(mockToastSuccess).toHaveBeenCalled()
    })

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Mark as Found/i })).toBeNull()
    })
  })

  it('hides Mark as Found for non-owner member', async () => {
    mockAuthState = {
      user: { id: 'other-user-2', email: 'other@demo.local' },
      role: 'MEMBER',
    }
    mockGetItemById.mockResolvedValue({
      data: {
        id: 'lost-1',
        type: 'lost',
        category: 'Electronics',
        title: 'Black wireless earbuds',
        status: 'reported',
        created_by: 'owner-1',
      },
      error: null,
    })

    renderDetail('lost-1')

    expect(await screen.findByText('Black wireless earbuds')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Mark as Found/i })).toBeNull()
  })

  it('shows error toast and does not claim success when backend update fails', async () => {
    mockGetItemById.mockResolvedValue({
      data: {
        id: 'lost-1',
        type: 'lost',
        category: 'Electronics',
        title: 'Black wireless earbuds',
        status: 'reported',
        created_by: 'owner-1',
      },
      error: null,
    })
    mockUpdateItemStatus.mockResolvedValue({
      data: null,
      error: { message: 'RLS permission denied' },
    })

    renderDetail('lost-1')

    fireEvent.click(await screen.findByRole('button', { name: /Mark as Found/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Confirm Found/i }))

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith('RLS permission denied')
      expect(mockToastSuccess).not.toHaveBeenCalled()
    })
    expect(screen.getByRole('button', { name: /Mark as Found/i })).toBeTruthy()
  })

  it('shows Claim this item on active in_stock found item for non-reporter and View your claim if active claim exists', async () => {
    mockAuthState = {
      user: { id: 'member-2', email: 'claimant@demo.local' },
      role: 'MEMBER',
    }
    mockGetItemById.mockResolvedValue({
      data: {
        id: 'found-1',
        type: 'found',
        category: 'Other',
        title: 'Black umbrella',
        status: 'in_stock',
        created_by: 'finder-1',
      },
      error: null,
    })
    mockApiGet.mockResolvedValueOnce({ success: true, data: [] })

    renderDetail('found-1')
    expect(await screen.findByRole('button', { name: /Claim this item/i })).toBeTruthy()

    mockApiGet.mockResolvedValueOnce({
      success: true,
      data: [{ id: 'claim-1', item_id: 'found-1', claim_status: 'pending' }],
    })
    renderDetail('found-1')
    expect(await screen.findByRole('button', { name: /View your claim/i })).toBeTruthy()
  })
})
