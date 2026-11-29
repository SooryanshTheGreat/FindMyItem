import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../components/common/Card'
import { StatusBadge } from '../components/common/StatusBadge'
import { useAuth } from '../contexts/AuthContext'
import { api } from '../lib/api'

export default function MemberDashboard() {
  const { user, role } = useAuth()
  const [items, setItems] = useState([])
  const [claims, setClaims] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    Promise.all([api.get('/items?mine=1'), api.get('/claims/mine')]).then(([itemsRes, claimsRes]) => {
      if (!active) return
      if (itemsRes.success) setItems(itemsRes.data || [])
      if (claimsRes.success) setClaims(claimsRes.data || [])
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [])

  const lostCount = items.filter((i) => i.type === 'lost').length
  const foundCount = items.filter((i) => i.type === 'found').length
  const activeClaims = claims.filter((c) => ['pending', 'approved', 'admin_review'].includes(c.claim_status)).length
  const recoveries = claims.filter((c) => c.claim_status === 'completed').length

  const stats = [
    { label: 'Total Lost Reports', value: lostCount, tone: 'text-primary-600 dark:text-primary-400' },
    { label: 'Total Found Reports', value: foundCount, tone: 'text-indigo-600 dark:text-indigo-400' },
    { label: 'Active Claims', value: activeClaims, tone: 'text-amber-600 dark:text-amber-400' },
    { label: 'Successful Recoveries', value: recoveries, tone: 'text-accent-500' },
  ]

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <img
            src={`${import.meta.env.BASE_URL}logo.png`}
            alt="Find MY Item logo"
            className="h-10 w-10 rounded-xl object-contain bg-white p-0.5 border border-slate-200 dark:border-slate-700 shadow-sm"
          />
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
              Welcome back{user?.email ? `, ${user.email.split('@')[0]}` : ''}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Role: <span className="uppercase font-semibold">{role || 'member'}</span> · Track reports, matches, and claims.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/report-lost"
            className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 transition-colors"
          >
            Report Lost
          </Link>
          <Link
            to="/report-found"
            className="rounded-lg bg-accent-500 px-4 py-2 text-sm font-medium text-white hover:bg-accent-600 transition-colors"
          >
            Report Found
          </Link>
          <Link
            to="/matches"
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#151E30] px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            View Matches
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((s) => (
          <Card key={s.label}>
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {s.label}
            </p>
            <p className={`mt-2 text-3xl font-extrabold ${s.tone}`}>{loading ? '—' : s.value}</p>
          </Card>
        ))}
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card title="Recent Reports">
          {loading ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">Loading reports...</p>
          ) : items.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">No lost or found items reported yet.</p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {items.slice(0, 5).map((item) => (
                <div key={item.id} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-slate-900 dark:text-white">{item.title}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {item.type} · {item.category} · {item.location || '-'}
                    </p>
                  </div>
                  <StatusBadge status={String(item.status || '').toLowerCase()} />
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Recent Claims">
          {loading ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">Loading claims...</p>
          ) : claims.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">No claims submitted yet.</p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {claims.slice(0, 5).map((claim) => (
                <div key={claim.id} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-slate-900 dark:text-white">
                      {claim.item?.title || claim.item_id}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {claim.admin_remarks || 'Awaiting review'}
                    </p>
                  </div>
                  <StatusBadge status={String(claim.claim_status || '').toLowerCase()} />
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
