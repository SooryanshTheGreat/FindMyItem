import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import AdminLayout from '../components/layout/AdminLayout'
import { Button } from '../components/common/Button'
import { Card } from '../components/common/Card'
import { Input } from '../components/common/Input'
import { SuccessCheckmark } from '../components/common/MotionPrimitives'
import { StatusBadge } from '../components/common/StatusBadge'
import { Table } from '../components/common/Table'
import { formatReporterText } from '../components/items/ReporterLine'
import { api } from '../lib/api'
import { FileText, Eye, Loader2 } from 'lucide-react'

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
  const [listError, setListError] = useState(null)
  
  const [loadingEvidence, setLoadingEvidence] = useState(false)

  const loadClaims = useCallback(async () => {
    setLoading(true)
    setListError(null)
    const query = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : ''
    const res = await api.get(`/admin/claims${query}`)
    if (res.success) {
      setClaims(res.data || [])
    } else {
      const errMsg = res.error || 'Failed to load claims'
      setListError(errMsg)
      toast.error(errMsg)
    }
    setLoading(false)
  }, [statusFilter])

  useEffect(() => {
    loadClaims()
  }, [loadClaims])

    const fetchEvidenceUrl = async (path) => {
    if (!path) return
    setLoadingEvidence(true)
    const res = await api.get(`/admin/evidence-url?path=${encodeURIComponent(path)}`)
    setLoadingEvidence(false)
    if (res.success) {
      window.open(res.data.signedUrl, '_blank')
    } else {
      toast.error('Failed to load evidence URL')
    }
  }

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
    setDetail((prev) =>
      prev && prev.claim
        ? {
            ...prev,
            claim: {
              ...prev.claim,
              claim_status: action === 'approve' ? 'approved' : 'rejected',
            },
          }
        : prev
    )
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
    Item: (
      <div>
        <div className="font-medium">{c.item?.title || c.item_id}</div>
        {c.item && (
          <div className="text-xs text-[var(--text-muted)]">
            {formatReporterText(c.item, { isStaff: true })}
          </div>
        )}
      </div>
    ),
    Claimant: (
      <div className="flex flex-wrap items-center gap-2">
        <span>{c.claimant?.full_name || c.claimant?.email || c.claimant_id}</span>
        {(c.claimant_rejected_30d || 0) >= 3 && (
          <span className="inline-flex items-center rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300 px-2 py-0.5 text-[11px] font-semibold">
            3+ rejected claims in 30 days
          </span>
        )}
      </div>
    ),
    Status: <StatusBadge status={String(c.claim_status || '').toLowerCase()} />,
    Created: new Date(c.created_at).toLocaleString(),
    Action: (
      <Button size="sm" variant="outline" onClick={() => openVerificationPanel(c.id)}>
        Verify
      </Button>
    ),
  }))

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
          <div className="flex items-center gap-3 mb-2">
            <SuccessCheckmark size={36} />
            <p className="text-sm text-green-900 dark:text-green-200">
              Claim <code>{issuedOtp.claimId}</code> approved. Provide this OTP to the claimant in person:
            </p>
          </div>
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
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {detail.verification.evaluation.details.map((entry, idx) => {
                    const qScore = Number.isFinite(Number(entry.score)) ? Number(entry.score) : 0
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
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 italic">
                          Raw answers hidden for security. Evaluate based on match score and documentary evidence.
                        </p>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No structured verification answers available.
                </p>
              )}

              {detail.claim.documentary_evidence_url && (
                <div className="mt-4 p-3 rounded-lg border border-primary-100 dark:border-primary-900/30 bg-primary-50/30 dark:bg-primary-950/10 space-y-2">
                  <p className="font-semibold text-xs text-primary-900 dark:text-primary-300 flex items-center gap-1.5">
                    <FileText className="h-3.5 w-3.5" />
                    Documentary Evidence
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {detail.claim.documentary_evidence_filename || 'evidence_file'}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        {detail.claim.documentary_evidence_mime_type} • {(Number(detail.claim.documentary_evidence_size || 0) / 1024).toFixed(1)} KB
                      </p>
                    </div>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={loadingEvidence}
                      onClick={() => fetchEvidenceUrl(detail.claim.documentary_evidence_url)}
                      className="shrink-0 gap-1.5"
                    >
                      {loadingEvidence ? <Loader2 className="h-3 w-3 animate-spin" /> : <Eye className="h-3 w-3" />}
                      View
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 space-y-3">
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
                    disabled={busy}
                    onClick={() => handleReview('approve')}
                  >
                    Approve &amp; Issue OTP
                  </Button>
                  <Button disabled={busy} variant="danger" onClick={() => handleReview('reject')}>
                    Reject Claim
                  </Button>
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
          <p className="text-sm text-[var(--text-muted)]">Loading claims...</p>
        ) : listError ? (
          <div className="space-y-3 text-sm">
            <p className="text-red-600 dark:text-red-400">{listError}</p>
            <Button size="sm" variant="outline" onClick={loadClaims}>
              Retry
            </Button>
          </div>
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
