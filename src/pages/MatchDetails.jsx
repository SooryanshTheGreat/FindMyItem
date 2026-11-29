import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Card } from '../components/common/Card'
import { StatusBadge } from '../components/common/StatusBadge'
import { api } from '../lib/api'

const CONFIDENCE_STYLES = {
  High: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
  Medium: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  Low: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
}

export default function MatchDetails() {
  const { lostItemId } = useParams()
  const [searchParams] = useSearchParams()
  const foundItemId = searchParams.get('foundItemId')
  const [matches, setMatches] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    api.get(`/matches?lostItemId=${encodeURIComponent(lostItemId)}`).then((res) => {
      if (!active) return
      if (res.success) {
        setMatches(res.data || [])
      } else {
        setError(res.error || 'Failed to load match breakdown.')
      }
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [lostItemId])

  const displayed = foundItemId ? matches.filter((m) => m.item.id === foundItemId) : matches

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-6">
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Match Score Breakdown</h1>
        <Link to={`/matches?lostItemId=${lostItemId}`} className="text-primary-600 dark:text-primary-400 hover:underline text-sm font-medium">
          ← Back to Matches
        </Link>
      </div>

      {loading ? (
        <Card>
          <p className="text-sm text-slate-500 dark:text-slate-400">Loading match details...</p>
        </Card>
      ) : error ? (
        <Card>
          <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
        </Card>
      ) : displayed.length === 0 ? (
        <Card>
          <p className="text-sm text-slate-500 dark:text-slate-400">No matching found item details for this selection.</p>
        </Card>
      ) : (
        displayed.map(({ item, score, confidence, breakdown }) => (
          <Card key={item.id} title={item.title}>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <span
                  className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold ${
                    CONFIDENCE_STYLES[confidence] || CONFIDENCE_STYLES.Low
                  }`}
                >
                  {confidence} Confidence · {score}/100
                </span>
                <StatusBadge status={String(item.status || '').toLowerCase()} />
                <span className="text-xs text-slate-500 dark:text-slate-400">Tag: {item.tag_number || '-'}</span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
                <div className="p-3 bg-slate-50 dark:bg-slate-900/60 rounded-md border border-slate-200 dark:border-slate-800">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Category</p>
                  <p className="text-lg font-bold text-slate-900 dark:text-white">{breakdown?.category ?? 0}/30</p>
                </div>
                <div className="p-3 bg-slate-50 dark:bg-slate-900/60 rounded-md border border-slate-200 dark:border-slate-800">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Text</p>
                  <p className="text-lg font-bold text-slate-900 dark:text-white">{breakdown?.text ?? 0}/25</p>
                </div>
                <div className="p-3 bg-slate-50 dark:bg-slate-900/60 rounded-md border border-slate-200 dark:border-slate-800">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Color</p>
                  <p className="text-lg font-bold text-slate-900 dark:text-white">{breakdown?.color ?? 0}/15</p>
                </div>
                <div className="p-3 bg-slate-50 dark:bg-slate-900/60 rounded-md border border-slate-200 dark:border-slate-800">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Location</p>
                  <p className="text-lg font-bold text-slate-900 dark:text-white">{breakdown?.location ?? 0}/20</p>
                </div>
                <div className="p-3 bg-slate-50 dark:bg-slate-900/60 rounded-md border border-slate-200 dark:border-slate-800">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Date</p>
                  <p className="text-lg font-bold text-slate-900 dark:text-white">{breakdown?.date ?? 0}/10</p>
                </div>
              </div>

              <div className="text-sm text-slate-600 dark:text-slate-300 space-y-1">
                <p><strong>Description:</strong> {item.description || '-'}</p>
                <p><strong>Category:</strong> {item.category || '-'} · <strong>Color:</strong> {item.color || '-'}</p>
                <p><strong>Found Location:</strong> {item.location || '-'} · <strong>Reported Date:</strong> {item.date_reported || '-'}</p>
              </div>

              <div className="pt-2">
                <Link
                  to={`/claim/${item.id}`}
                  className="inline-block px-4 py-2 bg-primary-600 text-white rounded-md text-sm font-medium hover:bg-primary-700"
                >
                  Proceed to Claim Form →
                </Link>
              </div>
            </div>
          </Card>
        ))
      )}
    </div>
  )
}
