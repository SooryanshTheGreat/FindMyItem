import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockFrom, mockGetUser } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockGetUser: vi.fn(),
}))

vi.mock('../../lib/supabase.js', () => ({
  supabase: {
    from: mockFrom,
    storage: { from: vi.fn() },
    auth: { getUser: mockGetUser },
  },
}))

import {
  MATCH_STATUSES,
  MATCH_CANDIDATE_COLUMNS,
  findMatchesForItem,
  generateMatchesForItem,
  saveSuggestedMatches,
  getSavedMatchesForItem,
} from '../matchingService.js'
import {
  ITEM_COLUMNS,
  ITEM_STATUSES,
  ITEM_TYPES,
  MATCH_COLUMNS,
} from '../../utils/dbContract.js'

function createQueryMock(result) {
  const builder = {
    select: vi.fn(() => builder),
    insert: vi.fn(() => builder),
    upsert: vi.fn(() => builder),
    update: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    in: vi.fn(() => builder),
    or: vi.fn(() => builder),
    order: vi.fn(() => builder),
    range: vi.fn(() => builder),
    single: vi.fn(() => Promise.resolve(result)),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  }
  return builder
}

describe('matchingService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
  })

  it('queries only REPORTED and IN_CUSTODY opposite-type items by default (excluding CLAIMED)', async () => {
    const itemsQuery = createQueryMock({
      data: [
        {
          id: 'found-1',
          type: ITEM_TYPES.FOUND,
          category: 'Electronics',
          title: 'Black Sony Headphones',
          color: 'Black',
          brand: 'Sony',
          date_reported: '2026-11-28',
          location: 'Library',
          status: ITEM_STATUSES.IN_CUSTODY,
        },
      ],
      error: null,
      count: 1,
    })
    mockFrom.mockReturnValue(itemsQuery)

    const lostItem = {
      id: 'lost-1',
      type: ITEM_TYPES.LOST,
      category: 'Electronics',
      title: 'Black Sony Headphones',
      colour: 'Black',
      brand: 'Sony',
      incident_date: '2026-11-28',
      location: 'Library',
    }

    const res = await findMatchesForItem(lostItem, { threshold: 40 })
    expect(res.error).toBeNull()
    expect(itemsQuery.select).toHaveBeenCalledWith(MATCH_CANDIDATE_COLUMNS)
    expect(itemsQuery.select.mock.calls[0][0]).not.toContain('private_details')
    expect(itemsQuery.select.mock.calls[0][0]).not.toContain('*')
    expect(itemsQuery.eq).toHaveBeenCalledWith(ITEM_COLUMNS.TYPE, ITEM_TYPES.FOUND)
    expect(itemsQuery.in).toHaveBeenCalledWith(ITEM_COLUMNS.STATUS, [
      ITEM_STATUSES.REPORTED,
      ITEM_STATUSES.IN_CUSTODY,
    ])
    expect(res.data).toHaveLength(1)
    expect(res.data[0].totalScore).toBe(100)
  })

  describe('saveSuggestedMatches schema & RLS fallbacks', () => {
    const targetItem = { id: 'lost-1', type: 'LOST' }
    const sampleMatches = [
      {
        candidate: { id: 'found-1', type: 'FOUND' },
        totalScore: 85,
        breakdown: { titleDescription: { score: 0.9, weight: 35, weightedScore: 31.5 } },
      },
    ]

    it('falls back to compact payload when breakdown is missing (42703) and confidence_score when score is missing (PGRST204)', async () => {
      const step1 = createQueryMock({ data: null, error: { code: '42703', message: 'column "breakdown" does not exist' } })
      const step2 = createQueryMock({ data: null, error: { code: 'PGRST204', message: 'Could not find the \'score\' column' } })
      const step3 = createQueryMock({ data: [{ id: 'm1', confidence_score: 85 }], error: null })

      mockFrom
        .mockReturnValueOnce(step1)
        .mockReturnValueOnce(step2)
        .mockReturnValueOnce(step3)

      const res = await saveSuggestedMatches(targetItem, sampleMatches)
      expect(res.error).toBeNull()
      expect(res.data.persisted).toBe(true)
      expect(res.data.count).toBe(1)
      expect(step3.upsert).toHaveBeenCalledWith(
        [{
          [MATCH_COLUMNS.LOST_ITEM_ID]: 'lost-1',
          [MATCH_COLUMNS.FOUND_ITEM_ID]: 'found-1',
          confidence_score: 85,
          [MATCH_COLUMNS.STATUS]: MATCH_STATUSES.SUGGESTED,
        }],
        { onConflict: `${MATCH_COLUMNS.LOST_ITEM_ID},${MATCH_COLUMNS.FOUND_ITEM_ID}` }
      )
    })

    it('falls back to plain insert when unique constraint is absent (42P10)', async () => {
      const upsertErr = createQueryMock({ data: null, error: { code: '42P10', message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification' } })
      const plainInsert = createQueryMock({ data: [{ id: 'm1', score: 85 }], error: null })

      mockFrom
        .mockReturnValueOnce(upsertErr)
        .mockReturnValueOnce(plainInsert)

      const res = await saveSuggestedMatches(targetItem, sampleMatches)
      expect(res.error).toBeNull()
      expect(res.data.persisted).toBe(true)
      expect(plainInsert.insert).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['42P01', 'relation "matches" does not exist'],
      ['PGRST205', 'Could not find the table \'public.matches\' in the schema cache'],
      ['42501', 'new row violates row-level security policy'],
    ])('degrades gracefully on %s without failing generateMatchesForItem', async (code, message) => {
      const itemsQuery = createQueryMock({
        data: [{ id: 'found-1', type: ITEM_TYPES.FOUND, category: 'Keys', title: 'Dorm Keys', status: ITEM_STATUSES.REPORTED }],
        error: null,
        count: 1,
      })
      const matchesErrQuery = createQueryMock({ data: null, error: { code, message } })

      mockFrom
        .mockReturnValueOnce(itemsQuery)
        .mockReturnValueOnce(matchesErrQuery)

      const res = await generateMatchesForItem(
        { id: 'lost-1', type: ITEM_TYPES.LOST, category: 'Keys', title: 'Dorm Keys' },
        { threshold: 30 }
      )

      expect(res.error).toBeNull()
      expect(res.data).toHaveLength(1)
      expect(res.meta.persisted).toBe(false)
      expect(res.meta.persistWarning).toContain(message)
    })
  })

  describe('getSavedMatchesForItem', () => {
    it('falls back to select(*) on PGRST200 and sorts by score/confidence_score descending', async () => {
      const joinErr = createQueryMock({ data: null, error: { code: 'PGRST200', message: 'Could not find a relationship' } })
      const plainSelect = createQueryMock({
        data: [
          { id: 'm1', confidence_score: 62 },
          { id: 'm2', score: 91 },
        ],
        error: null,
      })

      mockFrom
        .mockReturnValueOnce(joinErr)
        .mockReturnValueOnce(plainSelect)

      const res = await getSavedMatchesForItem('lost-1')
      expect(res.error).toBeNull()
      expect(res.data.map((m) => m.id)).toEqual(['m2', 'm1'])
    })
  })
})
