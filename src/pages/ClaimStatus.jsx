import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../components/common/Card'
import { StatusBadge } from '../components/common/StatusBadge'
import { Table } from '../components/common/Table'
import { api } from '../lib/api'

export default function ClaimStatus() {
  const [claims, setClaims] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    api.get('/claims/mine').then((res) => {
      if (!active) return
      if (res.success) {
        setClaims(res.data || [])
      } else {
        setError(res.error || 'Failed to load your claims.')
      }
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [])

  const headers = ['Claim ID', 'Item', 'Category', 'Status', 'Remarks', 'Submitted']
  const rows = claims.map((c) => ({
    'Claim ID': c.id.slice(0, 8),
    Item: c.item?.title || c.item_id,
    Category: c.item?.category || '-',
    Status: <StatusBadge status={c.status.toLowerCase()} />,
    Remarks: c.admin_remarks || '-',
    Submitted: new Date(c.created_at).toLocaleString(),
  }))

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-4">
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold text-slate-900">My Claims</h1>
        <Link to="/matches" className="text-primary-600 hover:underline text-sm font-medium">
          View Possible Matches →
        </Link>
      </div>
      <Card>
        {loading ? (
          <p className="text-sm text-slate-500">Loading claims...</p>
        ) : error ? (
          <p className="text-sm text-red-600">{error}</p>
        ) : claims.length === 0 ? (
          <p className="text-sm text-slate-500">You have not submitted any claims yet.</p>
        ) : (
          <Table headers={headers} rows={rows} />
        )}
      </Card>
    </div>
  )
}
