import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '../components/common/Button'
import { Card } from '../components/common/Card'
import { Input } from '../components/common/Input'
import { StatusBadge } from '../components/common/StatusBadge'
import { Table } from '../components/common/Table'
import { api } from '../lib/api'

const STATUS_OPTIONS = ['', 'PENDING', 'APPROVED', 'ADMIN_REVIEW', 'COMPLETED', 'REJECTED']

export default function ClaimsManagement() {
  const [claims, setClaims] = useState([])
  const [statusFilter, setStatusFilter] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [detail, setDetail] = useState(null)
  const [remarks, setRemarks] = useState('')
  const [issuedOtp, setIssuedOtp] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)

  const loadClaims = useCallback(async () => {
    setLoading(true)
    const query = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : ''
    const res = await api.get(`/admin/claims${query}`)
    if (res.success) {
      setClaims(res.data || [])
    } else {
      toast.error(res.error || 'Failed to load claims')
    }
    setLoading(false)
  }, [statusFilter])

  useEffect(() => {
    loadClaims()
  }, [loadClaims])

  const openVerificationPanel = async (claimId, { preserveOtp = false } = {}) => {
    setSelectedId(claimId)
    if (!preserveOtp) setIssuedOtp(null)
    setRemarks('')
    const res = await api.get(`/admin/claims/${claimId}`)
    if (res.success) {
      setDetail(res.data)
    } else {
      toast.error(res.error || 'Failed to load claim details')
    }
  }

  const handleReview = async (action) => {
    if (!selectedId) return
    if (action === 'reject' && !remarks.trim()) {
      toast.error('Remarks are required when rejecting a claim.')
      return
    }
    setBusy(true)
    const res = await api.post(`/admin/claims/${selectedId}/review`, { action, remarks })
    setBusy(false)
    if (!res.success) {
      toast.error(res.error || 'Review failed')
      return
    }
    if (action === 'approve' && res.data?.handover?.otp) {
      setIssuedOtp({
        claimId: selectedId,
        otp: res.data.handover.otp,
        expiresAt: res.data.handover.expiresAt,
      })
      toast.success('Claim approved! Read the OTP below to the claimant.')
    } else {
      setIssuedOtp(null)
      toast.success(`Claim ${action}ed`)
    }
    await loadClaims()
    await openVerificationPanel(selectedId, { preserveOtp: action === 'approve' })
  }

  const handleResolveAdminReview = async (action) => {
    if (!selectedId) return
    if (action === 'REJECT_AND_RELEASE' && !remarks.trim()) {
      toast.error('Remarks are required for REJECT_AND_RELEASE.')
      return
    }
    setBusy(true)
    const res = await api.post(`/admin/claims/${selectedId}/resolve`, { action, remarks })
    setBusy(false)
    if (!res.success) {
      toast.error(res.error || 'Failed to resolve ADMIN_REVIEW')
      return
    }
    if (action === 'REISSUE_OTP' && res.data?.handover?.otp) {
      setIssuedOtp({
        claimId: selectedId,
        otp: res.data.handover.otp,
        expiresAt: res.data.handover.expiresAt,
      })
      toast.success('ADMIN_REVIEW cleared and new OTP issued')
    } else {
      setIssuedOtp(null)
      toast.success('Claim rejected and item released back to IN_STOCK')
    }
    await loadClaims()
    await openVerificationPanel(selectedId, { preserveOtp: action === 'REISSUE_OTP' })
  }

  const headers = ['ID', 'Item', 'Claimant', 'Status', 'Created', 'Action']
  const rows = claims.map((c) => ({
    ID: c.id.slice(0, 8),
    Item: c.item?.title || c.item_id,
    Claimant: c.claimant?.full_name || c.claimant?.email || c.claimant_id,
    Status: <StatusBadge status={c.status.toLowerCase()} />,
    Created: new Date(c.created_at).toLocaleString(),
    Action: (
      <Button size="sm" variant="outline" onClick={() => openVerificationPanel(c.id)}>
        Verify
      </Button>
    ),
  }))

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-slate-900">Claims Management & Verification</h1>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          {STATUS_OPTIONS.map((s) => (
            <option key={s || 'ALL'} value={s}>
              {s || 'All Statuses'}
            </option>
          ))}
        </select>
      </div>

      {issuedOtp && (
        <Card className="border-green-300 bg-green-50" title="One-Time Handover OTP (Shown Once)">
          <p className="text-sm text-green-900">
            Claim <code>{issuedOtp.claimId}</code> approved. Provide this OTP to the claimant in person:
          </p>
          <p className="mt-2 text-3xl font-mono font-bold tracking-widest text-green-800">
            {issuedOtp.otp}
          </p>
          <p className="mt-1 text-xs text-green-700">Expires: {new Date(issuedOtp.expiresAt).toLocaleString()}</p>
          <div className="mt-3">
            <Link
              to={`/custodian/handover?claimId=${encodeURIComponent(issuedOtp.claimId)}`}
              className="inline-block px-3 py-1.5 rounded bg-green-700 text-white text-xs font-medium hover:bg-green-800"
            >
              Go to Custodian Handover →
            </Link>
          </div>
        </Card>
      )}

      {detail?.claim && (
        <Card title={`Verification Panel — Claim ${detail.claim.id}`}>
          <div className="grid md:grid-cols-2 gap-4 text-sm">
            <div>
              <p className="font-semibold text-slate-700">Item</p>
              <p>{detail.claim.item?.title} ({detail.claim.item?.category})</p>
              <p className="text-slate-500">
                Shelf: {detail.claim.item?.shelf_location || 'N/A'} | Tag: {detail.claim.item?.tag_number || 'N/A'}
              </p>
              <p className="mt-2 font-semibold text-slate-700">Claimant</p>
              <p>{detail.claim.claimant?.full_name} ({detail.claim.claimant?.email})</p>
              <p className="mt-2">
                Current Status: <StatusBadge status={detail.claim.status.toLowerCase()} />
              </p>
            </div>
            <div>
              <p className="font-semibold text-slate-700">Private Ownership Answer Evaluation</p>
              <p className="text-slate-600 mb-2">
                Match Score: <strong>{detail.verification?.evaluation?.matchScore ?? 'N/A'}%</strong>
              </p>
              <pre className="rounded bg-slate-100 p-2 text-xs overflow-x-auto max-h-40">
                {JSON.stringify(
                  detail.verification?.evaluation?.details || detail.claim.answers,
                  null,
                  2
                )}
              </pre>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            <Input
              label="Reviewer Remarks (required for rejection)"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Reason or desk verification notes"
            />
            <div className="flex flex-wrap gap-3">
              {detail.claim.status === 'PENDING' && (
                <>
                  <Button disabled={busy} onClick={() => handleReview('approve')}>
                    Approve & Issue OTP
                  </Button>
                  <Button disabled={busy} variant="danger" onClick={() => handleReview('reject')}>
                    Reject Claim
                  </Button>
                </>
              )}
              {detail.claim.status === 'ADMIN_REVIEW' && (
                <>
                  <Button disabled={busy} onClick={() => handleResolveAdminReview('REISSUE_OTP')}>
                    Admin: Reissue OTP
                  </Button>
                  <Button
                    disabled={busy}
                    variant="danger"
                    onClick={() => handleResolveAdminReview('REJECT_AND_RELEASE')}
                  >
                    Admin: Reject & Release Item
                  </Button>
                </>
              )}
            </div>
          </div>
        </Card>
      )}

      <Card>
        {loading ? (
          <p className="text-sm text-slate-500">Loading claims...</p>
        ) : claims.length === 0 ? (
          <p className="text-sm text-slate-500">No claims match the current filter.</p>
        ) : (
          <Table headers={headers} rows={rows} />
        )}
      </Card>
    </div>
  )
}
