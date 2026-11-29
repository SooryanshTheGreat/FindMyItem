import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Card } from '../components/common/Card'
import { Input } from '../components/common/Input'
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
            className="w-full h-10 px-4 rounded-md bg-primary-600 text-white font-medium hover:bg-primary-700 disabled:opacity-50"
          >
            {busy ? 'Verifying OTP...' : 'Verify OTP & Complete Handover'}
          </button>
        </form>
      </Card>

      {result && (
        <Card title={result.success ? 'Handover Complete' : 'Verification Failed'}>
          <pre className="text-xs bg-slate-100 dark:bg-slate-900/70 text-slate-800 dark:text-slate-200 p-3 rounded border border-slate-200 dark:border-slate-800 overflow-x-auto">
            {JSON.stringify(result, null, 2)}
          </pre>
        </Card>
      )}
    </div>
  )
}
