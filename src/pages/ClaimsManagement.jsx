import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import AdminLayout from '../components/layout/AdminLayout'
import { Button } from '../components/common/Button'
import { Card } from '../components/common/Card'
import { Input } from '../components/common/Input'
import { StatusBadge } from '../components/common/StatusBadge'
import { Table } from '../components/common/Table'
import { api } from '../lib/api'

const STATUS_OPTIONS = ['', 'pending', 'approved', 'admin_review', 'completed', 'rejected']

export default function ClaimsManagement() {
  const [claims, setClaims] = useState([])
  const [statusFilter, setStatusFilter] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [detail, setDetail] = useState(null)
  const [remarks, setRemarks] = useState('')
  const [issuedOtp, setIssuedOtp] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [revealing, setRevealing] = useState(false)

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
    Status: <StatusBadge status={String(c.claim_status || '').toLowerCase()} />,
    Created: new Date(c.created_at).toLocaleString(),
    Action: (
      <Button size="sm" variant="outline" onClick={() => openVerificationPanel(c.id)}>
        Verify
      </Button>
    ),
  }))

  const handleRevealPhoto = async () => {
    if (!selectedId || revealing) return
    setRevealing(true)
    const res = await api.post(`/admin/claims/${selectedId}/reveal-photo`, {})
    setRevealing(false)
    if (!res.success) {
      toast.error(res.error || 'Could not reveal photo to claimant.')
      return
    }
    toast.success('Photo revealed to claimant for 24 hours')
    await openVerificationPanel(selectedId, { preserveOtp: true })
  }

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Claims Management &amp; Verification</h1>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#151E30] text-slate-900 dark:text-slate-100 px-3 py-2 text-sm"
          >
          {STATUS_OPTIONS.map((s) => (
            <option key={s || 'ALL'} value={s}>
              {s || 'All Statuses'}
            </option>
          ))}
        </select>
      </div>

      {issuedOtp && (
        <Card className="border-green-300 dark:border-green-800 bg-green-50 dark:bg-green-950/30" title="One-Time Handover OTP (Shown Once)">
          <p className="text-sm text-green-900 dark:text-green-200">
            Claim <code>{issuedOtp.claimId}</code> approved. Provide this OTP to the claimant in person:
          </p>
          <p className="mt-2 text-3xl font-mono font-bold tracking-widest text-green-800 dark:text-green-300">
            {issuedOtp.otp}
          </p>
          <p className="mt-1 text-xs text-green-700 dark:text-green-400">Expires: {new Date(issuedOtp.expiresAt).toLocaleString()}</p>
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
              <p className="font-semibold text-slate-700 dark:text-slate-200">Item</p>
              <p className="text-slate-900 dark:text-slate-100">{detail.claim.item?.title} ({detail.claim.item?.category})</p>
              <p className="text-slate-500 dark:text-slate-400">
                Shelf: {detail.claim.item?.shelf_location || 'N/A'} | Tag: {detail.claim.item?.tag_number || 'N/A'}
              </p>
              <p className="mt-2 font-semibold text-slate-700 dark:text-slate-200">Claimant</p>
              <p className="text-slate-900 dark:text-slate-100">{detail.claim.claimant?.full_name} ({detail.claim.claimant?.email})</p>
              <p className="mt-2 text-slate-700 dark:text-slate-300">
                Current Status: <StatusBadge status={String(detail.claim.claim_status || '').toLowerCase()} />
              </p>
            </div>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <p className="font-semibold text-slate-700 dark:text-slate-200">
                  Private Ownership Answer Evaluation
                </p>
                {(() => {
                  const score = Number(detail.verification?.evaluation?.matchScore)
                  const hasScore = Number.isFinite(score)
                  const badgeTone = !hasScore
                    ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    : score >= 75
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                      : score >= 50
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                        : 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300'
                  return (
                    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${badgeTone}`}>
                      {hasScore ? `${score}% Match` : 'N/A'}
                    </span>
                  )
                })()}
              </div>

              {Number.isFinite(Number(detail.verification?.evaluation?.matchScore)) && (
                <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      Number(detail.verification.evaluation.matchScore) >= 75
                        ? 'bg-emerald-500'
                        : Number(detail.verification.evaluation.matchScore) >= 50
                          ? 'bg-amber-500'
                          : 'bg-red-500'
                    }`}
                    style={{
                      width: `${Math.max(0, Math.min(100, Number(detail.verification.evaluation.matchScore)))}%`,
                    }}
                  />
                </div>
              )}

              {Array.isArray(detail.verification?.evaluation?.details) &&
              detail.verification.evaluation.details.length > 0 ? (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {detail.verification.evaluation.details.map((entry, idx) => {
                    const qScore = Number.isFinite(Number(entry.score)) ? Number(entry.score) : 0
                    const formatVal = (val) => {
                      if (val === null || val === undefined || val === '') return '—'
                      if (typeof val === 'object') return JSON.stringify(val)
                      return String(val)
                    }
                    return (
                      <div
                        key={idx}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">
                            {entry.question || `Question ${idx + 1}`}
                          </span>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              entry.matched
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                                : 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300'
                            }`}
                          >
                            {qScore}% · {entry.matched ? 'Matched' : 'Mismatch'}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-slate-600 dark:text-slate-300">
                          <div>
                            <span className="text-slate-400 dark:text-slate-400">Expected: </span>
                            <span className="font-medium text-slate-800 dark:text-slate-200 break-words">
                              {formatVal(entry.expected)}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400 dark:text-slate-400">Provided: </span>
                            <span className="font-medium text-slate-800 dark:text-slate-200 break-words">
                              {formatVal(entry.provided)}
                            </span>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {Array.isArray(detail.claim.answers) && detail.claim.answers.length > 0
                    ? detail.claim.answers
                        .map((a) => `${a.question || 'Answer'}: ${a.answer || '—'}`)
                        .join(' · ')
                    : 'No verification answers submitted.'}
                </p>
              )}
            </div>
          </div>

          <div className="mt-4 space-y-3">
            {detail.claim.claim_status === 'pending' && detail.claim.item?.type === 'found' && (
              <div className="rounded-xl border border-[#E7E1D8] dark:border-[#2A3038] bg-[#FAF8F5] dark:bg-[#121518] p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 text-xs">
                  <p className="font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
                    Controlled Photo Reveal
                  </p>
                  {(() => {
                    const reveal = detail.photo_reveal
                    const minScore = detail.revealMinScore ?? 50
                    const score = Number(detail.verification?.evaluation?.matchScore ?? 0)
                    if (reveal) {
                      const statusText =
                        reveal.claimant_response === 'confirmed'
                          ? 'Confirmed by claimant'
                          : reveal.claimant_response === 'denied'
                            ? 'Denied by claimant'
                            : 'Waiting for claimant response'
                      return (
                        <p className="text-[#516266] dark:text-[#9BA4AC]">
                          Status: <strong>{statusText}</strong> (expires{' '}
                          {new Date(reveal.expires_at).toLocaleString()})
                        </p>
                      )
                    }
                    if (score < minScore) {
                      return (
                        <p className="text-amber-700 dark:text-amber-300">
                          Disabled: ownership score ({score}%) is below the {minScore}% threshold.
                        </p>
                      )
                    }
                    return (
                      <p className="text-[#516266] dark:text-[#9BA4AC]">
                        Score meets {minScore}% threshold. You may reveal the original photo for 24h.
                      </p>
                    )
                  })()}
                </div>

                {!detail.photo_reveal && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={
                      revealing ||
                      Number(detail.verification?.evaluation?.matchScore ?? 0) <
                        (detail.revealMinScore ?? 50)
                    }
                    onClick={handleRevealPhoto}
                  >
                    {revealing ? 'Revealing...' : 'Reveal photo to claimant'}
                  </Button>
                )}
              </div>
            )}

            <Input
              label="Reviewer Remarks (required for rejection)"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Reason or desk verification notes"
            />
            <div className="flex flex-wrap items-center gap-3">
              {detail.claim.claim_status === 'pending' && (
                <>
                  <Button
                    disabled={
                      busy ||
                      Boolean(
                        detail.photo_reveal &&
                          detail.photo_reveal.claimant_response !== 'confirmed'
                      )
                    }
                    onClick={() => handleReview('approve')}
                  >
                    Approve &amp; Issue OTP
                  </Button>
                  <Button disabled={busy} variant="danger" onClick={() => handleReview('reject')}>
                    Reject Claim
                  </Button>
                  {detail.photo_reveal && detail.photo_reveal.claimant_response !== 'confirmed' && (
                    <span className="text-xs text-amber-700 dark:text-amber-300">
                      Approve disabled until claimant confirms the revealed photo.
                    </span>
                  )}
                </>
              )}
              {detail.claim.claim_status === 'admin_review' && (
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
    </AdminLayout>
  )
}
