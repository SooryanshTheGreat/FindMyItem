import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import AdminLayout from '../components/layout/AdminLayout'
import { Button } from '../components/common/Button'
import { Card } from '../components/common/Card'
import { Input } from '../components/common/Input'
import { StatusBadge } from '../components/common/StatusBadge'
import { Table } from '../components/common/Table'
import { formatReporterText } from '../components/items/ReporterLine'
import { api } from '../lib/api'

const INVENTORY_STATUS_OPTIONS = [
  '',
  'reported',
  'in_custody',
  'in_stock',
  'claimed',
  'returned',
  'disposed',
  'transferred',
  'removed',
]

const TRANSITION_TARGETS = ['in_custody', 'in_stock', 'disposed', 'transferred']

export default function InventoryManagement() {
  const [items, setItems] = useState([])
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(0)
  const [totalCount, setTotalCount] = useState(0)
  const [loading, setLoading] = useState(true)

  const [selectedItem, setSelectedItem] = useState(null)
  const [targetStatus, setTargetStatus] = useState('in_stock')
  const [remarks, setRemarks] = useState('')
  const [transferDestination, setTransferDestination] = useState('')
  const [spamItem, setSpamItem] = useState(null)
  const [spamReason, setSpamReason] = useState('')
  const [updating, setUpdating] = useState(false)

  const loadInventory = useCallback(async () => {
    setLoading(true)
    const params = new URLSearchParams()
    params.set('page', String(page))
    params.set('pageSize', '10')
    if (search.trim()) params.set('search', search.trim())
    if (category.trim()) params.set('category', category.trim())
    if (statusFilter) params.set('status', statusFilter)

    const res = await api.get(`/admin/inventory?${params.toString()}`)
    if (res.success) {
      setItems(res.data || [])
      setTotalPages(res.totalPages ?? 0)
      setTotalCount(res.count ?? 0)
    } else {
      toast.error(res.error || 'Failed to load inventory')
    }
    setLoading(false)
  }, [page, search, category, statusFilter])

  useEffect(() => {
    loadInventory()
  }, [loadInventory])

  const handleStatusUpdate = async () => {
    if (!selectedItem) return
    setUpdating(true)
    const res = await api.post(`/admin/inventory/${selectedItem.id}/status`, {
      status: targetStatus,
      remarks,
      transferDestination: targetStatus === 'transferred' ? transferDestination : null,
    })
    setUpdating(false)
    if (!res.success) {
      toast.error(res.error || 'Status update failed')
      return
    }
    toast.success(`Item updated to ${targetStatus}`)
    setSelectedItem(null)
    setRemarks('')
    setTransferDestination('')
    await loadInventory()
  }

  const handleRemoveSpam = async () => {
    if (!spamItem) return
    const reason = spamReason.trim()
    if (!reason) {
      toast.error('Please provide a reason for removing this item.')
      return
    }
    setUpdating(true)
    const res = await api.post(`/admin/inventory/${spamItem.id}/status`, {
      status: 'removed',
      remarks: reason,
    })
    setUpdating(false)
    if (!res.success) {
      toast.error(res.error || 'Failed to remove item')
      return
    }
    toast.success('Item removed as spam/fake and logged to audit trail')
    setSpamItem(null)
    setSpamReason('')
    await loadInventory()
  }

  const headers = ['Title', 'Reporter', 'Tag', 'Category', 'Shelf', 'Status', 'Action']
  const rows = items.map((item) => {
    const isTerminal = ['returned', 'disposed', 'transferred', 'removed'].includes(
      String(item.status || '').toLowerCase()
    )
    return {
      Title: item.title,
      Reporter: (
        <span className="text-xs text-[var(--text-muted)]">
          {formatReporterText(item, { isStaff: true })}
        </span>
      ),
      Tag: item.tag_number || '-',
      Category: item.category || '-',
      Shelf: item.shelf_location || '-',
      Status: <StatusBadge status={String(item.status || '').toLowerCase()} />,
      Action: (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSpamItem(null)
              setSelectedItem(item)
              setTargetStatus(item.status === 'reported' ? 'in_custody' : 'in_stock')
              setRemarks('')
              setTransferDestination('')
            }}
          >
            Update Status
          </Button>
          {!isTerminal && (
            <Button
              size="sm"
              variant="outline"
              className="border-red-300 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/40"
              onClick={() => {
                setSelectedItem(null)
                setSpamItem(item)
                setSpamReason('')
              }}
            >
              Remove as spam/fake
            </Button>
          )}
        </div>
      ),
    }
  })

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap justify-between items-center gap-4">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Inventory Management</h1>
          <span className="text-sm text-slate-500 dark:text-slate-400">Total found items: {totalCount}</span>
        </div>

      <Card title="Filters">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Input
            label="Search"
            placeholder="Title, tag number, description"
            value={search}
            onChange={(e) => {
              setPage(1)
              setSearch(e.target.value)
            }}
          />
          <Input
            label="Category"
            placeholder="e.g. Electronics, Keys"
            value={category}
            onChange={(e) => {
              setPage(1)
              setCategory(e.target.value)
            }}
          />
          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Status</label>
            <select
              value={statusFilter}
              onChange={(e) => {
                setPage(1)
                setStatusFilter(e.target.value)
              }}
              className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900/70 text-slate-900 dark:text-slate-100"
            >
              {INVENTORY_STATUS_OPTIONS.map((opt) => (
                <option key={opt || 'ALL'} value={opt}>
                  {opt || 'All Statuses'}
                </option>
              ))}
            </select>
          </div>
        </div>
      </Card>

      {spamItem && (
        <Card title={`Remove as spam/fake: ${spamItem.title}`}>
          <div className="space-y-4">
            <Input
              label="Reason (required) *"
              value={spamReason}
              onChange={(e) => setSpamReason(e.target.value)}
              placeholder="e.g. Duplicate spam posting / fake test report"
            />
            <div className="flex gap-2">
              <Button variant="danger" onClick={handleRemoveSpam} loading={updating}>
                Confirm Remove
              </Button>
              <Button variant="secondary" onClick={() => setSpamItem(null)}>
                Cancel
              </Button>
            </div>
          </div>
        </Card>
      )}

      {selectedItem && (
        <Card title={`Transition Status: ${selectedItem.title}`}>
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">New Status</label>
                <select
                  value={targetStatus}
                  onChange={(e) => setTargetStatus(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900/70 text-slate-900 dark:text-slate-100"
                >
                  {TRANSITION_TARGETS.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
              <Input
                label="Remarks"
                placeholder="Reason for status change (required for DISPOSED/TRANSFERRED)"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
              />
            </div>

            {targetStatus === 'transferred' && (
              <Input
                label="Transfer Destination"
                placeholder="e.g. Campus Police HQ"
                value={transferDestination}
                onChange={(e) => setTransferDestination(e.target.value)}
              />
            )}

            <div className="flex gap-3">
              <Button disabled={updating} onClick={handleStatusUpdate}>
                {updating ? 'Saving...' : 'Apply Status'}
              </Button>
              <Button variant="secondary" onClick={() => setSelectedItem(null)}>
                Cancel
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Card>
        {loading ? (
          <p className="text-sm text-slate-500">Loading inventory...</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-slate-500">No inventory items match the current filters.</p>
        ) : (
          <>
            <Table headers={headers} rows={rows} />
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
