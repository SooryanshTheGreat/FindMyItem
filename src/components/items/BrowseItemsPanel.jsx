import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Search, AlertCircle, RotateCcw, MapPin, SlidersHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../contexts/AuthContext'
import { api } from '../../lib/api'
import { getItems } from '../../services/itemService.js'
import { ITEM_COLUMNS, ITEM_TYPES } from '../../utils/dbContract.js'
import { Button } from '../common/Button'
import { Card } from '../common/Card'
import { CategoryIcon } from '../common/CategoryIcon'
import { EmptyState } from '../common/EmptyState'
import { SceneBackground } from '../common/SceneBackground'
import { StatusBadge } from '../common/StatusBadge'
import { ReporterLine } from './ReporterLine'

function formatRelativeTime(dateInput) {
  if (!dateInput) return 'Recently'
  const ts = new Date(dateInput).getTime()
  if (Number.isNaN(ts)) return 'Recently'
  const diffMins = Math.max(0, Math.floor((Date.now() - ts) / 60000))
  if (diffMins < 1) return 'Just now'
  if (diffMins < 60) return `${diffMins}m ago`
  const diffHrs = Math.floor(diffMins / 60)
  if (diffHrs < 24) return `${diffHrs}h ago`
  const diffDays = Math.floor(diffHrs / 24)
  if (diffDays < 30) return `${diffDays}d ago`
  return new Date(ts).toLocaleDateString()
}

const INITIAL_FILTERS = {
  type: '',
  category: '',
  status: '',
  colour: '',
  brand: '',
  location: '',
  dateFrom: '',
  dateTo: '',
}

const CATEGORIES = [
  'Electronics',
  'Bags',
  'ID Cards',
  'Keys',
  'Bottles',
  'Books',
  'Wallets',
  'Clothing',
  'Accessories',
  'Other',
]

/**
 * Search and multi-facet browse panel for Lost & Found items.
 * Includes debounced search, stale-request guarding, empty/error states,
 * and pagination controls.
 */
