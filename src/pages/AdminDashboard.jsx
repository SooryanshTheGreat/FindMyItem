import { useEffect, useState } from 'react'
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { CheckCircle2, AlertTriangle } from 'lucide-react'
import AdminLayout from '../components/layout/AdminLayout'
import { Card } from '../components/common/Card'
import { CountUpNumber, SkeletonBlock } from '../components/common/MotionPrimitives'
import { Table } from '../components/common/Table'
import { useTheme } from '../contexts/ThemeContext'
import { api } from '../lib/api'

export default function AdminDashboard() {
  const { isDark } = useTheme()
  const [summary, setSummary] = useState(null)
  const [inventoryItems, setInventoryItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    async function load() {
      const [dashRes, firstInv] = await Promise.all([
        api.get('/admin/dashboard'),
        api.get('/admin/inventory?page=1&pageSize=100'),
      ])
      if (!active) return
      if (dashRes.success) {
        setSummary(dashRes.data)
      } else {
        setError(dashRes.error || 'Failed to load dashboard summary.')
      }
      if (firstInv.success) {
        const allItems = [...(firstInv.data || [])]
        const totalPages = firstInv.totalPages || 1
        if (totalPages > 1) {
          const rest = await Promise.all(
            Array.from({ length: Math.min(totalPages - 1, 9) }, (_, i) =>
              api.get(`/admin/inventory?page=${i + 2}&pageSize=100`)
            )
          )
          for (const r of rest) {
            if (r.success && Array.isArray(r.data)) allItems.push(...r.data)
          }
        }
        if (active) setInventoryItems(allItems)
      }
      if (active) setLoading(false)
    }
    load()
    return () => {
      active = false
    }
  }, [])

  const counts = summary?.counts || {}
  const auditLogs = summary?.recentAuditLogs || []

  const statCards = [
    { label: 'Found Items', value: counts.foundItems ?? 0, tone: 'text-slate-900 dark:text-white' },
    { label: 'Pending Claims', value: counts.pendingClaims ?? 0, tone: 'text-amber-600 dark:text-amber-400' },
    { label: 'Approved Claims', value: counts.approvedClaims ?? 0, tone: 'text-primary-600 dark:text-primary-400' },
    { label: 'Completed / Returned', value: counts.completedReturned ?? 0, tone: 'text-accent-500' },
    { label: 'Rejected Claims', value: counts.rejectedClaims ?? 0, tone: 'text-red-600 dark:text-red-400' },
  ]

  const chartData = [
    { name: 'Pending', count: counts.pendingClaims ?? 0 },
    { name: 'Approved', count: counts.approvedClaims ?? 0 },
    { name: 'Returned', count: counts.completedReturned ?? 0 },
    { name: 'Rejected', count: counts.rejectedClaims ?? 0 },
  ]

  const statusTotals = inventoryItems.reduce(
    (acc, item) => {
      const s = String(item.status || '').toLowerCase()
      acc[s] = (acc[s] || 0) + 1
      return acc
    },
    { reported: 0, in_custody: 0, in_stock: 0, claimed: 0, returned: 0, transferred: 0, disposed: 0, removed: 0 }
  )
  const withFinder = statusTotals.reported || 0
  const inInventory = (statusTotals.in_custody || 0) + (statusTotals.in_stock || 0)
  const claimed = statusTotals.claimed || 0
  const returned = statusTotals.returned || 0
  const transferred = statusTotals.transferred || 0
  const disposed = statusTotals.disposed || 0
  const removed = statusTotals.removed || 0
  const reconciledSum = withFinder + inInventory + claimed + returned + transferred + disposed + removed
  const totalFound = counts.foundItems ?? inventoryItems.length
  const discrepancy = totalFound - reconciledSum

  const headers = ['Time', 'Action', 'Actor', 'Entity', 'Entity ID']
  const rows = auditLogs.map((log) => ({
    Time: new Date(log.created_at).toLocaleString(),
    Action: log.action,
    Actor: log.actor_id ? log.actor_id.slice(0, 8) : 'system',
    Entity: log.entity_type || '-',
    'Entity ID': log.entity_id ? log.entity_id.slice(0, 8) : '-',
  }))

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap justify-between items-center gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
              Admin &amp; Custodian Overview
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Live claims pipeline, inventory reconciliation, and immutable audit trail.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <SkeletonBlock key={i} className="h-24 rounded-2xl" />
            ))}
          </div>
        ) : error ? (
          <Card>
            <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
          </Card>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
              {statCards.map((stat) => (
                <Card key={stat.label}>
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                    {stat.label}
                  </p>
                  <p className={`text-3xl font-extrabold mt-2 ${stat.tone}`}>
                    <CountUpNumber value={stat.value} />
                  </p>
                </Card>
              ))}
            </div>

            <div className="grid lg:grid-cols-2 gap-6">
              <Card title="Claims Distribution">
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <XAxis dataKey="name" stroke="#94a3b8" fontSize={12} tickLine={false} axisLine={false} />
                      <YAxis allowDecimals={false} stroke="#94a3b8" fontSize={12} tickLine={false} axisLine={false} />
                      <Tooltip
                        cursor={{ fill: isDark ? 'rgba(61, 154, 158, 0.14)' : 'rgba(15, 76, 92, 0.08)' }}
                        contentStyle={{
                          backgroundColor: isDark ? '#1A1E23' : '#FFFFFF',
                          borderColor: isDark ? '#2A3038' : '#E7E1D8',
                          borderRadius: '0.75rem',
                          color: isDark ? '#F3EFEA' : '#132A2E',
                        }}
                        labelStyle={{ color: isDark ? '#F3EFEA' : '#132A2E', fontWeight: 600 }}
                        itemStyle={{ color: isDark ? '#7CBBC0' : '#0F4C5C' }}
                      />
                      <Bar
                        dataKey="count"
                        fill={isDark ? '#3D9A9E' : '#0F4C5C'}
                        activeBar={{ fill: '#D96B27' }}
                        radius={[6, 6, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card title="Inventory Reconciliation">
                <div className="space-y-3 text-sm">
                  <div
                    className={`flex items-center justify-between rounded-lg p-3 border ${
                      discrepancy === 0
                        ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                        : 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-semibold">
                      {discrepancy === 0 ? (
                        <CheckCircle2 className="h-4 w-4" />
                      ) : (
                        <AlertTriangle className="h-4 w-4" />
                      )}
                      <span>
                        {discrepancy === 0
                          ? `Balanced: ${totalFound} Total Found = ${reconciledSum} Accounted`
                          : `Discrepancy: ${totalFound} Found vs ${reconciledSum} Sampled`}
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 p-2.5 border border-slate-200 dark:border-slate-800">
                      <span className="text-slate-500 dark:text-slate-400">With Finder</span>
                      <p className="text-base font-bold text-slate-900 dark:text-white">{withFinder}</p>
                    </div>
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 p-2.5 border border-slate-200 dark:border-slate-800">
                      <span className="text-slate-500 dark:text-slate-400">In Inventory</span>
                      <p className="text-base font-bold text-slate-900 dark:text-white">{inInventory}</p>
                    </div>
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 p-2.5 border border-slate-200 dark:border-slate-800">
                      <span className="text-slate-500 dark:text-slate-400">Claimed</span>
                      <p className="text-base font-bold text-slate-900 dark:text-white">{claimed}</p>
                    </div>
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 p-2.5 border border-slate-200 dark:border-slate-800">
                      <span className="text-slate-500 dark:text-slate-400">Returned</span>
                      <p className="text-base font-bold text-accent-500">{returned}</p>
                    </div>
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 p-2.5 border border-slate-200 dark:border-slate-800">
                      <span className="text-slate-500 dark:text-slate-400">Transferred</span>
                      <p className="text-base font-bold text-slate-900 dark:text-white">{transferred}</p>
                    </div>
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-900/60 p-2.5 border border-slate-200 dark:border-slate-800">
                      <span className="text-slate-500 dark:text-slate-400">Disposed</span>
                      <p className="text-base font-bold text-slate-900 dark:text-white">{disposed}</p>
                    </div>
                  </div>
                </div>
              </Card>
            </div>

            <Card title="Recent Audit Activity (Latest 10)">
              {rows.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">No audit entries recorded yet.</p>
              ) : (
                <Table headers={headers} rows={rows} compact />
              )}
            </Card>
          </>
        )}
      </div>
    </AdminLayout>
  )
}
