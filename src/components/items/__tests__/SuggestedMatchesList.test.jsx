// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

/**
 * `vi.hoisted` is required because `vi.mock` is hoisted above the imports; a
 * plain `const navigateMock = vi.fn()` would be in its temporal dead zone.
 */
const { navigateMock } = vi.hoisted(() => ({ navigateMock: vi.fn() }))

vi.mock('react-router-dom', () => ({
  useNavigate: () => navigateMock,
}))

/**
 * SuggestedMatchesList imports no service modules (it is presentational), so
 * the only things mocked here are the router and — for the claim assertions —
 * the caller-supplied callbacks. Card/Button/StatusBadge/lucide render for real.
 */
import { SuggestedMatchesList } from '../SuggestedMatchesList.jsx'
import { ITEM_COLUMNS, ITEM_STATUSES, ITEM_TYPES } from '../../../utils/dbContract.js'

const buildCandidate = (overrides = {}) => ({
  id: 'found-1',
  type: ITEM_TYPES.FOUND,
  category: 'Electronics',
  title: 'Sony WH-1000XM5 headphones',
  color: 'Black',
  brand: 'Sony',
  [ITEM_COLUMNS.DATE_REPORTED]: '2026-11-10',
  location: 'Main Library',
  status: ITEM_STATUSES.IN_CUSTODY,
  image_url: null,
  ...overrides,
})

const buildBreakdown = () => ({
  titleDescription: { score: 0.9, weight: 35, weightedScore: 31.5 },
  colour: { score: 1, weight: 20, weightedScore: 20 },
  brand: { score: 1, weight: 15, weightedScore: 15 },
  date: { score: 1, weight: 15, weightedScore: 15 },
  location: { score: 0.85, weight: 15, weightedScore: 12.75 },
})

const buildEntry = (overrides = {}) => ({
  candidate: buildCandidate(),
  totalScore: 86.4,
  breakdown: buildBreakdown(),
  isMatch: true,
  ...overrides,
})

beforeEach(() => {
  navigateMock.mockReset()
})

afterEach(() => {
  cleanup()
})