export function BrowseItemsPanel({ pageSize = 12, onSelectItem }) {
  const navigate = useNavigate()
  const { role } = useAuth()
  const isStaff = ['admin', 'custodian'].includes(String(role || '').toLowerCase())
  const [searchParams] = useSearchParams()
  const initialSearch = searchParams.get('search') || ''
  const [searchText, setSearchText] = useState(initialSearch)
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch)
  const [filters, setFilters] = useState(INITIAL_FILTERS)
  const [page, setPage] = useState(1)

  const [items, setItems] = useState([])
  const [totalCount, setTotalCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [showFiltersMobile, setShowFiltersMobile] = useState(false)

  const latestRequestIdRef = useRef(0)

  // Local debounce avoids reliance on external React-global assumptions
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchText)
      setPage(1)
    }, 350)
    return () => clearTimeout(timer)
  }, [searchText])

  const fetchItems = useCallback(async () => {
    const requestId = ++latestRequestIdRef.current
    setLoading(true)
    setErrorMessage('')

    const { data, error, count } = await getItems({
      ...filters,
      activeOnly: true,
      hideStaleLost: true,
      search: debouncedSearch,
      page,
      pageSize,
      sortBy: ITEM_COLUMNS.DATE_REPORTED,
      sortOrder: 'desc',
    })

    // Stale-request guard: ignore superseded responses
    if (requestId !== latestRequestIdRef.current) return

    setLoading(false)
    if (error) {
      const msg = error.message || 'Failed to load items.'
      setErrorMessage(msg)
      toast.error(msg)
      return
    }

    let mergedItems = data || []
    try {
      const apiRes = await api.get('/items').catch(() => null)
      if (apiRes?.success && Array.isArray(apiRes.data)) {
        const byId = new Map(apiRes.data.map((r) => [r.id, r]))
        mergedItems = mergedItems.map((it) => {
          const extra = byId.get(it.id)
          return extra
            ? {
                ...it,
                reported_by_name: extra.reported_by_name,
                reported_by_student_id_masked: extra.reported_by_student_id_masked,
                reported_by_student_id: extra.reported_by_student_id,
                logged_by_staff_name: extra.logged_by_staff_name,
              }
            : it
        })
      }
    } catch {
      // Non-blocking enrichment
    }

    setItems(mergedItems)
    setTotalCount(Number.isFinite(count) ? count : mergedItems.length)
  }, [debouncedSearch, filters, page, pageSize])

  useEffect(() => {
    fetchItems()
  }, [fetchItems])

  const updateFilter = (key) => (e) => {
    const value = e.target.value
    setFilters((prev) => ({ ...prev, [key]: value }))
    setPage(1)
  }

  const resetFilters = () => {
    setSearchText('')
    setDebouncedSearch('')
    setFilters(INITIAL_FILTERS)
    setPage(1)
  }

  const handleViewItem = (item) => {
    if (onSelectItem) {
      onSelectItem(item)
      return
    }
    navigate(`/item/${item.id}`)
  }

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))

  return (
    <div className="relative min-h-[calc(100vh-4rem)]">
      <SceneBackground scene="quad" intensity="faint" />
      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6 animate-fade-up">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-3xl font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
            Browse campus items
          </h1>
          <p className="text-sm text-[#516266] dark:text-[#9BA4AC]">
            Active lost and found reports across campus. Returned and closed items appear under Returned items.
          </p>
        </div>
        {!loading && (
          <span className="rounded-full border border-[#E7E1D8] dark:border-[#2A3038] bg-white dark:bg-[#1A1E23] px-3 py-1 text-xs font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
            {totalCount} {totalCount === 1 ? 'item' : 'items'}
          </span>
        )}
      </div>

      {/* Lost / Found tabs */}
      <div className="flex items-center gap-2 border-b border-[#E7E1D8] dark:border-[#2A3038] pb-3" role="tablist" aria-label="Filter by report type">
        {[
          { value: '', label: 'All items' },
          { value: ITEM_TYPES.FOUND, label: 'Found' },
          { value: ITEM_TYPES.LOST, label: 'Lost' },
        ].map((tab) => {
          const active = filters.type === tab.value
          return (
            <button
              key={tab.label}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setFilters((prev) => ({ ...prev, type: tab.value }))
                setPage(1)
              }}
              className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
                active
                  ? 'bg-primary-600 text-white shadow-sm'
                  : 'border border-[#E7E1D8] dark:border-[#2A3038] bg-white dark:bg-[#1A1E23] text-[#516266] dark:text-[#9BA4AC] hover:text-[#132A2E] dark:hover:text-[#F3EFEA]'
              }`}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      {/* Quick category chips */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {['', 'Electronics', 'ID Cards', 'Keys', 'Bags', 'Wallets', 'Other'].map((cat) => {
          const active = filters.category === cat
          return (
            <button
              key={cat || 'all'}
              type="button"
              onClick={() => {
                setFilters((prev) => ({ ...prev, category: cat }))
                setPage(1)
              }}
              className={`shrink-0 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-primary-600 text-white'
                  : 'border border-[#e2dacb] dark:border-[#273c47] bg-[var(--surface)] text-[#4b5d61] dark:text-[#a6b7bf] hover:text-[#132a2e] dark:hover:text-[#f3efea]'
              }`}
            >
              {cat && <CategoryIcon category={cat} size={18} />}
              <span>{cat || 'All categories'}</span>
            </button>
          )
        })}
      </div>

      <Card className="p-4 space-y-3">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#516266] dark:text-[#9BA4AC]" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search title, description, brand, location..."
              className="block w-full rounded-xl border border-[#D6CFC4] dark:border-[#363D47] bg-[#FAF8F5] dark:bg-[#121518] py-2 pl-9 pr-3 text-sm text-[#132A2E] dark:text-[#F3EFEA] placeholder-[#516266]/70 dark:placeholder-[#9BA4AC]/70 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowFiltersMobile((v) => !v)}
            className="md:hidden inline-flex items-center gap-1.5 rounded-xl border border-[#D6CFC4] dark:border-[#363D47] bg-white dark:bg-[#1A1E23] px-3 py-2 text-xs font-semibold text-[#132A2E] dark:text-[#F3EFEA]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Filters
          </button>
        </div>

        <div className={`${showFiltersMobile ? 'grid' : 'hidden'} md:grid grid-cols-1 gap-3 md:grid-cols-4`}>

          <select
            value={filters.type}
            onChange={updateFilter('type')}
            aria-label="Filter by item type"
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
          >
            <option value="">All Types</option>
            <option value={ITEM_TYPES.LOST}>Lost</option>
            <option value={ITEM_TYPES.FOUND}>Found</option>
          </select>

          <select
            value={filters.category}
            onChange={updateFilter('category')}
            aria-label="Filter by category"
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
          >
            <option value="">All Categories</option>
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            value={filters.status}
            onChange={updateFilter('status')}
            aria-label="Filter by status"
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
          >
            <option value="">All Statuses</option>
            <option value="REPORTED">Reported</option>
            <option value="IN_STOCK">In Stock</option>
            <option value="IN_CUSTODY">In Custody</option>
            <option value="CLAIMED">Claimed</option>
          </select>

          <input
            type="text"
            value={filters.colour}
            onChange={updateFilter('colour')}
            placeholder="Colour"
            aria-label="Filter by colour"
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
          />

          <input
            type="text"
            value={filters.brand}
            onChange={updateFilter('brand')}
            placeholder="Brand"
            aria-label="Filter by brand"
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
          />

          <input
            type="text"
            value={filters.location}
            onChange={updateFilter('location')}
            placeholder="Location"
            aria-label="Filter by location"
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
          />

          <div className="flex items-center gap-2 md:col-span-2">
            <input
              type="date"
              value={filters.dateFrom}
              onChange={updateFilter('dateFrom')}
              aria-label="Reported from date"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            <span className="text-xs text-slate-500 dark:text-slate-400">to</span>
            <input
              type="date"
              value={filters.dateTo}
              onChange={updateFilter('dateTo')}
              aria-label="Reported to date"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          <div className="flex items-center justify-end md:col-span-2">
            <Button variant="ghost" size="sm" onClick={resetFilters} className="gap-1.5">
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Filters
            </Button>
          </div>
        </div>
      </Card>

      {errorMessage ? (
        <Card className="border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-6 text-center">
          <AlertCircle className="mx-auto mb-2 h-6 w-6 text-red-600 dark:text-red-400" />
          <p className="text-sm font-medium text-red-800 dark:text-red-300">{errorMessage}</p>
          <Button variant="outline" size="sm" onClick={fetchItems} className="mt-3">
            Try Again
          </Button>
        </Card>
      ) : loading ? (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="skeleton-shimmer h-72 rounded-2xl bg-[#e7e1d8]/75 dark:bg-[#1e313b]/80" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="No items match your search"
          description="Try clearing filters or broadening your search terms."
          category={filters.category}
          actionLabel="Clear All Filters"
          onAction={resetFilters}
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((item, idx) => {
              const photo = item.photo_url || item.image_url
              const createdAt = item[ITEM_COLUMNS.CREATED_AT] || item[ITEM_COLUMNS.DATE_REPORTED]
              const isFound = String(item.type || '').toLowerCase() === ITEM_TYPES.FOUND
              const normalizedStatus = String(item.status || '').toLowerCase()
              const isAwaitingDropoff = isFound && normalizedStatus === 'reported'
              const isClaimable = isFound && ['in_stock', 'in_custody'].includes(normalizedStatus)
              return (
                <article
                  key={item.id}
                  style={{ '--stagger-i': idx % 9 }}
                  className="stagger-item group hover-lift flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface-raised)] shadow-sm"
                >
                  <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#F2EDE4] dark:bg-[#22272E]">
                    {photo ? (
                      <img
                        src={photo}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        className={`h-full w-full object-cover transition-transform duration-300 ${
                          String(item.type || '').toLowerCase() === ITEM_TYPES.FOUND
                            ? 'blur-md scale-110 pointer-events-none select-none'
                            : 'group-hover:scale-105'
                        }`}
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-[#f2ede4] dark:bg-[#142229]">
                        <CategoryIcon category={item.category} size={64} />
                      </div>
                    )}
                    <div className="absolute top-3 left-3 inline-flex items-center gap-1 rounded-full bg-[#132A2E]/80 text-[#FAF8F5] px-2.5 py-1 text-[11px] font-medium capitalize">
                      {item.type}
                    </div>
                    <div className="absolute top-3 right-3">
                      <StatusBadge status={isAwaitingDropoff ? 'awaiting_dropoff' : normalizedStatus || 'reported'} />
                    </div>
                    {photo && String(item.type || '').toLowerCase() === ITEM_TYPES.FOUND && (
                      <div className="absolute bottom-2 inset-x-2 rounded-lg bg-[#132A2E]/80 px-2.5 py-1 text-center text-[11px] font-medium text-[#FAF8F5]">
                        Photo hidden to protect the owner
                      </div>
                    )}
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-5 space-y-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs text-[#516266] dark:text-[#9BA4AC]">
                        <span className="inline-flex items-center gap-1 truncate">
                          <MapPin className="h-3.5 w-3.5 shrink-0 text-accent-500" />
                          {item.location || 'Campus'}
                        </span>
                        <span className="shrink-0">{formatRelativeTime(createdAt)}</span>
                      </div>
                      <h4 className="text-lg font-semibold text-[#132A2E] dark:text-[#F3EFEA] line-clamp-1">
                        {item.title}
                      </h4>
                      <ReporterLine item={item} isStaff={isStaff} className="line-clamp-1" />
                      {Number(item[ITEM_COLUMNS.REWARD_AMOUNT]) > 0 && (
                        <p className="inline-block rounded-full bg-accent-50 dark:bg-accent-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-accent-700 dark:text-accent-400">
                          Reward offered: Rs {item[ITEM_COLUMNS.REWARD_AMOUNT]}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1 min-h-[44px]"
                        onClick={() => handleViewItem(item)}
                      >
                        Inspect item
                      </Button>
                      {isClaimable && (
                        <Button
                          variant="primary"
                          size="sm"
                          className="min-h-[44px] md:opacity-0 md:group-hover:opacity-100 md:focus:opacity-100 transition-opacity"
                          onClick={() => navigate(`/claim/${item.id}`)}
                        >
                          Claim this item
                        </Button>
                      )}
                    </div>
                  </div>
                </article>
              )
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-sm text-slate-600 dark:text-slate-300">
              <span>
                Page {page} of {totalPages} ({totalCount} items)
              </span>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </>
      )}
      </div>
    </div>
  )
}

export default BrowseItemsPanel
