import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../components/common/Card'
import { StatusBadge } from '../components/common/StatusBadge'
import { Table } from '../components/common/Table'
import { api } from '../lib/api'

export default function MyReportsPage() {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    api.get('/items?mine=1').then((res) => {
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

  const headers = ['Title', 'Type', 'Category', 'Location', 'Status', 'Action']
  const rows = items.map((item) => ({
    Title: item.title,
    Type: <span className="uppercase text-xs font-semibold">{item.type}</span>,
    Category: item.category || '-',
    Location: item.location || '-',
    Status: <StatusBadge status={String(item.status || '').toLowerCase()} />,
    Action:
      item.type === 'lost' ? (
        <div className="flex flex-wrap items-center gap-3">
          <Link
            to={`/item/${item.id}`}
            className="text-slate-700 dark:text-slate-200 hover:text-primary-600 dark:hover:text-primary-400 hover:underline text-xs font-semibold"
          >
            View Details
          </Link>
          <Link
            to={`/matches?lostItemId=${item.id}`}
            className="text-primary-600 dark:text-primary-400 hover:underline text-xs font-semibold"
          >
            Find Matches →
          </Link>
        </div>
      ) : (
        <Link
          to={`/item/${item.id}`}
          className="text-primary-600 dark:text-primary-400 hover:underline text-xs font-semibold"
        >
          View Details
        </Link>
      ),
  }))

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-4">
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
