import { describe, expect, it } from 'vitest'
import { findMatches, scoreMatch } from '../src/lib/matching'

describe('Matching Engine (pure)', () => {
  it('scores "black earbuds" vs "black wireless earbuds" as High (>= 70)', () => {
    const lost = {
      id: 'lost-1',
      type: 'LOST',
      title: 'black earbuds',
      category: 'Electronics',
      color: 'Black',
      description: 'Black charging case with tiny scratch',
      location: 'Main Library 2nd Floor',
      status: 'REPORTED',
    }
    const found = {
      id: 'found-1',
      type: 'FOUND',
      title: 'black wireless earbuds',
      category: 'electronics',
      color: 'black',
      description: 'Wireless earbuds in black charging case',
      location: 'Library 2nd Floor desk',
      status: 'IN_STOCK',
    }

    const result = scoreMatch(lost, found)
    expect(result.score).toBeGreaterThanOrEqual(70)
    expect(result.confidence).toBe('High')

    const matches = findMatches(lost, [found])
    expect(matches).toHaveLength(1)
    expect(matches[0].confidence).toBe('High')
  })

  it('keeps unrelated items below 20 and hides them in findMatches', () => {
    const lost = {
      id: 'lost-2',
      type: 'LOST',
      title: 'black earbuds',
      category: 'Electronics',
      color: 'Black',
      description: 'Wireless audio pods',
      location: 'Library',
      status: 'REPORTED',
    }
    const unrelated = {
      id: 'found-2',
      type: 'FOUND',
      title: 'red leather wallet',
      category: 'Wallet',
      color: 'Red',
      description: 'Contains metro pass',
      location: 'Cafeteria',
      status: 'IN_STOCK',
    }

    const result = scoreMatch(lost, unrelated)
    expect(result.score).toBeLessThan(20)
    expect(result.confidence).toBeNull()
    expect(findMatches(lost, [unrelated])).toHaveLength(0)
  })

  it('excludes RETURNED, CLAIMED, DISPOSED, and TRANSFERRED items', () => {
    const lost = {
      id: 'lost-3',
      type: 'LOST',
      title: 'black earbuds',
      category: 'Electronics',
      color: 'Black',
      status: 'REPORTED',
    }

    const candidates = ['RETURNED', 'CLAIMED', 'DISPOSED', 'TRANSFERRED'].map((status, i) => ({
      id: `found-excl-${i}`,
      type: 'FOUND',
      title: 'black earbuds',
      category: 'Electronics',
      color: 'Black',
      status,
    }))

    expect(findMatches(lost, candidates)).toHaveLength(0)
  })

  it('prevents self-match and same-type LOST-to-LOST matching, and strips private_details', () => {
    const lost = {
      id: 'same-id-1',
      type: 'LOST',
      title: 'black earbuds',
      category: 'Electronics',
      color: 'Black',
      status: 'REPORTED',
    }

    const selfItem = { ...lost }
    const anotherLost = { ...lost, id: 'other-lost-id', type: 'LOST' }
    const validFound = {
      id: 'valid-found-1',
      type: 'FOUND',
      title: 'black earbuds',
      category: 'Electronics',
      color: 'Black',
      status: 'IN_STOCK',
      private_details: 'TOP_SECRET_SERIAL',
    }

    const matches = findMatches(lost, [selfItem, anotherLost, validFound])
    expect(matches).toHaveLength(1)
    expect(matches[0].item.id).toBe('valid-found-1')
    expect(matches[0].item.private_details).toBeUndefined()
  })
})
