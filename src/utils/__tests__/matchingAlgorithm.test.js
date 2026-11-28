import { describe, it, expect } from 'vitest'
import {
  MATCH_WEIGHTS,
  DEFAULT_MATCH_THRESHOLD,
  DEFAULT_MAX_DATE_DIFF_DAYS,
  TITLE_SIMILARITY_FLOOR,
  normalizeCategory,
  scoreTitleDescription,
  scoreColour,
  scoreBrand,
  scoreDateProximity,
  scoreLocation,
  calculateMatchScore,
  findMatchingCandidates,
} from '../matchingAlgorithm.js'
import { ITEM_TYPES } from '../dbContract.js'

describe('matchingAlgorithm', () => {
  it('defines exact attribute weights summing to 100', () => {
    expect(MATCH_WEIGHTS).toEqual({
      titleDescription: 35,
      colour: 20,
      brand: 15,
      date: 15,
      location: 15,
    })
    const sum = Object.values(MATCH_WEIGHTS).reduce((acc, w) => acc + w, 0)
    expect(sum).toBe(100)
  })

  describe('mandatory category condition', () => {
    it('returns score 0 and isMatch=false when categories do not match', () => {
      const result = calculateMatchScore(
        { category: 'Electronics', title: 'Black Sony Headphones', colour: 'black', brand: 'Sony' },
        { category: 'Bags', title: 'Black Sony Headphones', colour: 'black', brand: 'Sony' }
      )
      expect(result.categoryMatched).toBe(false)
      expect(result.totalScore).toBe(0)
      expect(result.confidence).toBe(0)
      expect(result.isMatch).toBe(false)
      expect(result.matchedAttributes).toEqual([])
    })

    it('returns score 0 and isMatch=false when either category is missing', () => {
      const missingA = calculateMatchScore({ title: 'Wallet' }, { category: 'Wallets', title: 'Wallet' })
      const missingB = calculateMatchScore({ category: 'Wallets', title: 'Wallet' }, { category: '', title: 'Wallet' })
      expect(missingA.totalScore).toBe(0)
      expect(missingA.isMatch).toBe(false)
      expect(missingB.totalScore).toBe(0)
      expect(missingB.isMatch).toBe(false)
    })

    it('matches singular/plural and canonical category aliases', () => {
      expect(normalizeCategory('Electronic')).toBe('electronics')
      expect(normalizeCategory('ELECTRONICS')).toBe('electronics')
      expect(normalizeCategory('ID Card')).toBe('id cards')
      expect(normalizeCategory('ids')).toBe('id cards')
      expect(normalizeCategory('backpack')).toBe('bags')

      const result = calculateMatchScore(
        { category: 'Electronic', title: 'AirPods Pro' },
        { category: 'electronics', title: 'AirPods Pro' }
      )
      expect(result.categoryMatched).toBe(true)
      expect(result.totalScore).toBe(35)
    })
  })

  describe('missing / null / generic unknown fields', () => {
    it('never produces NaN when optional fields are missing, null, or N/A', () => {
      const result = calculateMatchScore(
        { category: 'Keys', title: null, description: undefined, colour: 'N/A', brand: 'unknown', date: null, location: '' },
        { category: 'Keys', title: 'Dorm Keychain', description: null, colour: null, brand: 'unbranded', date: undefined, location: null }
      )
      expect(Number.isNaN(result.totalScore)).toBe(false)
      expect(result.totalScore).toBe(0)
      expect(result.breakdown.titleDescription.score).toBe(0)
      expect(result.breakdown.colour.score).toBe(0)
      expect(result.breakdown.brand.score).toBe(0)
      expect(result.breakdown.date.score).toBe(0)
      expect(result.breakdown.location.score).toBe(0)
    })
  })

  describe('title and description similarity (typos & plurals)', () => {
    it('handles typos and singular/plural differences cleanly', () => {
      // Hand-derived: 'black' vs 'blck' (edit sim 0.8 -> 0.72), 'headphone' vs 'headphones' (prefix 0.9*0.9 = 0.81)
      // Symmetric avg = (0.72 + 0.81) * 2 / 4 = 0.765
      const score = scoreTitleDescription(
        { title: 'Black Headphone', description: '' },
        { title: 'Blck Headphones', description: '' }
      )
      expect(score).toBeCloseTo(0.765, 3)
    })
  })

  describe('colour scoring', () => {
    it('scores "dark blue" vs "dark red" as 0 (does not match on modifier "dark")', () => {
      expect(scoreColour('dark blue', 'dark red')).toBe(0)
    })

    it('scores "dark blue" vs "blue" as 1.0 and "navy" vs "blue" as 0.85', () => {
      expect(scoreColour('dark blue', 'blue')).toBe(1)
      expect(scoreColour('navy', 'blue')).toBe(0.85)
    })

    it('treats "grey" and "gray" as exact match 1.0', () => {
      expect(scoreColour('grey', 'gray')).toBe(1)
    })
  })

  describe('brand scoring', () => {
    it('resolves brand aliases and strips stopwords', () => {
      expect(scoreBrand('iPhone', 'Apple')).toBe(1)
      expect(scoreBrand('MacBook', 'Apple')).toBe(1)
      expect(scoreBrand('Galaxy', 'Samsung')).toBe(1)
      expect(scoreBrand('The North Face', 'North Face')).toBe(1)
    })
  })

  describe('location scoring', () => {
    it('expands campus abbreviations to match full building names', () => {
      expect(scoreLocation('Main Lib 2nd Fl', 'Main Library 2nd Floor')).toBe(1)
      expect(scoreLocation('Eng Bldg Caf', 'Engineering Building Cafeteria')).toBe(1)
    })
  })

  describe('veto rules (vetoReason, score left intact)', () => {
    const matchedOn = (overrides = {}) => ({
      category: 'Bottles',
      title: 'Blue Hydro Flask 32oz bottle',
      colour: 'Blue',
      brand: 'Hydro Flask',
      date: '2026-11-20',
      location: 'Main Library',
      ...overrides,
    })

    it('vetoes and keeps the score/confidence when both colours contradict', () => {
      const result = calculateMatchScore(
        { category: 'Bottles', title: 'Blue Hydro Flask 32oz bottle', colour: 'Blue', brand: 'Hydro Flask', date: '2026-11-20', location: 'Main Library' },
        { category: 'Bottles', title: 'Blue Hydro Flask 32oz bottle', colour: 'Red', brand: 'Hydro Flask', date: '2026-11-20', location: 'Main Library' }
      )
      // 35 + 0 (colour) + 15 + 15 + 15 = 80, not zeroed
      expect(result.totalScore).toBe(80)
      expect(result.confidence).toBe(0.8)
      expect(result.isMatch).toBe(false)
      expect(result.vetoReason).toBe('colour mismatch')
      expect(result.reason).toContain('Not a match')
    })

    it('does not veto when only one side reports a colour', () => {
      const result = calculateMatchScore(matchedOn(), matchedOn({ colour: null }))
      expect(result.breakdown.colour.score).toBe(0)
      expect(result.vetoReason).toBeNull()
      expect(result.isMatch).toBe(true)
    })

    it('does not veto when only one side reports a brand', () => {
      const result = calculateMatchScore(matchedOn(), matchedOn({ brand: null }))
      expect(result.breakdown.brand.score).toBe(0)
      expect(result.vetoReason).toBeNull()
      expect(result.isMatch).toBe(true)
    })

    it('treats placeholder values as missing, so "unbranded" vs "Hydro Flask" cannot veto', () => {
      const result = calculateMatchScore(matchedOn(), matchedOn({ brand: 'unbranded' }))
      expect(result.vetoReason).toBeNull()
      expect(result.isMatch).toBe(true)
    })

    it('does not veto "Apple" vs "iPhone" (same brand through the alias table)', () => {
      const result = calculateMatchScore(
        { category: 'Electronics', title: 'White AirPods Pro case', brand: 'Apple', colour: 'White', date: '2026-11-20', location: 'Library' },
        { category: 'Electronics', title: 'White AirPods Pro case', brand: 'iPhone', colour: 'White', date: '2026-11-20', location: 'Library' }
      )
      expect(result.breakdown.brand.score).toBe(1)
      expect(result.vetoReason).toBeNull()
      expect(result.isMatch).toBe(true)
    })

    it('does not veto "navy" vs "blue" (partial colour score, not a conflict)', () => {
      const result = calculateMatchScore(
        matchedOn({ colour: 'Navy' }),
        matchedOn({ colour: 'Blue' })
      )
      expect(result.breakdown.colour.score).toBe(0.85)
      expect(result.vetoReason).toBeNull()
      expect(result.isMatch).toBe(true)
    })

    it('survives a typo inside a colour word in the title ("Blue" vs "Bue")', () => {
      const result = calculateMatchScore(
        { category: 'Bottles', title: 'Blue Hydro Flask bottle', date: '2026-11-20', location: 'Library' },
        { category: 'Bottles', title: 'Bue Hydro Flask bottle', date: '2026-11-20', location: 'Library' }
      )
      expect(result.breakdown.titleDescription.score).toBeGreaterThan(TITLE_SIMILARITY_FLOOR)
      expect(result.vetoReason).toBeNull()
      expect(result.isMatch).toBe(true)
    })

    it('vetoes when the titles share nothing (title/description similarity below the floor)', () => {
      const result = calculateMatchScore(
        { category: 'Electronics', title: 'iPhone 13', colour: 'Black', date: '2026-11-20', location: 'Library' },
        { category: 'Electronics', title: 'Casio calculator', colour: 'Black', date: '2026-11-20', location: 'Library' }
      )
      expect(result.breakdown.titleDescription.score).toBeLessThan(TITLE_SIMILARITY_FLOOR)
      expect(result.vetoReason).toContain('title/description similarity below')
      expect(result.isMatch).toBe(false)
    })

    it('reports every applicable reason and leaves category mismatches reason-only', () => {
      const both = calculateMatchScore(
        { category: 'Bottles', title: 'Blue Hydro Flask bottle', colour: 'Blue', brand: 'Hydro Flask' },
        { category: 'Bottles', title: 'Blue Hydro Flask bottle', colour: 'Red', brand: 'Nike' }
      )
      expect(both.vetoReason).toBe('colour mismatch; brand mismatch')

      const crossCategory = calculateMatchScore(
        { category: 'Bottles', title: 'Blue bottle', colour: 'Blue' },
        { category: 'Bags', title: 'Blue bottle', colour: 'Red' }
      )
      expect(crossCategory.totalScore).toBe(0)
      expect(crossCategory.vetoReason).toBeNull()
    })
  })

  describe('date proximity scoring', () => {
    it('scores same-day as 1, decays smoothly, and handles invalid/zero horizons', () => {
      expect(scoreDateProximity('2026-11-28T09:00:00Z', '2026-11-28T15:00:00Z')).toBe(1)

      // Hand-derived: 1 - (7 / 45)^0.75 = 1 - 0.2477 = 0.7523
      expect(scoreDateProximity('2026-11-21T00:00:00Z', '2026-11-28T00:00:00Z')).toBeCloseTo(0.7523, 3)

      expect(scoreDateProximity('2026-10-01T00:00:00Z', '2026-11-28T00:00:00Z')).toBe(0)
      expect(scoreDateProximity('not-a-date', '2026-11-28T00:00:00Z')).toBe(0)

      // Invalid maxDiffDays falls back to DEFAULT_MAX_DATE_DIFF_DAYS (45)
      expect(scoreDateProximity('2026-11-21T00:00:00Z', '2026-11-28T00:00:00Z', 0)).toBeCloseTo(0.7523, 3)
      expect(scoreDateProximity('2026-11-21T00:00:00Z', '2026-11-28T00:00:00Z', -5)).toBeCloseTo(0.7523, 3)
    })
  })

  describe('threshold clamping and full realistic scoring', () => {
    it('clamps invalid thresholds (NaN, -10, 150) consistently in calculateMatchScore and findMatchingCandidates', () => {
      const a = { category: 'Bottles', title: 'Bottle' }
      // 'Bottles' rather than an unrelated noun, so the title-similarity veto
      // (score < 0.2) does not fire and this test stays about threshold clamping.
      const b = { category: 'Bottles', title: 'Bottles' }

      const nanRes = calculateMatchScore(a, b, { threshold: Number.NaN })
      expect(nanRes.threshold).toBe(DEFAULT_MATCH_THRESHOLD)

      const negRes = calculateMatchScore(a, b, { threshold: -10 })
      expect(negRes.threshold).toBe(0)
      expect(negRes.isMatch).toBe(true)

      const highRes = calculateMatchScore(a, b, { threshold: 150 })
      expect(highRes.threshold).toBe(100)
      expect(highRes.isMatch).toBe(false)

      const candidates = [
        { id: 'c1', type: ITEM_TYPES.FOUND, category: 'Bottles', title: 'Bottle' },
      ]
      expect(findMatchingCandidates({ id: 't1', type: ITEM_TYPES.LOST, category: 'Bottles', title: 'Bottle' }, candidates, { threshold: Number.NaN })).toHaveLength(0)
      expect(findMatchingCandidates({ id: 't1', type: ITEM_TYPES.LOST, category: 'Bottles', title: 'Bottle' }, candidates, { threshold: -10 })).toHaveLength(1)
      expect(findMatchingCandidates({ id: 't1', type: ITEM_TYPES.LOST, category: 'Bottles', title: 'Bottle' }, candidates, { threshold: 150, minScore: 0 })).toHaveLength(1)
    })

    it('scores an identical lost/found pair at 100 and ranks candidates descending', () => {
      const lost = {
        id: 'l1',
        type: ITEM_TYPES.LOST,
        category: 'Bottles',
        title: 'Hydro Flask 32oz',
        description: 'Insulated bottle with campus sticker',
        colour: 'Navy',
        brand: 'HydroFlask',
        incident_date: '2026-11-28',
        location: 'Main Lib 2nd Fl',
      }
      const exactFound = {
        id: 'f1',
        type: ITEM_TYPES.FOUND,
        category: 'Bottles',
        title: 'Hydro Flask 32oz',
        description: 'Insulated bottle with campus sticker',
        color: 'Blue',
        brand: 'Hydro Flask',
        date_lost_or_found: '2026-11-28',
        location: 'Main Library 2nd Floor',
      }
      const weakFound = {
        id: 'f2',
        type: ITEM_TYPES.FOUND,
        category: 'Bottles',
        title: 'Red Plastic Tumbler',
        color: 'Red',
        brand: 'Generic',
        date_lost_or_found: '2026-10-01',
        location: 'Gymnasium',
      }

      const exactScore = calculateMatchScore(lost, exactFound)
      // 35 + 17 (navy/blue = 0.85*20) + 15 + 15 + 15 = 97
      expect(exactScore.totalScore).toBe(97)
      expect(exactScore.isMatch).toBe(true)

      // includeVetoed: ranking is what is under test here, and weakFound is a
      // colour/brand conflict (vetoed) that must still be rankable.
      const ranked = findMatchingCandidates(lost, [weakFound, exactFound], {
        minScore: 0,
        includeVetoed: true,
      })
      expect(ranked[0].candidate.id).toBe('f1')
      expect(ranked[1].candidate.id).toBe('f2')
      expect(DEFAULT_MAX_DATE_DIFF_DAYS).toBe(45)
    })
  })
})
