import { useEffect, useState } from 'react'
import { Bell } from 'lucide-react'
import { Card } from '../components/common/Card'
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
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    api.get('/claims/mine').then((res) => {
      if (!active) return
      if (res.success) setClaims(res.data || [])
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [])

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-4">
      <div className="flex items-center gap-2">
        <Bell className="h-5 w-5 text-primary-600 dark:text-primary-400" />
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Notifications</h1>
      </div>
      <Card>
        {loading ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">Loading notifications...</p>
        ) : claims.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No claim updates yet. Submit a claim or check Matches to get started.
          </p>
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
  )
}
