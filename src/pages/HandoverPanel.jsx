import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Card } from '../components/common/Card'
import { Input } from '../components/common/Input'
import { ConfettiBurst, SuccessCheckmark } from '../components/common/MotionPrimitives'
import { api } from '../lib/api'

export default function HandoverPanel() {
  const [searchParams] = useSearchParams()
  const [claimId, setClaimId] = useState(searchParams.get('claimId') || '')
  const [otp, setOtp] = useState('')
  const [idVerified, setIdVerified] = useState(true)
  const [remarks, setRemarks] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)

  const handleVerify = async (e) => {
    e.preventDefault()
    setBusy(true)
    setResult(null)
    const res = await api.post('/handover/verify', {
      claimId: claimId.trim(),
      otp: otp.trim(),
      idVerified,
      remarks: remarks.trim(),
    })
    setBusy(false)
    setResult(res)
    if (res.success) {
      toast.success('Handover verified! Item marked RETURNED.')
    } else {
      toast.error(res.error || 'OTP verification failed')
    }
  }

  return (
    <div className="max-w-xl mx-auto p-6 space-y-4">
      <ConfettiBurst active={Boolean(result?.success)} />
      <Card title="Custodian In-Person Handover Verification">
        <form onSubmit={handleVerify} className="space-y-4">
          <Input
            label="Approved Claim UUID"
            value={claimId}
            onChange={(e) => setClaimId(e.target.value)}
            placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
            required
          />
          <Input
            label="6-Digit Handover OTP"
            value={otp}
            onChange={(e) => setOtp(e.target.value)}
            placeholder="123456"
            required
          />
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={idVerified}
              onChange={(e) => setIdVerified(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-700 text-primary-600 focus:ring-primary-500"
            />
            Physical college/government ID verified against claimant profile
          </label>
          <Input
            label="Desk Notes (optional)"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Checked college ID #..."
          />
          <button
            type="submit"
            disabled={busy}
            className="btn-press w-full min-h-[44px] py-2.5 px-4 rounded-md bg-primary-600 text-white font-medium hover:bg-primary-700 disabled:opacity-50"
          >
            {busy ? 'Verifying OTP...' : 'Verify OTP & Complete Handover'}
          </button>
        </form>
      </Card>

      {result && (
        <Card title={result.success ? 'Handover Complete' : 'Verification Failed'}>
          {result.success ? (
            <div className="flex items-start gap-3 text-sm text-emerald-800 dark:text-emerald-300">
              <SuccessCheckmark size={40} className="shrink-0" />
              <div className="space-y-1">
                <p className="font-semibold">Handover verified and item marked as returned.</p>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Item: {result.data?.item?.title || '-'} · Claim status: {result.data?.claim?.claim_status || 'completed'} · Item status: {result.data?.item?.status || 'returned'}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-red-600 dark:text-red-400">{result.error || 'OTP verification failed.'}</p>
          )}
        </Card>
      )}
    </div>
  )
}
