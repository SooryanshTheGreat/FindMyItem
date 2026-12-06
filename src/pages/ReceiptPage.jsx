import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Building2, Printer, Receipt } from 'lucide-react'
import { api } from '../lib/api'
import { formatDate } from '../utils'
import { Button } from '../components/common/Button'
import { Card } from '../components/common/Card'
import { StatusBadge } from '../components/common/StatusBadge'

function mapReceiptStatus(itemStatus) {
  const s = String(itemStatus || '').toLowerCase()
  if (s === 'returned') return { key: 'returned', label: 'Returned' }
  if (s === 'claimed') return { key: 'claimed', label: 'Claimed' }
  return { key: 'in_stock', label: 'Received' }
}

export default function ReceiptPage() {
  const { receiptId } = useParams()
  const [receipt, setReceipt] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    api.get(`/receipts/${encodeURIComponent(receiptId || '')}`).then((res) => {
      if (!active) return
      if (res.success) {
        setReceipt(res.data)
      } else {
        setError(res.error || 'Could not load receipt.')
      }
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [receiptId])

  if (loading) {
    return (
      <div className="max-w-2xl mx-auto p-6">
        <Card className="p-6 text-sm text-slate-500 dark:text-slate-400">Loading receipt...</Card>
      </div>
    )
  }

  if (error || !receipt) {
    return (
      <div className="max-w-2xl mx-auto p-6 space-y-4">
        <Link to="/my-reports" className="inline-flex items-center gap-1.5 text-sm font-medium text-primary-600 dark:text-primary-400 hover:underline">
          <ArrowLeft className="h-4 w-4" />
          Back to My Reports
        </Link>
        <Card className="p-6 text-sm text-red-600 dark:text-red-400">
          {error || 'Receipt not found.'}
        </Card>
      </div>
    )
  }

  const { item, custodian_name, office, received_at, receipt_id } = receipt
  const statusInfo = mapReceiptStatus(item?.status)

  return (
    <div className="max-w-2xl mx-auto p-6 space-y-4">
      <div className="flex items-center justify-between gap-3 print:hidden">
        <Link
          to="/my-reports"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary-600 dark:text-primary-400 hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to My Reports
        </Link>
        <Button variant="outline" size="sm" onClick={() => window.print()} className="gap-1.5">
          <Printer className="h-4 w-4" />
          Print Receipt / Label
        </Button>
      </div>

      <Card className="p-6 space-y-5 border-2 border-slate-200 dark:border-slate-700 print:border-slate-400 print:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-primary-600 p-2.5 text-white print:hidden">
              <Receipt className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Official Office Custody Receipt
              </p>
              <h1 className="font-mono text-2xl font-bold text-slate-900 dark:text-white">
                {receipt_id}
              </h1>
            </div>
          </div>
          <StatusBadge status={statusInfo.key} />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Item</p>
            <p className="font-semibold text-slate-900 dark:text-white">{item?.title}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {item?.category} {item?.color ? `· ${item.color}` : ''} {item?.brand ? `· ${item.brand}` : ''}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Received Date &amp; Time</p>
            <p className="font-medium text-slate-900 dark:text-white">
              {received_at ? new Date(received_at).toLocaleString() : formatDate(item?.created_at)}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Custodian</p>
            <p className="font-medium text-slate-900 dark:text-white">{custodian_name}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Shelf &amp; Tag</p>
            <p className="font-medium text-slate-900 dark:text-white">
              Shelf: {item?.shelf_location || '-'} · Tag: {item?.tag_number || '-'}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Current Status</p>
            <p className="font-medium text-slate-900 dark:text-white">{statusInfo.label}</p>
          </div>
          {item?.dropoff_ref && (
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Drop-Off Reference</p>
              <p className="font-mono font-medium text-slate-900 dark:text-white">{item.dropoff_ref}</p>
            </div>
          )}
        </div>

        {office && (
          <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 p-3.5 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2">
            <Building2 className="h-4 w-4 shrink-0 text-primary-600 dark:text-primary-400 mt-0.5" />
            <div>
              <p className="font-semibold text-slate-900 dark:text-white">{office.name}</p>
              <p>{office.location} · {office.hours}</p>
            </div>
          </div>
        )}
      </Card>
    </div>
  )
}
