import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  DEMO_USER,
  DEMO_USER_ID,
  getItems,
  getItemById,
  getMyItems,
  reportFoundItem,
  findMatchesForItem,
  generateMatchesForItem,
  resetDemoStore,
  uploadItemImage,
} from '../demoStore.js'
import { DEMO_ITEMS } from '../demoData.js'

beforeEach(() => {
  resetDemoStore()
})

describe('demo store — seed data', () => {
  it('seeds 12 items split 6 LOST / 6 FOUND', async () => {
    const { data, count } = await getItems({})
    expect(DEMO_ITEMS).toHaveLength(12)
    expect(count).toBe(12)
    expect(data.filter((item) => item.type === 'LOST')).toHaveLength(6)
    expect(data.filter((item) => item.type === 'FOUND')).toHaveLength(6)
  })

  it('never exposes private_details on public reads', async () => {
    const { data } = await getItemById('demo-found-001')
    expect(data.private_details).toBeUndefined()
    expect(data.profiles.full_name).toBeTruthy()
  })

  it('returns a PGRST116-style error for a missing item', async () => {
    const { data, error } = await getItemById('does-not-exist')
    expect(data).toBeNull()
    expect(error.code).toBe('PGRST116')
  })

  it('filters and searches like the SQL service', async () => {
    const byType = await getItems({ type: 'lost' })
    expect(byType.count).toBe(6)

    const bySearch = await getItems({ search: 'hydro flask' })
    expect(bySearch.count).toBe(2)

    const byColour = await getItems({ colour: 'navy' })
    expect(byColour.data.map((item) => item.id)).toEqual(['demo-lost-002'])
  })

  it('getMyItems returns only the signed-in demo user rows', async () => {
    const { data } = await getMyItems()
    expect(data.length).toBeGreaterThan(0)
    expect(data.every((item) => item.reporter_id === DEMO_USER_ID)).toBe(true)
  })
})

describe('demo store — real matching algorithm', () => {
  it('ranks the seeded lost item against its clear found pair', async () => {
    const { data, meta } = await findMatchesForItem('demo-lost-001', { threshold: 40 })

    expect(data[0].candidate.id).toBe('demo-found-001')
    expect(data[0].isMatch).toBe(true)
    expect(data[0].vetoReason).toBeNull()
    expect(meta.persisted).toBe(false)
  })

  it('vetoes a near-miss with a different colour', async () => {
    const suggestions = await findMatchesForItem('demo-lost-004', { threshold: 40 })
    expect(suggestions.data.map((m) => m.candidate.id)).not.toContain('demo-found-004')

    const diagnostics = await findMatchesForItem('demo-lost-004', {
      threshold: 0,
      includeAllCandidates: true,
    })
    const nearMiss = diagnostics.data.find((m) => m.candidate.id === 'demo-found-004')
    expect(nearMiss.isMatch).toBe(false)
    expect(nearMiss.vetoReason).toContain('colour mismatch')
  })

  it('vetoes a near-miss with a different brand', async () => {
    const { data } = await findMatchesForItem('demo-lost-005', {
      threshold: 0,
      includeAllCandidates: true,
    })
    const nearMiss = data.find((m) => m.candidate.id === 'demo-found-005')
    expect(nearMiss.isMatch).toBe(false)
    expect(nearMiss.vetoReason).toContain('brand mismatch')
  })

  it('finds the seeded lost item after reporting a matching found item', async () => {
    const { data: created, error } = await reportFoundItem(
      {
        title: 'Sony WH-1000XM5 Headphones in black case',
        category: 'Electronics',
        description: 'Black noise cancelling headphones found on a desk.',
        color: 'black',
        brand: 'Sony',
        location: 'Main Library 2nd Floor',
        date_reported: '2026-11-20T10:00:00.000Z',
      },
      { reporterId: DEMO_USER_ID },
    )

    expect(error).toBeNull()
    expect(created.type).toBe('FOUND')
    expect(created.reporter_id).toBe(DEMO_USER_ID)

    const { data: matches } = await generateMatchesForItem(created, { threshold: 40 })
    const ids = matches.map((match) => match.candidate.id)
    expect(ids).toContain('demo-lost-001')
    expect(matches[0].isMatch).toBe(true)
  })

  it('keeps new reports visible in browse', async () => {
    await reportFoundItem({
      title: 'Green Umbrella',
      category: 'Accessories',
      color: 'green',
      location: 'Main Lib entrance',
    })

    const { data, count } = await getItems({ search: 'umbrella' })
    expect(count).toBe(1)
    expect(data[0].status).toBe('REPORTED')
  })
})

describe('demo store — images use object URLs', () => {
  const originalCreateObjectUrl = URL.createObjectURL

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectUrl
  })

  it('returns a local object URL instead of touching Storage', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:demo-preview')

    const file = { name: 'photo.jpg', type: 'image/jpeg', size: 1024 }
    const { data, error } = await uploadItemImage(file, { userId: DEMO_USER_ID })

    expect(error).toBeNull()
    expect(data.url).toBe('blob:demo-preview')
    expect(data.bucket).toBe('demo')
  })

  it('stores the object URL on the created item', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:demo-preview-2')

    const { data } = await reportFoundItem(
      { title: 'Black Beanie', category: 'Clothing' },
      { imageFile: { name: 'beanie.jpg', type: 'image/jpeg', size: 2048 } },
    )

    expect(data.image_url).toBe('blob:demo-preview-2')
  })
})

describe('demo auth user', () => {
  it('is a MEMBER with an id used by seeded reports', () => {
    expect(DEMO_USER.role).toBe('MEMBER')
    expect(DEMO_ITEMS.some((item) => item.reporter_id === DEMO_USER.id)).toBe(true)
  })
})
