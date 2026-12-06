import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bell } from 'lucide-react'
import { Card } from '../components/common/Card'
import { EmptyState } from '../components/common/EmptyState'
import { SceneBackground } from '../components/common/SceneBackground'
import { StatusBadge } from '../components/common/StatusBadge'
import { api } from '../lib/api'

const STATUS_MESSAGES = {
  approved: 'Your claim was approved! Visit the lost-and-found desk with your college ID and handover OTP.',
  completed: 'Handover completed and item marked as returned.',
  rejected: 'Your claim was rejected. Review the remarks below for details.',
  admin_review: 'Claim escalated to Admin Review after multiple verification attempts.',
  pending: 'Claim submitted and awaiting staff ownership verification.',
  expired: 'Handover OTP expired before collection. Submit a new claim if still unclaimed.',
}

export default function NotificationsPage() {
  const [claims, setClaims] = useState([])
  const [alerts, setAlerts] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    Promise.all([
      api.get('/claims/mine').catch(() => ({ success: false, data: [] })),
      api.get('/notifications').catch(() => ({ success: false, data: [] })),
    ]).then(([claimsRes, alertsRes]) => {
      if (!active) return
      if (claimsRes.success) setClaims(claimsRes.data || [])
      if (alertsRes.success) setAlerts(alertsRes.data || [])
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [])

  return (
    <div className="relative min-h-[calc(100vh-4rem)]">
      <SceneBackground scene="quad" intensity="faint" />
      <div className="relative z-10 max-w-4xl mx-auto p-6 space-y-4">
      <div className="flex items-center gap-2">
        <Bell className="h-5 w-5 text-primary-600 dark:text-primary-400" />
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Notifications</h1>
      </div>
      {alerts.length > 0 && (
        <Card title="Account & On-Behalf Alerts">
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {alerts.map((n) => (
              <div key={n.id} className="py-3 space-y-1">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">{n.title}</p>
                <p className="text-sm text-slate-600 dark:text-slate-300">{n.message}</p>
                {n.type === 'linked_item_received' && n.item_id && (
                  <Link
                    to={`/claim/${n.item_id}`}
                    className="inline-block text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline"
                  >
                    Claim this item →
                  </Link>
                )}
                <p className="text-xs text-slate-400">{new Date(n.created_at).toLocaleString()}</p>
              </div>
            ))}
          </div>
        </Card>
      )}
      <Card>
        {loading ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">Loading notifications...</p>
        ) : claims.length === 0 && alerts.length === 0 ? (
          <EmptyState
            title="No notifications yet"
            description="Updates about your ownership claims and handovers will show up here."
            actionLabel="View My Claims"
            actionTo="/my-claims"
            secondaryLabel="Browse Items"
            secondaryTo="/browse"
          />
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {claims.map((claim) => {
              const st = String(claim.claim_status || '').toLowerCase()
              return (
                <div key={claim.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm text-slate-900 dark:text-white">
                        {claim.item?.title || claim.item_id}
                      </span>
                      <StatusBadge status={st} />
                    </div>
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                      {STATUS_MESSAGES[st] || 'Claim status updated.'}
                    </p>
                    {claim.admin_remarks && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Remarks: {claim.admin_remarks}
                      </p>
                    )}
                  </div>
                  <span className="text-xs text-slate-400 dark:text-slate-500 shrink-0">
                    {new Date(claim.created_at).toLocaleString()}
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </Card>
      </div>
    </div>
  )
}
