import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Eye, Check, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '../components/common/Button'
import { Card } from '../components/common/Card'
import { StatusBadge } from '../components/common/StatusBadge'
import { Table } from '../components/common/Table'
import { api } from '../lib/api'

export default function ClaimStatus() {
  const [claims, setClaims] = useState([])
  const [photoUrls, setPhotoUrls] = useState({})
  const [respondingId, setRespondingId] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadMyClaims = useCallback(async () => {
    setLoading(true)
    const res = await api.get('/claims/mine')
    if (res.success) {
      const list = res.data || []
      setClaims(list)
      const activeReveals = list.filter(
        (c) =>
          c.photo_reveal &&
          c.photo_reveal.claimant_response === 'pending' &&
          new Date(c.photo_reveal.expires_at) > new Date()
      )
      for (const c of activeReveals) {
        api.get(`/items/${c.item_id}/photo-url`).then((photoRes) => {
          if (photoRes.success && photoRes.data?.url) {
            setPhotoUrls((prev) => ({ ...prev, [c.id]: photoRes.data.url }))
          }
        })
      }
    } else {
      setError(res.error || 'Failed to load your claims.')
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    loadMyClaims()
  }, [loadMyClaims])

  const handleRespondReveal = async (claimId, confirmed) => {
    if (respondingId) return
    setRespondingId(claimId)
    const res = await api.post(`/claims/${claimId}/photo-reveal/respond`, { confirmed })
    setRespondingId(null)
    if (!res.success) {
      toast.error(res.error || 'Failed to submit photo confirmation.')
      return
    }
    toast.success(confirmed ? 'Confirmed item photo!' : 'Marked photo as not yours.')
    loadMyClaims()
  }

  const pendingReveals = claims.filter(
    (c) =>
      c.photo_reveal &&
      c.photo_reveal.claimant_response === 'pending' &&
      new Date(c.photo_reveal.expires_at) > new Date()
  )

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

      {pendingReveals.map((c) => (
        <Card key={`reveal-${c.id}`} className="border-primary-400 dark:border-primary-700 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Eye className="h-4 w-4 text-primary-600 dark:text-primary-400" />
              <h2 className="font-display text-lg font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
                Photo ready to review — {c.item?.title || 'Found Item'}
              </h2>
            </div>
            <span className="text-xs text-[#516266] dark:text-[#9BA4AC]">
              Expires {new Date(c.photo_reveal.expires_at).toLocaleString()}
            </span>
          </div>

          {photoUrls[c.id] ? (
            <img
              src={photoUrls[c.id]}
              alt={c.item?.title || 'Revealed item'}
              className="max-h-72 w-full rounded-xl object-contain bg-[#FAF8F5] dark:bg-[#121518] border border-[#E7E1D8] dark:border-[#2A3038]"
            />
          ) : (
            <p className="text-xs text-[#516266] dark:text-[#9BA4AC]">
              Loading temporary 60s signed photo...
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              size="sm"
              disabled={respondingId === c.id}
              onClick={() => handleRespondReveal(c.id, true)}
              className="gap-1.5 bg-emerald-600 hover:bg-emerald-700"
            >
              <Check className="h-4 w-4" />
              Yes, this is mine
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={respondingId === c.id}
              onClick={() => handleRespondReveal(c.id, false)}
              className="gap-1.5"
            >
              <X className="h-4 w-4" />
              Not mine
            </Button>
          </div>
        </Card>
      ))}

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
