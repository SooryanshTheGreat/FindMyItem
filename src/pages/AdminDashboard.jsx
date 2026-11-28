import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../components/common/Card'
import { Table } from '../components/common/Table'
import { api } from '../lib/api'

export default function AdminDashboard() {
  const [summary, setSummary] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    api.get('/admin/dashboard').then((res) => {
      if (!active) return
      if (res.success) {
        setSummary(res.data)
      } else {
        setError(res.error || 'Failed to load dashboard summary.')
      }
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [])

  const counts = summary?.counts || {}
  const auditLogs = summary?.recentAuditLogs || []

  const statCards = [
    { label: 'Found Items', value: counts.foundItems ?? 0, tone: 'text-slate-900' },
    { label: 'Pending Claims', value: counts.pendingClaims ?? 0, tone: 'text-amber-600' },
    { label: 'Approved Claims', value: counts.approvedClaims ?? 0, tone: 'text-primary-600' },
    { label: 'Completed / Returned', value: counts.completedReturned ?? 0, tone: 'text-emerald-600' },
    { label: 'Rejected Claims', value: counts.rejectedClaims ?? 0, tone: 'text-red-600' },
  ]

  const headers = ['Time', 'Action', 'Actor', 'Item ID', 'Claim ID']
  const rows = auditLogs.map((log) => ({
    Time: new Date(log.created_at).toLocaleString(),
    Action: log.action_type,
    Actor: log.actor_label || (log.user_id ? log.user_id.slice(0, 8) : log.actor_type),
    'Item ID': log.item_id ? log.item_id.slice(0, 8) : '-',
    'Claim ID': log.claim_id ? log.claim_id.slice(0, 8) : '-',
  }))

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      <div className="flex flex-wrap justify-between items-center gap-4">
        <h1 className="text-2xl font-bold text-slate-900">Admin &amp; Custodian Dashboard</h1>
        <div className="flex flex-wrap gap-3 text-sm font-medium">
          <Link to="/admin/claims" className="text-primary-600 hover:underline">Claims Review</Link>
          <Link to="/custodian/handover" className="text-primary-600 hover:underline">Handover OTP</Link>
          <Link to="/admin/inventory" className="text-primary-600 hover:underline">Inventory</Link>
          <Link to="/admin/audit" className="text-primary-600 hover:underline">Full Audit Log</Link>
        </div>
      </div>

      {loading ? (
        <Card>
          <p className="text-sm text-slate-500">Loading metrics...</p>
        </Card>
      ) : error ? (
        <Card>
          <p className="text-sm text-red-600">{error}</p>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            {statCards.map((stat) => (
              <Card key={stat.label}>
                <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">{stat.label}</p>
                <p className={`text-3xl font-bold mt-2 ${stat.tone}`}>{stat.value}</p>
              </Card>
            ))}
          </div>

          <Card title="Recent Audit Activity (Latest 10)">
            {rows.length === 0 ? (
              <p className="text-sm text-slate-500">No audit entries recorded yet.</p>
            ) : (
              <Table headers={headers} rows={rows} compact />
            )}
          </Card>
        </>
      )}
    </div>
  )
}
