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
    Status: <StatusBadge status={String(c.claim_status || '').toLowerCase()} />,
    Remarks: c.admin_remarks || '-',
    Submitted: new Date(c.created_at).toLocaleString(),
  }))

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-5 animate-fade-up">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
            My Claims
          </h1>
          <p className="text-sm text-[#516266] dark:text-[#9BA4AC]">
            Track where each ownership claim stands before desk handover.
          </p>
        </div>
        <Link to="/matches" className="text-primary-600 dark:text-primary-400 hover:underline text-sm font-semibold">
          View Possible Matches →
        </Link>
      </div>
      <div className="rounded-2xl border border-[#E7E1D8] dark:border-[#2A3038] bg-white dark:bg-[#1A1E23] p-4">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#516266] dark:text-[#9BA4AC] mb-2">
          Claim Lifecycle Stages
        </p>
        <div className="flex flex-wrap items-center gap-2 text-xs text-[#132A2E] dark:text-[#F3EFEA]">
          {['1. Submitted', '2. Hidden Detail Check', '3. Admin Review', '4. Approved / OTP', '5. Returned'].map(
            (stage) => (
              <span
                key={stage}
                className="rounded-full bg-[#F2EDE4] dark:bg-[#22272E] px-3 py-1 font-medium"
              >
                {stage}
              </span>
            )
          )}
        </div>
      </div>
      <Card>
        {loading ? (
          <p className="text-sm text-[#516266] dark:text-[#9BA4AC]">Loading claims...</p>
        ) : error ? (
          <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
        ) : claims.length === 0 ? (
          <p className="text-sm text-[#516266] dark:text-[#9BA4AC]">You have not submitted any claims yet.</p>
        ) : (
          <Table headers={headers} rows={rows} />
        )}
      </Card>
    </div>
  )
}
