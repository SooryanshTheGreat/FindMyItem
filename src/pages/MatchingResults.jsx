import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Card } from '../components/common/Card'
import { StatusBadge } from '../components/common/StatusBadge'
import { useAuth } from '../contexts/AuthContext'
import { api } from '../lib/api'
import { ROLES, normalizeRole } from '../utils/dbContract.js'

const CONFIDENCE_STYLES = {
  High: 'bg-emerald-100 text-emerald-800',
  Medium: 'bg-amber-100 text-amber-800',
  Low: 'bg-slate-100 text-slate-700',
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
          <h1 className="text-2xl font-bold text-slate-900">Possible Matches</h1>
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
              className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
            >
              {lostItems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title} ({item.category} · {item.color || 'No color'} · {item.location || 'Unknown location'})
                </option>
              ))}
            </select>
            {selectedLost && (
              <p className="text-xs text-slate-500">
                Lost on {selectedLost.date_reported || 'unknown date'} · Location: {selectedLost.location || '-'}
              </p>
            )}
          </div>
        )}
      </Card>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-md text-sm">
          {error}
        </div>
      )}

      <Card title="Candidate Found Items">
        {loadingMatches ? (
          <p className="text-sm text-slate-500">Scoring matches...</p>
        ) : matches.length === 0 ? (
          <p className="text-sm text-slate-500">No candidate found items scored 20+ for this report.</p>
        ) : (
          <div className="divide-y divide-slate-200">
            {matches.map(({ item, score, confidence }) => (
              <div key={item.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-slate-900">{item.title}</h3>
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                        CONFIDENCE_STYLES[confidence] || CONFIDENCE_STYLES.Low
                      }`}
                    >
                      {confidence} Match ({score}/100)
                    </span>
                    <StatusBadge status={String(item.status || '').toLowerCase()} />
                  </div>
                  <p className="text-sm text-slate-600">{item.description || 'No public description'}</p>
                  <p className="text-xs text-slate-500">
                    Category: {item.category || '-'} · Color: {item.color || '-'} · Found at: {item.location || '-'}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <Link
                    to={`/match-details/${selectedLostId}?foundItemId=${item.id}`}
                    className="px-3 py-1.5 border border-slate-300 rounded-md text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Breakdown
                  </Link>
                  <Link
                    to={`/claim/${item.id}`}
                    className="px-3 py-1.5 bg-primary-600 text-white rounded-md text-sm font-medium hover:bg-primary-700"
                  >
                    Claim Item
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
