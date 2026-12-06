import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../components/common/Card'
import { StatusBadge } from '../components/common/StatusBadge'
import { Table } from '../components/common/Table'
import { api } from '../lib/api'
import { formatDate } from '../utils'

export default function MyReportsPage() {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    api.get('/my-reports').then((res) => {
      if (!active) return
      if (res.success) {
        setItems(res.data || [])
      } else {
        setError(res.error || 'Failed to load your reports.')
      }
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [])

  const headers = ['Title', 'Type', 'Status & Reference', 'Karma Earned', 'Action']
  const rows = items.map((item) => {
    const st = String(item.status || 'reported').toLowerCase()
    const isFound = String(item.type || '').toLowerCase() === 'found'
    const isAwaiting = isFound && st === 'reported'
    const karmaTotal = Number(item.karma?.total || 0)

    return {
      Title: (
        <div>
          <p className="font-medium text-slate-900 dark:text-white">{item.title}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {item.category || '-'} · {item.location || '-'}
          </p>
        </div>
      ),
      Type: <span className="uppercase text-xs font-semibold">{item.type}</span>,
      'Status & Reference': (
        <div className="space-y-1">
          <StatusBadge status={isAwaiting ? 'awaiting_dropoff' : st} />
          {isAwaiting && item.dropoff_ref && (
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Ref: <span className="font-mono font-semibold">{item.dropoff_ref}</span>
              {item.dropoff_deadline ? ` · Deliver by ${formatDate(item.dropoff_deadline)}` : ''}
            </p>
          )}
          {item.receipt_id && (
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Receipt:{' '}
              <Link
                to={`/receipt/${item.receipt_id}`}
                className="font-mono font-semibold text-primary-600 dark:text-primary-400 hover:underline"
              >
                {item.receipt_id}
              </Link>
            </p>
          )}
        </div>
      ),
      'Karma Earned': isFound ? (
        <div className="text-xs">
          <p className="font-semibold text-slate-900 dark:text-white">+{karmaTotal} pts</p>
          {karmaTotal > 0 && (
            <p className="text-slate-500 dark:text-slate-400">
              {item.karma?.officeReceipt ? `${item.karma.officeReceipt} for delivering to the desk` : ''}
              {item.karma?.officeReceipt && item.karma?.handoverVerified ? ', ' : ''}
              {item.karma?.handoverVerified ? `${item.karma.handoverVerified} when the owner collected` : ''}
            </p>
          )}
        </div>
      ) : (
        <span className="text-xs text-slate-400">-</span>
      ),
      Action: (
        <div className="flex flex-wrap items-center gap-3">
          <Link
            to={`/item/${item.id}`}
            className="text-slate-700 dark:text-slate-200 hover:text-primary-600 dark:hover:text-primary-400 hover:underline text-xs font-semibold"
          >
            View Details
          </Link>
          {item.type === 'lost' && (
            <Link
              to={`/matches?lostItemId=${item.id}`}
              className="text-primary-600 dark:text-primary-400 hover:underline text-xs font-semibold"
            >
              Find Matches →
            </Link>
          )}
          {item.receipt_id && (
            <Link
              to={`/receipt/${item.receipt_id}`}
              className="text-primary-600 dark:text-primary-400 hover:underline text-xs font-semibold"
            >
              Receipt →
            </Link>
          )}
        </div>
      ),
    }
  })

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-4">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">My Reports</h1>
        <div className="flex gap-2">
          <Link
            to="/report-lost"
            className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-primary-700"
          >
            Report Lost
          </Link>
          <Link
            to="/report-found"
            className="rounded-lg bg-accent-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-600"
          >
            Report Found
          </Link>
        </div>
      </div>

      <Card>
        {loading ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">Loading your reports...</p>
        ) : error ? (
          <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">You have not reported any items yet.</p>
        ) : (
          <Table headers={headers} rows={rows} />
        )}
      </Card>
    </div>
  )
}
