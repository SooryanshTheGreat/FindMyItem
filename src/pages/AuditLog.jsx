import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import AdminLayout from '../components/layout/AdminLayout'
import { Button } from '../components/common/Button'
import { Card } from '../components/common/Card'
import { Input } from '../components/common/Input'
import { Table } from '../components/common/Table'
import { api } from '../lib/api'

const SENSITIVE_KEY_RE = /otp|hash|code|token|secret|password/i

function sanitizeDetails(value) {
  if (value === null || value === undefined) return value
  if (Array.isArray(value)) return value.map(sanitizeDetails)
  if (typeof value !== 'object') return value

  const cleaned = {}
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_KEY_RE.test(k)) continue
    cleaned[k] = sanitizeDetails(v)
  }
  return cleaned
}

function shortId(id) {
  return id ? String(id).slice(0, 8) : '-'
}

function formatRemarks(remarks) {
  if (!remarks) return ''
  if (typeof remarks === 'string') return remarks.trim()
  if (typeof remarks === 'object') {
    const text = remarks.remarks || remarks.reason || remarks.notes
    if (typeof text === 'string') return text.trim()
    const entries = Object.entries(remarks)
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
      .map(([k, v]) => `${k}: ${v}`)
    return entries.join(', ')
  }
  return String(remarks)
}

function formatAuditSummary(log, safeDetails) {
  const d = safeDetails && typeof safeDetails === 'object' ? safeDetails : {}
  const itemLabel = log.item_title || (d.item_id ? `item ${shortId(d.item_id)}` : 'item')
  const action = String(log.action || '').toLowerCase()

  if (action === 'claim_submitted') {
    return `Claim submitted for ${itemLabel}`
  }

  if (action === 'claim_decided') {
    const oldStatus = d.old_status || d.previous_status || 'pending'
    const newStatus = d.new_status || d.decision || d.claim_status || 'decided'
    const decision = d.decision || newStatus
    const transition = oldStatus && newStatus ? ` (${oldStatus} -> ${newStatus})` : ''
    const remarks = formatRemarks(d.remarks || d.admin_remarks)
    return `${decision}${transition}${remarks ? ` — ${remarks}` : ''}`
  }

  if (action === 'handover_created') {
    const exp = d.expires_at ? new Date(d.expires_at).toLocaleString() : null
    return exp ? `OTP issued, expires ${exp}` : 'OTP issued for handover'
  }

  if (action === 'handover_verified') {
    return `Handover verified; ${itemLabel} returned`
  }

  if (action === 'handover_failed') {
    const reason = d.reason || d.error
    const attempts = d.attempts !== undefined ? ` (attempt ${d.attempts})` : ''
    return `Handover verification failed${attempts}${reason ? `: ${reason}` : ''}`
  }

  if (action === 'handover_voided') {
    const reason = formatRemarks(d.reason || d.remarks)
    return `Handover OTP voided${reason ? `: ${reason}` : ''}`
  }

  if (action === 'item_status_changed') {
    const from = d.old_status || d.previous_status || 'unknown'
    const to = d.new_status || 'updated'
    const remarks = formatRemarks(d.remarks)
    return `${from} -> ${to}${remarks ? ` (${remarks})` : ''}`
  }

  const pairs = Object.entries(d)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .slice(0, 4)
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)

  return pairs.length > 0 ? pairs.join(' · ') : 'No additional details'
}

function getActionBadgeClass(action) {
  const a = String(action || '').toLowerCase()
  if (a.includes('verified') || a.includes('approved')) {
    return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
  }
  if (a.includes('failed') || a.includes('voided') || a.includes('rejected')) {
    return 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300'
  }
  if (a.includes('submitted') || a.includes('created') || a.includes('status')) {
    return 'bg-primary-100 text-primary-800 dark:bg-primary-900/50 dark:text-primary-300'
  }
  return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
}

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

  const headers = ['Time', 'Action', 'Actor', 'Target', 'Details']
  const rows = logs.map((log) => {
    const safeDetails = sanitizeDetails(log.details)
    const summary = formatAuditSummary(log, safeDetails)
    const actorLabel =
      log.actor?.full_name ||
      log.actor?.email ||
      (log.actor_id ? shortId(log.actor_id) : 'system')
    const entityLabel =
      log.entity_type === 'item' && log.item_title
        ? log.item_title
        : log.entity_type === 'claim' && log.item_title
          ? `Claim · ${log.item_title}`
          : `${log.entity_type || 'record'} #${shortId(log.entity_id)}`

    return {
      Time: (
        <span className="whitespace-nowrap text-xs text-slate-600 dark:text-slate-300">
          {new Date(log.created_at).toLocaleString()}
        </span>
      ),
      Action: (
        <span
          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${getActionBadgeClass(log.action)}`}
        >
          {log.action}
        </span>
      ),
      Actor: (
        <span
          title={log.actor_id || 'system'}
          className="text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap"
        >
          {actorLabel}
        </span>
      ),
      Target: (
        <span
          title={log.entity_id || ''}
          className="text-xs text-slate-700 dark:text-slate-300 max-w-[14rem] block truncate"
        >
          {entityLabel}
        </span>
      ),
      Details: (
        <div className="min-w-[18rem] max-w-md whitespace-normal break-words space-y-1">
          <p className="text-xs font-medium text-slate-800 dark:text-slate-200">{summary}</p>
          {safeDetails && Object.keys(safeDetails).length > 0 && (
            <details className="text-[11px] text-slate-500 dark:text-slate-400">
              <summary className="cursor-pointer select-none hover:text-primary-600 dark:hover:text-primary-400">
                View raw
              </summary>
              <pre className="mt-1 rounded bg-slate-100 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-2 font-mono text-[11px] text-slate-700 dark:text-slate-300 overflow-x-auto">
                {JSON.stringify(safeDetails, null, 2)}
              </pre>
            </details>
          )}
        </div>
      ),
    }
  })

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
            <p className="text-sm text-slate-500 dark:text-slate-400">Loading audit logs...</p>
          ) : logs.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">No audit logs found.</p>
          ) : (
            <>
              <Table headers={headers} rows={rows} compact />
              <div className="flex justify-between items-center pt-4 mt-4 border-t border-slate-200 dark:border-slate-800 text-sm">
                <span className="text-slate-500 dark:text-slate-400">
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
