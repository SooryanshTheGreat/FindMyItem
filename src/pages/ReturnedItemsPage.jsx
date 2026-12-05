import { useCallback, useEffect, useState } from 'react'
import { CalendarCheck2, CheckCircle2, RefreshCw } from 'lucide-react'
import { getItems } from '../services/itemService.js'
import { ITEM_COLUMNS, ITEM_STATUSES } from '../utils/dbContract.js'
import { formatDate } from '../utils'
import { Card } from '../components/common/Card'
import { CategoryIcon } from '../components/common/CategoryIcon'
import { EmptyState } from '../components/common/EmptyState'
import { Button } from '../components/common/Button'

/**
 * Public-safe list of returned items (excludes all personal reporter/claimant
 * fields and all hidden verification details).
 */
export default function ReturnedItemsPage() {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadReturned = useCallback(async () => {
    setLoading(true)
    setError('')
    const { data, error: fetchErr } = await getItems({
      status: ITEM_STATUSES.RETURNED,
      sortBy: ITEM_COLUMNS.UPDATED_AT,
      sortOrder: 'desc',
      pageSize: 60,
    })
    setLoading(false)
    if (fetchErr) {
      setError(fetchErr.message || 'Failed to load returned items.')
      setItems([])
      return
    }
    setItems(data || [])
  }, [])

  useEffect(() => {
    loadReturned()
  }, [loadReturned])

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6 animate-fade-up">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-3xl font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
            Returned items
          </h1>
          <p className="text-sm text-[#516266] dark:text-[#9BA4AC]">
            Items successfully verified and handed back to their owners. Personal details remain private.
          </p>
        </div>
        {!loading && !error && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {items.length} {items.length === 1 ? 'item returned' : 'items returned'}
          </span>
        )}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <Card key={idx} className="h-64 animate-pulse bg-slate-100 dark:bg-slate-800/60" />
          ))}
        </div>
      ) : error ? (
        <Card className="p-6 border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 flex items-center justify-between gap-4">
          <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
          <Button variant="outline" size="sm" onClick={loadReturned} className="gap-1.5 shrink-0">
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
        </Card>
      ) : items.length === 0 ? (
        <EmptyState
          title="No returned items recorded yet"
          description="Verified handovers will appear here once items are returned to their owners."
          actionLabel="Browse active items"
          actionTo="/browse"
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => {
            const photo = item[ITEM_COLUMNS.IMAGE_URL] || item.image_url
            const returnedDate =
              item[ITEM_COLUMNS.UPDATED_AT] ||
              item[ITEM_COLUMNS.CREATED_AT] ||
              item[ITEM_COLUMNS.DATE_REPORTED]
            return (
              <article
                key={item.id}
                className="flex flex-col overflow-hidden rounded-2xl border border-[#E7E1D8] dark:border-[#2A3038] bg-white dark:bg-[#1A1E23] shadow-sm"
              >
                <div className="relative h-48 w-full overflow-hidden bg-[#F2EDE4] dark:bg-[#22272E]">
                  {photo ? (
                    <img
                      src={photo}
                      alt={item.title}
                      loading="lazy"
                      decoding="async"
                      className={`h-full w-full object-cover ${
                        String(item.type || '').toLowerCase() === 'found'
                          ? 'blur-md scale-110 pointer-events-none select-none'
                          : ''
                      }`}
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-[#f2ede4] dark:bg-[#142229]">
                      <CategoryIcon category={item.category} size={56} />
                    </div>
                  )}
                  <span className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300 px-2.5 py-0.5 text-xs font-medium">
                    Returned
                  </span>
                  {photo && String(item.type || '').toLowerCase() === 'found' && (
                    <div className="absolute bottom-2 inset-x-2 rounded-lg bg-[#132A2E]/80 px-2.5 py-1 text-center text-[11px] font-medium text-[#FAF8F5]">
                      Photo hidden to protect the owner
                    </div>
                  )}
                </div>

                <div className="p-5 space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-primary-600 dark:text-primary-400">
                    {item.category || 'Item'}
                  </p>
                  <h2 className="text-lg font-semibold text-[#132A2E] dark:text-[#F3EFEA] line-clamp-1">
                    {item.title}
                  </h2>
                  <p className="inline-flex items-center gap-1.5 text-xs text-[#516266] dark:text-[#9BA4AC]">
                    <CalendarCheck2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    Returned {returnedDate ? formatDate(returnedDate) : 'Recently'}
                  </p>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
