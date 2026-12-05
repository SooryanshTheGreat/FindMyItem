import { describe, it, expect, vi, beforeEach } from 'vitest'

const {
  mockFrom,
  mockStorageFrom,
  mockGetUser,
  mockUpload,
  mockGetPublicUrl,
  mockRemove,
  mockApiGet,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockStorageFrom: vi.fn(),
  mockGetUser: vi.fn(),
  mockUpload: vi.fn(),
  mockGetPublicUrl: vi.fn(),
  mockRemove: vi.fn(),
  mockApiGet: vi.fn(),
}))

vi.mock('../../lib/supabase.js', () => ({
  supabase: {
    from: mockFrom,
    storage: { from: mockStorageFrom },
    auth: { getUser: mockGetUser },
  },
}))

vi.mock('../../lib/api.js', () => ({
  api: {
    get: mockApiGet,
  },
}))

import {
  ITEM_IMAGES_BUCKET,
  MAX_IMAGE_SIZE_BYTES,
  PUBLIC_COLUMNS,
  normalizeItemStatus,
  validateImageFile,
  validateAndNormalizeItemInput,
  uploadItemImage,
  createItem,
  reportLostItem,
  getItemById,
  getItemPrivateDetails,
  getItems,
  getLostItems,
  getFoundItems,
  getMyItems,
  searchItems,
  updateItemStatus,
} from '../itemService.js'
import {
  ITEM_COLUMNS,
  ITEM_OWNER_COLUMN,
  ITEM_STATUSES,
  ITEM_TYPES,
} from '../../utils/dbContract.js'

/**
 * Create a chainable Supabase query mock that resolves to `result` when awaited.
 */
function createQueryMock(result) {
  const calls = []
  const builder = {
    select: vi.fn((...args) => { calls.push(['select', ...args]); return builder }),
    insert: vi.fn((...args) => { calls.push(['insert', ...args]); return builder }),
    update: vi.fn((...args) => { calls.push(['update', ...args]); return builder }),
    delete: vi.fn((...args) => { calls.push(['delete', ...args]); return builder }),
    eq: vi.fn((...args) => { calls.push(['eq', ...args]); return builder }),
    in: vi.fn((...args) => { calls.push(['in', ...args]); return builder }),
    ilike: vi.fn((...args) => { calls.push(['ilike', ...args]); return builder }),
    gte: vi.fn((...args) => { calls.push(['gte', ...args]); return builder }),
    lte: vi.fn((...args) => { calls.push(['lte', ...args]); return builder }),
    or: vi.fn((...args) => { calls.push(['or', ...args]); return builder }),
    order: vi.fn((...args) => { calls.push(['order', ...args]); return builder }),
    range: vi.fn((...args) => { calls.push(['range', ...args]); return builder }),
    single: vi.fn(() => Promise.resolve(result)),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
    _calls: calls,
  }
  return builder
}

