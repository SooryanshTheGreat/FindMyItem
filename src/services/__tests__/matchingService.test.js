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
    maybeSingle: vi.fn(() => Promise.resolve(result)),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  }
  return builder
}

describe('matchingService', () => {
  beforeEach(() => {
    // reset (not just clear) so one-shot mock return queues do not leak
    // between tests now that persistence issues two queries per match.
    mockFrom.mockReset()
    mockGetUser.mockReset()
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
  })

  it('queries only reported and in_custody opposite-type items by default (excluding claimed)', async () => {
    const itemsQuery = createQueryMock({
      data: [
        {
          id: 'found-1',
          type: ITEM_TYPES.FOUND,
          category: 'Electronics',
          title: 'Black Sony Headphones',
          color: 'Black',
          brand: 'Sony',
          date_lost_or_found: '2026-11-28',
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
    expect(itemsQuery.select.mock.calls[0][0]).not.toContain(ITEM_COLUMNS.PRIVATE_DETAILS)
    expect(itemsQuery.select.mock.calls[0][0]).not.toContain('*')
    expect(itemsQuery.eq).toHaveBeenCalledWith(ITEM_COLUMNS.TYPE, ITEM_TYPES.FOUND)
    expect(itemsQuery.in).toHaveBeenCalledWith(ITEM_COLUMNS.STATUS, [
      ITEM_STATUSES.REPORTED,
      ITEM_STATUSES.IN_CUSTODY,
    ])
    expect(res.data).toHaveLength(1)
    expect(res.data[0].totalScore).toBe(100)
  })

  describe('saveSuggestedMatches (canonical matches contract)', () => {
    const targetItem = { id: 'lost-1', type: ITEM_TYPES.LOST }
    const sampleMatches = [
      {
        candidate: { id: 'found-1', type: ITEM_TYPES.FOUND },
        totalScore: 85,
        breakdown: { titleDescription: { score: 0.9, weight: 35, weightedScore: 31.5 } },
      },
    ]

    it('inserts a canonical suggestion when the pair is new', async () => {
      const findQuery = createQueryMock({ data: null, error: null })
      const insertQuery = createQueryMock({
        data: [{ id: 'm1', confidence_score: 85 }],
        error: null,
      })
      mockFrom.mockReturnValueOnce(findQuery).mockReturnValueOnce(insertQuery)

      const res = await saveSuggestedMatches(targetItem, sampleMatches)
      expect(res.error).toBeNull()
      expect(res.data.persisted).toBe(true)
      expect(res.data.count).toBe(1)
      expect(findQuery.maybeSingle).toHaveBeenCalled()
      expect(insertQuery.insert).toHaveBeenCalledWith({
        [MATCH_COLUMNS.LOST_ITEM_ID]: 'lost-1',
        [MATCH_COLUMNS.FOUND_ITEM_ID]: 'found-1',
        [MATCH_COLUMNS.SCORE]: 85,
        [MATCH_COLUMNS.STATUS]: MATCH_STATUSES.SUGGESTED,
      })
    })

    it('updates the existing pair instead of inserting a duplicate', async () => {
      const findQuery = createQueryMock({ data: { id: 'm1' }, error: null })
      const updateQuery = createQueryMock({
        data: [{ id: 'm1', confidence_score: 85 }],
        error: null,
      })
      mockFrom.mockReturnValueOnce(findQuery).mockReturnValueOnce(updateQuery)

      const res = await saveSuggestedMatches(targetItem, sampleMatches)
      expect(res.error).toBeNull()
      expect(res.data.persisted).toBe(true)
      expect(updateQuery.update).toHaveBeenCalledTimes(1)
      expect(updateQuery.eq).toHaveBeenCalledWith(MATCH_COLUMNS.ID, 'm1')
      expect(updateQuery.insert).not.toHaveBeenCalled()
    })

    it.each([
      ['42P01', 'relation "matches" does not exist'],
      ['PGRST205', "Could not find the table 'public.matches' in the schema cache"],
      ['42501', 'new row violates row-level security policy'],
    ])('degrades gracefully on %s without failing generateMatchesForItem', async (code, message) => {
      const itemsQuery = createQueryMock({
        data: [{ id: 'found-1', type: ITEM_TYPES.FOUND, category: 'Keys', title: 'Dorm Keys', status: ITEM_STATUSES.REPORTED }],
        error: null,
        count: 1,
      })
      const matchesErrQuery = createQueryMock({ data: null, error: { code, message } })

      mockFrom.mockReturnValueOnce(itemsQuery).mockReturnValueOnce(matchesErrQuery)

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
    it('falls back to select(*) on PGRST200 and sorts by confidence_score descending', async () => {
      const joinErr = createQueryMock({ data: null, error: { code: 'PGRST200', message: 'Could not find a relationship' } })
      const plainSelect = createQueryMock({
        data: [
          { id: 'm1', confidence_score: 62 },
          { id: 'm2', confidence_score: 91 },
        ],
        error: null,
      })

      mockFrom.mockReturnValueOnce(joinErr).mockReturnValueOnce(plainSelect)

      const res = await getSavedMatchesForItem('lost-1')
      expect(res.error).toBeNull()
      expect(res.data.map((m) => m.id)).toEqual(['m2', 'm1'])
    })
  })
})
