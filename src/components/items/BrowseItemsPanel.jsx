import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search, AlertCircle, RotateCcw, PackageOpen } from 'lucide-react'
import { toast } from 'sonner'
import { getItems } from '../../services/itemService.js'
import { ITEM_COLUMNS, ITEM_TYPES } from '../../utils/dbContract.js'
import { formatDate } from '../../utils'
import { Button } from '../common/Button'
import { Card } from '../common/Card'
import { StatusBadge } from '../common/StatusBadge'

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
  const [searchText, setSearchText] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [filters, setFilters] = useState(INITIAL_FILTERS)
  const [page, setPage] = useState(1)

  const [items, setItems] = useState([])
  const [totalCount, setTotalCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')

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

    setItems(data || [])
    setTotalCount(Number.isFinite(count) ? count : (data || []).length)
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
    <div className="space-y-4">
      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <div className="relative md:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search title, description, brand, location..."
              className="block w-full rounded-md border-2 border-slate-300 bg-white py-2 pl-9 pr-3 text-sm shadow-sm placeholder-slate-400 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          <select
            value={filters.type}
            onChange={updateFilter('type')}
            aria-label="Filter by item type"
            className="rounded-md border-2 border-slate-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:outline-none"
          >
            <option value="">All Types</option>
            <option value={ITEM_TYPES.LOST}>Lost</option>
            <option value={ITEM_TYPES.FOUND}>Found</option>
          </select>

          <select
            value={filters.category}
            onChange={updateFilter('category')}
            aria-label="Filter by category"
            className="rounded-md border-2 border-slate-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:outline-none"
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
            className="rounded-md border-2 border-slate-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:outline-none"
          >
            <option value="">All Statuses</option>
            <option value="REPORTED">Reported</option>
            <option value="IN_CUSTODY">In Custody</option>
            <option value="CLAIMED">Claimed</option>
            <option value="RETURNED">Returned</option>
          </select>

          <input
            type="text"
            value={filters.colour}
            onChange={updateFilter('colour')}
            placeholder="Colour"
            aria-label="Filter by colour"
            className="rounded-md border-2 border-slate-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:outline-none"
          />

          <input
            type="text"
            value={filters.brand}
            onChange={updateFilter('brand')}
            placeholder="Brand"
            aria-label="Filter by brand"
            className="rounded-md border-2 border-slate-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:outline-none"
          />

          <input
            type="text"
            value={filters.location}
            onChange={updateFilter('location')}
            placeholder="Location"
            aria-label="Filter by location"
            className="rounded-md border-2 border-slate-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:outline-none"
          />

          <div className="flex items-center gap-2 md:col-span-2">
            <input
              type="date"
              value={filters.dateFrom}
              onChange={updateFilter('dateFrom')}
              aria-label="Reported from date"
              className="w-full rounded-md border-2 border-slate-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:outline-none"
            />
            <span className="text-xs text-slate-500">to</span>
            <input
              type="date"
              value={filters.dateTo}
              onChange={updateFilter('dateTo')}
              aria-label="Reported to date"
              className="w-full rounded-md border-2 border-slate-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:outline-none"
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
        <Card className="border-red-200 bg-red-50 p-6 text-center">
          <AlertCircle className="mx-auto mb-2 h-6 w-6 text-red-600" />
          <p className="text-sm font-medium text-red-800">{errorMessage}</p>
          <Button variant="outline" size="sm" onClick={fetchItems} className="mt-3">
            Try Again
          </Button>
        </Card>
      ) : loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <Card key={idx} className="h-44 animate-pulse bg-slate-100 p-4" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <Card className="p-8 text-center">
          <PackageOpen className="mx-auto mb-2 h-8 w-8 text-slate-400" />
          <h3 className="text-base font-medium text-slate-900">No items match your search</h3>
          <p className="mt-1 text-sm text-slate-500">
            Try clearing filters or broadening your search terms.
          </p>
          <Button variant="secondary" size="sm" onClick={resetFilters} className="mt-4">
            Clear All Filters
          </Button>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {items.map((item) => (
              <Card key={item.id} className="flex flex-col justify-between gap-3 p-4">
                <div className="space-y-2">
                  {item.image_url && (
                    <img
                      src={item.image_url}
                      alt={item.title}
                      className="h-36 w-full rounded-md object-cover bg-slate-100"
                    />
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-primary-600">
                      {item.type} · {item.category}
                    </span>
                    <StatusBadge status={(item.status || 'reported').toLowerCase()} />
                  </div>
                  <h4 className="font-semibold text-slate-900 line-clamp-1">{item.title}</h4>
                  <p className="text-xs text-slate-600 line-clamp-2">
                    {item.description || 'No additional description provided.'}
                  </p>
                  <p className="text-xs text-slate-500">
                    {[item.brand, item.color, item.location].filter(Boolean).join(' · ') || 'Details N/A'}
                  </p>
                </div>

                <div className="flex items-center justify-between border-t border-slate-100 pt-2">
                  <span className="text-xs text-slate-400">
                    {formatDate(item[ITEM_COLUMNS.DATE_REPORTED] || item[ITEM_COLUMNS.CREATED_AT])}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleViewItem(item)}
                  >
                    View Details
                  </Button>
                </div>
              </Card>
            ))}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-sm text-slate-600">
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
  )
}

export default BrowseItemsPanel
