import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Card } from '../components/common/Card'
import { Input } from '../components/common/Input'
import { Button } from '../components/common/Button'
import { SkeletonBlock, SuccessCheckmark } from '../components/common/MotionPrimitives'
import { SceneBackground } from '../components/common/SceneBackground'
import { PhoneRequiredGate } from '../components/common/PhoneRequiredGate'
import { useAuth } from '../contexts/AuthContext'
import { api } from '../lib/api'
import { EvidenceUpload } from '../components/claims/EvidenceUpload'

const STEPS = ['Answer questions', 'Review', 'Submitted']

export default function ClaimForm() {
  const { user } = useAuth()
  const { itemId } = useParams()
  const navigate = useNavigate()
  const [step, setStep] = useState(0)
  const [questions, setQuestions] = useState([])
  const [answers, setAnswers] = useState({})
  const [evidenceFile, setEvidenceFile] = useState(null)
  const [confirmedGenuine, setConfirmedGenuine] = useState(false)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    api.get(`/items/${itemId}/questions`).then((res) => {
      if (!active) return
      if (res.success) {
        setQuestions(res.data?.questions || [])
      } else {
        setError(res.error || 'Could not load ownership verification questions.')
      }
      setLoading(false)
    })
    return () => {
      active = false
    }
  }, [itemId])

  const handleReviewStep = (e) => {
    e.preventDefault()
    if (!confirmedGenuine) {
      setError('Please confirm that this claim is genuine.')
      toast.error('Please confirm that this claim is genuine.')
      return
    }
    setError('')
    setStep(1)
  }

  const handleSubmit = async () => {
    setSubmitting(true)
    setError('')

    const formattedAnswers = questions.map((q) => ({
      question: q.question,
      answer: answers[q.id] || '',
    }))

    let uploadedEvidence = null
    if (evidenceFile) {
      try {
        
        // Actually, let's use the standard apiRequest with raw body
        const { supabase } = await import('../lib/supabase')
        const { data: sess } = await supabase.auth.getSession()
        const accessToken = sess?.session?.access_token

        const uploadRes = await fetch(`/api/uploads/claim-evidence?filename=${encodeURIComponent(evidenceFile.name)}`, {
          method: 'POST',
          headers: {
            'Content-Type': evidenceFile.type || 'application/octet-stream',
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          },
          body: evidenceFile,
        })
        const uploadJson = await uploadRes.json().catch(() => null)
        if (!uploadRes.ok || !uploadJson?.success) {
          setError(uploadJson?.error || 'Failed to upload documentary evidence.')
          toast.error(uploadJson?.error || 'Failed to upload documentary evidence.')
          setSubmitting(false)
          setStep(0)
          return
        }
        uploadedEvidence = uploadJson.data
      } catch {
        setError('Failed to upload documentary evidence.')
        toast.error('Failed to upload documentary evidence.')
        setSubmitting(false)
        setStep(0)
        return
      }
    }

    const res = await api.post('/claims', {
      itemId,
      answers: formattedAnswers,
      evidence: uploadedEvidence,
    })

    setSubmitting(false)
    if (!res.success) {
      setError(res.error || 'Failed to submit claim.')
      toast.error(res.error || 'Failed to submit claim.')
      setStep(0)
      return
    }

    toast.success('Claim submitted for verification')
    setStep(2)
  }

  return (
    <div className="relative min-h-[calc(100vh-4rem)]">
      <SceneBackground scene="quad" intensity="faint" />
      <PhoneRequiredGate userId={user?.id}>
      <div className="relative z-10 max-w-2xl mx-auto p-6 space-y-5">
        <ol className="grid grid-cols-3 gap-2 text-xs font-semibold" aria-label="Claim steps">
          {STEPS.map((label, idx) => (
            <li
              key={label}
              className={`rounded-xl border px-3 py-2 text-center transition-colors ${
                idx <= step
                  ? 'border-primary-600 bg-primary-50 text-primary-800 dark:border-primary-400 dark:bg-primary-950/60 dark:text-primary-200'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
              }`}
            >
              {idx + 1}. {label}
            </li>
          ))}
        </ol>

        <Card title="Submit Ownership Claim">
          <p className="text-xs text-[var(--text-muted)] mb-4">Item ID: {itemId}</p>
          {loading ? (
            <div className="space-y-3">
              <SkeletonBlock className="h-10 rounded-lg" />
              <SkeletonBlock className="h-10 rounded-lg" />
              <SkeletonBlock className="h-10 rounded-lg" />
            </div>
          ) : error && questions.length === 0 ? (
            <div className="space-y-4">
              <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
              <Button variant="secondary" onClick={() => navigate('/matches')}>
                ← Back to Matches
              </Button>
            </div>
          ) : step === 2 ? (
            <div className="py-6 text-center space-y-4">
              <SuccessCheckmark size={56} className="mx-auto" />
              <h2 className="font-display text-xl font-semibold text-[var(--text)]">
                Claim submitted
              </h2>
              <p className="text-sm text-[var(--text-muted)] max-w-md mx-auto">
                Campus desk staff will compare your private answers and notify you when an OTP is ready for handover.
              </p>
              <div className="flex flex-wrap justify-center gap-3 pt-2">
                <Button variant="primary" onClick={() => navigate('/my-claims')}>
                  View My Claims
                </Button>
                <Button variant="secondary" onClick={() => navigate('/browse')}>
                  Back to Browse
                </Button>
              </div>
            </div>
          ) : step === 1 ? (
            <div className="space-y-4">
              <p className="text-sm font-medium text-[var(--text)]">
                Review your answers before submitting:
              </p>
              <dl className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--muted)]/50 p-4 text-sm">
                {questions.map((q) => (
                  <div key={q.id}>
                    <dt className="text-xs text-[var(--text-muted)]">{q.question}</dt>
                    <dd className="font-medium text-[var(--text)]">{answers[q.id] || '-'}</dd>
                  </div>
                ))}
                {evidenceFile && (
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">Documentary Evidence</dt>
                    <dd className="font-medium text-[var(--text)]">{evidenceFile.name} ({(evidenceFile.size / 1024).toFixed(1)} KB)</dd>
                  </div>
                )}
              </dl>
              {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
              <div className="flex gap-3">
                <Button variant="primary" disabled={submitting} onClick={handleSubmit} className="min-h-[44px]">
                  {submitting ? 'Submitting...' : 'Confirm & Submit Claim'}
                </Button>
                <Button variant="secondary" disabled={submitting} onClick={() => setStep(0)} className="min-h-[44px]">
                  Edit Answers
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleReviewStep} className="space-y-4">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--muted)]/60 p-3.5 text-xs text-[var(--text-muted)] leading-relaxed">
                Please report honestly. False lost reports and fake claims waste volunteers&apos; time and can keep items from their real owners. All reports and claims are logged, and false ones can lead to account suspension and referral to campus authorities.
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                Answer the ownership questions provided by the finder. These private details are kept out of the public photo and description so only the real owner knows them.
              </p>
              {questions.map((q) => (
                <Input
                  key={q.id}
                  label={q.question}
                  value={answers[q.id] || ''}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder="Enter hidden identifying detail"
                  required
                />
              ))}
              <EvidenceUpload
                initialFile={evidenceFile}
                onFileSelect={(file) => setEvidenceFile(file)}
                onClear={() => setEvidenceFile(null)}
              />
              <label className="flex items-start gap-2.5 min-h-[44px] py-1 text-sm text-[var(--text)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={confirmedGenuine}
                  onChange={(e) => setConfirmedGenuine(e.target.checked)}
                  required
                  disabled={submitting}
                  className="mt-1 h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                />
                <span>I confirm this is genuine</span>
              </label>
              {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
              <div className="flex gap-3">
                <button
                  type="submit"
                  className="btn-press min-h-[44px] px-4 rounded-md bg-primary-600 text-white font-medium hover:bg-primary-700"
                >
                  Review Claim →
                </button>
                <Button variant="secondary" onClick={() => navigate(-1)} className="min-h-[44px]">
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </Card>
      </div>
      </PhoneRequiredGate>
    </div>
  )
}
