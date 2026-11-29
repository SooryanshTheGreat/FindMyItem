import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Card } from '../components/common/Card'
import { StatusBadge } from '../components/common/StatusBadge'
import { useAuth } from '../contexts/AuthContext'
import { api } from '../lib/api'
import { ROLES, normalizeRole } from '../utils/dbContract.js'

const CONFIDENCE_STYLES = {
  High: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
  Medium: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  Low: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
}

export default function MatchingResults() {
  const { role } = useAuth()
  const [searchParams] = useSearchParams()
  const [lostItems, setLostItems] = useState([])
  const [selectedLostId, setSelectedLostId] = useState(searchParams.get('lostItemId') || '')
  const [matches, setMatches] = useState([])
  const [loadingLost, setLoadingLost] = useState(true)
  const [loadingMatches, setLoadingMatches] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setLoadingLost(true)
    const lostQuery =
      normalizeRole(role) === ROLES.MEMBER ? '/items?type=LOST&mine=1' : '/items?type=LOST'
    api
      .get(lostQuery)
      .then((res) => {
        if (!active) return
        if (res.success) {
          const items = res.data || []
          setLostItems(items)
          if (items.length > 0) {
            setSelectedLostId((prev) => prev || items[0].id)
          }
        } else {
          setError(res.error || 'Failed to load lost item reports.')
        }
        setLoadingLost(false)
      })
      .catch((err) => {
        if (!active) return
        setError(err?.message || 'Failed to load lost item reports.')
        setLoadingLost(false)
      })
    return () => {
      active = false
    }
  }, [role])

  useEffect(() => {
    if (!selectedLostId) {
      setMatches([])
      return
    }
    let active = true
    setLoadingMatches(true)
    setError('')
    api
      .get(`/matches?lostItemId=${encodeURIComponent(selectedLostId)}`)
      .then((res) => {
        if (!active) return
        if (res.success) {
          setMatches(res.data || [])
        } else {
          setError(res.error || 'Failed to load matches.')
          setMatches([])
        }
        setLoadingMatches(false)
      })
      .catch((err) => {
        if (!active) return
        setError(err?.message || 'Failed to load matches.')
        setMatches([])
        setLoadingMatches(false)
      })
    return () => {
      active = false
    }
  }, [selectedLostId])

  const selectedLost = lostItems.find((i) => i.id === selectedLostId)

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-6">
      <div className="flex flex-wrap justify-between items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Possible Matches</h1>
          <p className="text-sm text-slate-500">
            Select a lost item report to compare against found items in custody.
          </p>
        </div>
        <Link to="/my-claims" className="text-primary-600 hover:underline text-sm font-medium">
          View My Claims →
        </Link>
      </div>

      <Card title="Select Lost Item Report">
        {loadingLost ? (
          <p className="text-sm text-slate-500">Loading lost items...</p>
        ) : error && lostItems.length === 0 ? (
          <p className="text-sm text-red-600">{error}</p>
        ) : lostItems.length === 0 ? (
          <p className="text-sm text-slate-500">No lost item reports found.</p>
        ) : (
          <div className="space-y-2">
            <select
              value={selectedLostId}
              onChange={(e) => setSelectedLostId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900/70 text-slate-900 dark:text-slate-100"
            >
              {lostItems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title} ({item.category} · {item.color || 'No color'} · {item.location || 'Unknown location'})
                </option>
              ))}
            </select>
            {selectedLost && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Lost on {selectedLost.date_lost_or_found || selectedLost.date_reported || 'unknown date'} · Location: {selectedLost.location || '-'}
              </p>
            )}
          </div>
        )}
      </Card>

      {error && (
        <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg text-sm">
          {error}
        </div>
      )}

      <Card title="Candidate Found Items">
        {loadingMatches ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">Scoring matches...</p>
        ) : matches.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">No candidate found items scored 20+ for this report.</p>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {matches.map(({ item, score, confidence }) => (
              <div key={item.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-slate-900 dark:text-white">{item.title}</h3>
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                        CONFIDENCE_STYLES[confidence] || CONFIDENCE_STYLES.Low
                      }`}
                    >
                      {confidence} Match ({score}%)
                    </span>
                    <StatusBadge status={String(item.status || '').toLowerCase()} />
                  </div>
                  <div className="h-1.5 w-full max-w-xs rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-primary-600 dark:bg-primary-400 transition-all"
                      style={{ width: `${Math.min(100, Math.max(0, score))}%` }}
                    />
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300">{item.description || 'No public description'}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Category: {item.category || '-'} · Color: {item.color || '-'} · Found at: {item.location || '-'}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <Link
                    to={`/match-details/${selectedLostId}?foundItemId=${item.id}`}
                    className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Breakdown
                  </Link>
                  <Link
                    to={`/claim/${item.id}`}
                    className="px-3.5 py-1.5 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700"
                  >
                    This is Mine
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}
