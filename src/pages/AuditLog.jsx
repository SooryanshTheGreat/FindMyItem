import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import AdminLayout from '../components/layout/AdminLayout'
import { Button } from '../components/common/Button'
import { Card } from '../components/common/Card'
import { Input } from '../components/common/Input'
import { Table } from '../components/common/Table'
import { api } from '../lib/api'

export default function AuditLog() {
  const [logs, setLogs] = useState([])
  const [actionType, setActionType] = useState('')
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(0)
  const [totalCount, setTotalCount] = useState(0)
  const [loading, setLoading] = useState(true)

  const loadLogs = useCallback(async () => {
    setLoading(true)
    const params = new URLSearchParams()
    params.set('page', String(page))
    params.set('pageSize', '20')
    if (actionType.trim()) params.set('actionType', actionType.trim())

    const res = await api.get(`/admin/audit?${params.toString()}`)
    if (res.success) {
      setLogs(res.data || [])
      setTotalPages(res.totalPages ?? 0)
      setTotalCount(res.count ?? 0)
    } else {
      toast.error(res.error || 'Failed to load audit logs')
    }
    setLoading(false)
  }, [page, actionType])

  useEffect(() => {
    loadLogs()
  }, [loadLogs])

  const headers = ['Time', 'Action', 'Actor', 'Entity', 'Entity ID', 'Details']
  const rows = logs.map((log) => ({
    Time: new Date(log.created_at).toLocaleString(),
    Action: log.action,
    Actor: log.actor_id ? log.actor_id.slice(0, 8) : 'system',
    Entity: log.entity_type || '-',
    'Entity ID': log.entity_id ? log.entity_id.slice(0, 8) : '-',
    Details: (
      <span className="font-mono text-xs text-slate-600 dark:text-slate-300 break-all">
        {log.details ? JSON.stringify(log.details).slice(0, 120) : '-'}
      </span>
    ),
  }))

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap justify-between items-center gap-4">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Immutable Audit Log</h1>
          <span className="text-sm text-slate-500 dark:text-slate-400">Total entries: {totalCount}</span>
        </div>

      <Card>
        <div className="max-w-sm">
          <Input
            label="Filter by Action Type (exact)"
            placeholder="e.g. claim_decided, handover_verified, handover_failed"
            value={actionType}
            onChange={(e) => {
              setPage(1)
              setActionType(e.target.value)
            }}
          />
        </div>
      </Card>

      <Card>
        {loading ? (
          <p className="text-sm text-slate-500">Loading audit logs...</p>
        ) : logs.length === 0 ? (
          <p className="text-sm text-slate-500">No audit logs found.</p>
        ) : (
          <>
            <Table headers={headers} rows={rows} compact />
            <div className="flex justify-between items-center pt-4 mt-4 border-t border-slate-200 text-sm">
              <span className="text-slate-500">
                Page {page} of {Math.max(totalPages, 1)}
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>
      </div>
    </AdminLayout>
  )
}