describe('itemService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-123' } } })
    mockStorageFrom.mockReturnValue({
      upload: mockUpload,
      getPublicUrl: mockGetPublicUrl,
      remove: mockRemove,
    })
  })

  describe('validateAndNormalizeItemInput', () => {
    it('normalizes colour, incident_date, images[0], and user_id aliases', () => {
      const { payload, error } = validateAndNormalizeItemInput(
        {
          type: 'lost',
          title: '  Blue Wallet ',
          category: 'Wallets',
          colour: 'Navy',
          incident_date: '2026-11-28',
          images: ['https://example.com/wallet.jpg'],
          user_id: 'user-1',
        },
        { requireReporter: true }
      )

      expect(error).toBeNull()
      expect(payload).toMatchObject({
        [ITEM_COLUMNS.TYPE]: ITEM_TYPES.LOST,
        [ITEM_COLUMNS.TITLE]: 'Blue Wallet',
        [ITEM_COLUMNS.CATEGORY]: 'Wallets',
        [ITEM_COLUMNS.COLOR]: 'Navy',
        [ITEM_COLUMNS.DATE_REPORTED]: '2026-11-28T00:00:00.000Z',
        [ITEM_COLUMNS.IMAGE_URL]: 'https://example.com/wallet.jpg',
        [ITEM_OWNER_COLUMN]: 'user-1',
        [ITEM_COLUMNS.STATUS]: ITEM_STATUSES.REPORTED,
      })
    })

    it('rejects missing required fields or invalid date', () => {
      expect(validateAndNormalizeItemInput({ title: 'Key' }).error.message).toContain('type')
      expect(validateAndNormalizeItemInput({ type: ITEM_TYPES.LOST, title: 'A', category: 'Keys' }).error.message).toContain('at least 2')
      expect(validateAndNormalizeItemInput({ type: ITEM_TYPES.LOST, title: 'Key', category: 'Keys', date: 'bad-date' }).error.message).toContain('Invalid date')
    })
  })

  describe('validateImageFile', () => {
    it('accepts valid JPEG, PNG, and WebP up to 5 MB and rejects GIF, PDF, empty, and >5 MB files', () => {
      expect(validateImageFile(null).valid).toBe(false)
      expect(validateImageFile({ size: 0, type: 'image/png', name: 'a.png' }).valid).toBe(false)
      expect(validateImageFile({ size: MAX_IMAGE_SIZE_BYTES + 1, type: 'image/png', name: 'big.png' }).valid).toBe(false)
      expect(validateImageFile({ size: 1024, type: 'application/pdf', name: 'fake.png' }).valid).toBe(false)
      expect(validateImageFile({ size: 1024, type: 'image/gif', name: 'anim.gif' }).valid).toBe(false)
      expect(validateImageFile({ size: 2048, type: 'image/jpeg', name: 'ok.jpg' }).valid).toBe(true)
      expect(validateImageFile({ size: 2048, type: 'image/png', name: 'ok.png' }).valid).toBe(true)
      expect(validateImageFile({ size: 2048, type: 'image/webp', name: 'ok.webp' }).valid).toBe(true)
    })
  })

  describe('createItem / reportLostItem rollback on DB failure', () => {
    it('uses <userId>/<folder>/<timestamp>-<uuid>.<ext> path convention and requires auth', async () => {
      mockGetUser.mockResolvedValueOnce({ data: { user: null } })
      const unauth = await uploadItemImage({ size: 512, type: 'image/png', name: 'a.png' })
      expect(unauth.data).toBeNull()
      expect(unauth.error.message).toContain('authentication')

      mockUpload.mockResolvedValue({ data: { path: 'user-123/found/1-uuid.png' }, error: null })
      mockGetPublicUrl.mockReturnValue({ data: { publicUrl: 'https://cdn.example.com/user-123/found/1-uuid.png' } })

      const ok = await uploadItemImage(
        { size: 512, type: 'image/png', name: 'a.png' },
        { folder: 'found', userId: 'user-123' }
      )
      expect(ok.error).toBeNull()
      const uploadedPath = mockUpload.mock.calls[0][0]
      expect(uploadedPath).toMatch(/^user-123\/found\/\d+-[a-zA-Z0-9-]+\.png$/)
    })

    it('deletes uploaded storage image if database insert fails', async () => {
      mockUpload.mockResolvedValue({ data: { path: 'user-123/lost/img.png' }, error: null })
      mockGetPublicUrl.mockReturnValue({ data: { publicUrl: 'https://cdn.example.com/user-123/lost/img.png' } })
      mockRemove.mockResolvedValue({ error: null })

      const failedInsertQuery = createQueryMock({
        data: null,
        error: { message: 'new row violates row-level security policy', code: '42501' },
      })
      mockFrom.mockReturnValue(failedInsertQuery)

      const file = { size: 1024, type: 'image/png', name: 'item.png' }
      const result = await reportLostItem(
        { title: 'Lost Keys', category: 'Keys', location: 'Library' },
        { reporterId: 'user-123', imageFile: file }
      )

      expect(result.data).toBeNull()
      expect(result.error.code).toBe('42501')
      expect(mockStorageFrom).toHaveBeenCalledWith(ITEM_IMAGES_BUCKET)
      expect(mockUpload).toHaveBeenCalledTimes(1)
      expect(mockRemove).toHaveBeenCalledWith(['user-123/lost/img.png'])
    })

    it('creates item cleanly with public image URL on success', async () => {
      mockUpload.mockResolvedValue({ data: { path: 'user-123/lost/img.jpg' }, error: null })
      mockGetPublicUrl.mockReturnValue({ data: { publicUrl: 'https://cdn.example.com/img.jpg' } })

      const createdRow = { id: 'item-1', [ITEM_COLUMNS.TYPE]: ITEM_TYPES.LOST, title: 'Laptop', [ITEM_COLUMNS.IMAGE_URL]: 'https://cdn.example.com/img.jpg' }
      mockFrom.mockReturnValue(createQueryMock({ data: createdRow, error: null }))

      const result = await createItem(
        { type: 'lost', title: 'Laptop', category: 'Electronics' },
        { reporterId: 'user-123', imageFile: { size: 512, type: 'image/jpeg', name: 'laptop.jpg' } }
      )

      expect(result.error).toBeNull()
      expect(result.data).toEqual(createdRow)
      expect(mockRemove).not.toHaveBeenCalled()
    })
  })

  describe('private_details isolation on public vs owner queries', () => {
    it('excludes private_details from PUBLIC_COLUMNS and all public query select strings', async () => {
      expect(PUBLIC_COLUMNS).not.toContain(ITEM_COLUMNS.PRIVATE_DETAILS)

      const q1 = createQueryMock({ data: [], error: null, count: 0 })
      const q2 = createQueryMock({ data: [], error: null, count: 0 })
      const q3 = createQueryMock({ data: [], error: null, count: 0 })
      const q4 = createQueryMock({ data: [], error: null, count: 0 })
      const q5 = createQueryMock({ data: { id: 'item-1' }, error: null })
      mockFrom
        .mockReturnValueOnce(q1)
        .mockReturnValueOnce(q2)
        .mockReturnValueOnce(q3)
        .mockReturnValueOnce(q4)
        .mockReturnValueOnce(q5)

      await getItems()
      await getLostItems()
      await getFoundItems()
      await searchItems('wallet')
      await getItemById('item-1')

      for (const q of [q1, q2, q3, q4, q5]) {
        const selectStr = q.select.mock.calls[0][0]
        expect(selectStr).not.toContain(ITEM_COLUMNS.PRIVATE_DETAILS)
        expect(selectStr).not.toContain('*')
      }
    })

    it('never queries hidden_details directly from supabase and routes getItemPrivateDetails via API', async () => {
      const myQuery = createQueryMock({ data: [], error: null, count: 0 })
      mockFrom.mockReturnValueOnce(myQuery)
      mockApiGet.mockResolvedValueOnce({
        success: true,
        data: { id: 'item-1', [ITEM_OWNER_COLUMN]: 'user-123', [ITEM_COLUMNS.PRIVATE_DETAILS]: 'Sticker inside' },
      })

      await getMyItems('user-123')
      const privRes = await getItemPrivateDetails('item-1')

      expect(myQuery.select.mock.calls[0][0]).not.toContain(ITEM_COLUMNS.PRIVATE_DETAILS)
      expect(mockApiGet).toHaveBeenCalledWith('/items/item-1/private-details')
      expect(privRes.data?.[ITEM_COLUMNS.PRIVATE_DETAILS]).toBe('Sticker inside')
    })
  })

  describe('getItems search, date range, and pagination', () => {
    it('sanitizes search term, sets inclusive endOfDay for dateTo, and computes range from page/pageSize', async () => {
      const query = createQueryMock({ data: [], error: null, count: 0 })
      mockFrom.mockReturnValue(query)

      const res = await getItems({
        search: 'airpods, (pro)_100%',
        dateFrom: '2026-11-01',
        dateTo: '2026-11-28',
        page: 2,
        pageSize: 10,
      })

      expect(res.error).toBeNull()
      expect(query.or).toHaveBeenCalledWith(
        [
          ITEM_COLUMNS.TITLE,
          ITEM_COLUMNS.DESCRIPTION,
          ITEM_COLUMNS.BRAND,
          ITEM_COLUMNS.LOCATION,
          ITEM_COLUMNS.CATEGORY,
        ]
          .map((column) => `${column}.ilike.%airpods pro 100%`)
          .join(',')
      )
      expect(query.gte).toHaveBeenCalledWith(ITEM_COLUMNS.DATE_REPORTED, '2026-11-01T00:00:00.000Z')
      expect(query.lte).toHaveBeenCalledWith(ITEM_COLUMNS.DATE_REPORTED, '2026-11-28T23:59:59.999Z')
      expect(query.range).toHaveBeenCalledWith(10, 19)
    })

    it('rejects inverted date range and invalid status filter', async () => {
      mockFrom.mockReturnValue(createQueryMock({ data: [], error: null }))

      const badRange = await getItems({ dateFrom: '2026-11-28', dateTo: '2026-11-20' })
      expect(badRange.data).toBeNull()
      expect(badRange.error.message).toContain('dateFrom cannot be later than dateTo')

      const badStatus = await getItems({ status: 'NON_EXISTENT' })
      expect(badStatus.data).toBeNull()
      expect(badStatus.error.message).toContain('Invalid item status filter')

      const activeQuery = createQueryMock({ data: [], error: null, count: 0 })
      mockFrom.mockReturnValueOnce(activeQuery)
      await getItems({ activeOnly: true })
      expect(activeQuery.in).toHaveBeenCalledWith(ITEM_COLUMNS.STATUS, [
        ITEM_STATUSES.REPORTED,
        ITEM_STATUSES.IN_STOCK,
        ITEM_STATUSES.IN_CUSTODY,
        ITEM_STATUSES.CLAIMED,
      ])
    })
  })

  describe('updateItemStatus and schema status enforcement', () => {
    it('rejects MATCHED status in normalizeItemStatus, getItems, and updateItemStatus', async () => {
      expect(normalizeItemStatus('matched')).toBeNull()
      expect(normalizeItemStatus('MATCHED')).toBeNull()

      const badFilter = await getItems({ status: 'matched' })
      expect(badFilter.data).toBeNull()
      expect(badFilter.error.message).toContain('Invalid item status')

      const badUpdate = await updateItemStatus('item-1', 'MATCHED')
      expect(badUpdate.data).toBeNull()
      expect(badUpdate.error.message).toContain('Invalid item status')
    })

    it('normalizes alias statuses and enforces strictTransition when requested', async () => {
      const selectExisting = createQueryMock({ data: { id: 'item-1', [ITEM_COLUMNS.STATUS]: ITEM_STATUSES.RETURNED }, error: null })
      const updateQuery = createQueryMock({ data: { id: 'item-1', [ITEM_COLUMNS.STATUS]: ITEM_STATUSES.IN_CUSTODY }, error: null })

      mockFrom
        .mockReturnValueOnce(selectExisting)
        .mockReturnValueOnce(selectExisting)
        .mockReturnValueOnce(updateQuery)

      const blocked = await updateItemStatus('item-1', 'open', { strictTransition: true })
      expect(blocked.data).toBeNull()
      expect(blocked.error.message).toContain('Invalid status transition')

      const allowed = await updateItemStatus('item-1', 'In  Custody', {
        strictTransition: true,
        remarks: 'Re-logged at desk',
      })
      expect(allowed.error).toBeNull()
      expect(allowed.data[ITEM_COLUMNS.STATUS]).toBe(ITEM_STATUSES.IN_CUSTODY)
      // Audit rows are written only by the staff-only update_item_status() RPC;
      // clients have no INSERT privilege on audit_logs, so no client insert is
      // attempted here.
    })
  })
})