describe('SuggestedMatchesList', () => {
  it('shows the empty state when there are no matches', () => {
    render(<SuggestedMatchesList matches={[]} />)

    expect(screen.getByText('No suggested matches yet')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /claim/i })).toBeNull()
  })

  it('shows the error state instead of matches and never renders a Claim button', () => {
    render(
      <SuggestedMatchesList
        matches={[buildEntry()]}
        error="Matches table is unavailable."
      />
    )

    expect(screen.getByText('Matches table is unavailable.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /claim/i })).toBeNull()
  })

  it('rounds the confidence badge to a whole percentage', () => {
    render(
      <SuggestedMatchesList
        matches={[
          buildEntry({ totalScore: 74.6 }),
          buildEntry({
            candidate: buildCandidate({ id: 'found-2' }),
            totalScore: 74.4,
          }),
          buildEntry({
            candidate: buildCandidate({ id: 'found-3' }),
            totalScore: 39.5,
          }),
        ]}
      />
    )

    expect(screen.getByText('75% Confidence')).toBeTruthy()
    expect(screen.getByText('74% Confidence')).toBeTruthy()
    expect(screen.getByText('40% Confidence')).toBeTruthy()
  })

  it('renders one labelled weight chip per breakdown attribute', () => {
    render(<SuggestedMatchesList matches={[buildEntry()]} />)

    expect(screen.getByText('Title / Desc: 31.5/35')).toBeTruthy()
    expect(screen.getByText('Colour: 20/20')).toBeTruthy()
    expect(screen.getByText('Brand: 15/15')).toBeTruthy()
    expect(screen.getByText('Date: 15/15')).toBeTruthy()
    expect(screen.getByText('Location: 12.75/15')).toBeTruthy()
  })

  it('Claim from a LOST report navigates to /claim/<foundId> with the lost id and rounded score', () => {
    render(
      <SuggestedMatchesList
        matches={[buildEntry({ totalScore: 86.4 })]}
        sourceItem={{ id: 'lost-1', type: ITEM_TYPES.LOST }}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /claim/i }))

    expect(navigateMock).toHaveBeenCalledTimes(1)
    const url = navigateMock.mock.calls[0][0]
    expect(url).toBe('/claim/found-1?lostItemId=lost-1&score=86')
    expect(url).not.toMatch(/matchId/)
  })

  it('Claim from a FOUND report still passes the candidate lost id (regression)', () => {
    render(
      <SuggestedMatchesList
        matches={[
          buildEntry({
            candidate: buildCandidate({ id: 'lost-9', type: ITEM_TYPES.LOST }),
            totalScore: 71.4,
          }),
        ]}
        sourceItem={{ id: 'found-1', type: ITEM_TYPES.FOUND, status: 'IN_CUSTODY' }}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /claim/i }))

    const url = navigateMock.mock.calls[0][0]
    expect(url).toBe('/claim/found-1?lostItemId=lost-9&score=71')
    expect(url).not.toMatch(/matchId/)
  })

  it('hands the claim to onClaimMatch instead of navigating when a handler is supplied', () => {
    const onClaimMatch = vi.fn()
    render(
      <SuggestedMatchesList
        matches={[buildEntry()]}
        sourceItem={{ id: 'lost-1', type: ITEM_TYPES.LOST }}
        onClaimMatch={onClaimMatch}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /claim/i }))

    expect(navigateMock).not.toHaveBeenCalled()
    expect(onClaimMatch).toHaveBeenCalledTimes(1)
    expect(onClaimMatch.mock.calls[0][0]).toMatchObject({
      claimItemId: 'found-1',
      lostItemId: 'lost-1',
    })
  })

  it('hides Claim for a FOUND candidate that is already RETURNED', () => {
    render(
      <SuggestedMatchesList
        matches={[buildEntry({ candidate: buildCandidate({ status: ITEM_STATUSES.RETURNED }) })]}
        sourceItem={{ id: 'lost-1', type: ITEM_TYPES.LOST }}
      />
    )

    expect(screen.queryByRole('button', { name: /claim/i })).toBeNull()
    // The card is still useful for verification, so Inspect stays.
    expect(screen.getByRole('button', { name: /inspect/i })).toBeTruthy()
  })

  it('offers Claim only for REPORTED / IN_CUSTODY candidates', () => {
    render(
      <SuggestedMatchesList
        matches={[
          buildEntry({ candidate: buildCandidate({ id: 'f-reported', status: ITEM_STATUSES.REPORTED }) }),
          buildEntry({ candidate: buildCandidate({ id: 'f-custody', status: ITEM_STATUSES.IN_CUSTODY }) }),
          buildEntry({ candidate: buildCandidate({ id: 'f-claimed', status: ITEM_STATUSES.CLAIMED }) }),
          buildEntry({ candidate: buildCandidate({ id: 'f-disposed', status: ITEM_STATUSES.DISPOSED }) }),
        ]}
        sourceItem={{ id: 'lost-1', type: ITEM_TYPES.LOST }}
      />
    )

    expect(screen.getAllByRole('button', { name: /claim/i })).toHaveLength(2)
  })

  it('decides claimability from the source item when the page is for a FOUND item', () => {
    render(
      <SuggestedMatchesList
        matches={[buildEntry({ candidate: buildCandidate({ id: 'lost-9', type: ITEM_TYPES.LOST }) })]}
        sourceItem={{ id: 'found-1', type: ITEM_TYPES.FOUND, status: ITEM_STATUSES.RETURNED }}
      />
    )

    // The claim target here is the source FOUND item, which is already returned.
    expect(screen.queryByRole('button', { name: /claim/i })).toBeNull()
  })

  it('Inspect navigates to the candidate detail route', () => {
    render(<SuggestedMatchesList matches={[buildEntry()]} />)

    fireEvent.click(screen.getByRole('button', { name: /inspect/i }))

    expect(navigateMock).toHaveBeenCalledWith('/item/found-1')
  })
})
