import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../components/common/Card'
import { EmptyState } from '../components/common/EmptyState'
import { SkeletonBlock } from '../components/common/MotionPrimitives'
import { SceneBackground } from '../components/common/SceneBackground'
import { StatusBadge } from '../components/common/StatusBadge'
import { api } from '../lib/api'

const TIMELINE_STAGES = ['Pending', 'Approved', 'Handover', 'Returned']

function getStageIndex(status) {
  const s = String(status || '').toLowerCase()
  if (s === 'completed') return 3
  if (s === 'approved') return 2
  if (s === 'pending' || s === 'admin_review') return 0
  return -1
}

export default function ClaimStatus() {
  const [claims, setClaims] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadMyClaims = useCallback(async () => {
    setLoading(true)
    const res = await api.get('/claims/mine')
    if (res.success) {
      setClaims(res.data || [])
    } else {
      setError(res.error || 'Failed to load your claims.')
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    loadMyClaims()
  }, [loadMyClaims])

  return (
    <div className="relative min-h-[calc(100vh-4rem)]">
      <SceneBackground scene="quad" intensity="faint" />
      <div className="relative z-10 max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-5 animate-fade-up">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div>
            <h1 className="font-display text-3xl font-semibold text-[var(--text)]">
              My Claims
            </h1>
            <p className="text-sm text-[var(--text-muted)]">
              Track where each ownership claim stands before desk handover.
            </p>
          </div>
          <Link to="/matches" className="text-primary-600 dark:text-primary-400 hover:underline text-sm font-semibold">
            View Possible Matches →
          </Link>
        </div>

        {loading ? (
          <div className="space-y-4">
            <SkeletonBlock className="h-32 rounded-2xl" />
            <SkeletonBlock className="h-32 rounded-2xl" />
          </div>
        ) : error ? (
          <Card>
            <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
          </Card>
        ) : claims.length === 0 ? (
          <EmptyState
            title="No claims submitted yet"
            description="Browse active found items and select Claim this item to start ownership verification."
            actionLabel="Browse found items"
            actionTo="/browse"
            secondaryLabel="Check Possible Matches"
            secondaryTo="/matches"
          />
        ) : (
          <div className="space-y-4">
            {claims.map((c, idx) => {
              const st = String(c.claim_status || '').toLowerCase()
              const activeStage = getStageIndex(st)
              const isRejected = st === 'rejected' || st === 'expired'
              return (
                <Card
                  key={c.id}
                  style={{ '--stagger-i': idx % 8 }}
                  className="stagger-item space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/item/${c.item_id}`}
                          className="font-semibold text-base text-[var(--text)] hover:text-primary-600 dark:hover:text-primary-400"
                        >
                          {c.item?.title || c.item_id}
                        </Link>
                        <StatusBadge status={st} />
                      </div>
                      <p className="text-xs text-[var(--text-muted)] mt-0.5">
                        Claim #{c.id.slice(0, 8)} · {c.item?.category || 'Item'} · Submitted {new Date(c.created_at).toLocaleString()}
                      </p>
                    </div>
                  </div>

                  {!isRejected ? (
                    <ol className="grid grid-cols-4 gap-2 text-[11px] font-semibold" aria-label="Claim timeline">
                      {TIMELINE_STAGES.map((label, sIdx) => (
                        <li
                          key={label}
                          className={`rounded-lg border px-2 py-1.5 text-center ${
                            sIdx <= activeStage
                              ? 'border-primary-600 bg-primary-50 text-primary-800 dark:border-primary-400 dark:bg-primary-950/60 dark:text-primary-200'
                              : 'border-[var(--border)] bg-[var(--muted)]/40 text-[var(--text-muted)]'
                          }`}
                        >
                          {label}
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <div className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300">
                      <span className="font-semibold">
                        {st === 'rejected' ? 'Rejected:' : 'Expired:'}
                      </span>{' '}
                      {c.admin_remarks || 'No additional remarks provided.'}
                    </div>
                  )}
                </Card>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
