import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Card } from '../components/common/Card'
import { Input } from '../components/common/Input'
import { Button } from '../components/common/Button'
import { api } from '../lib/api'

export default function ClaimForm() {
  const { itemId } = useParams()
  const navigate = useNavigate()
  const [questions, setQuestions] = useState([])
  const [answers, setAnswers] = useState({})
  const [proofUrl, setProofUrl] = useState('')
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

  const handleSubmit = async (e) => {
    e.preventDefault()
    setSubmitting(true)
    setError('')

    const formattedAnswers = questions.map((q) => ({
      question: q.question,
      answer: answers[q.id] || '',
    }))

    const res = await api.post('/claims', {
      itemId,
      answers: formattedAnswers,
      proofUrl: proofUrl.trim() || null,
    })

    setSubmitting(false)
    if (!res.success) {
      setError(res.error || 'Failed to submit claim.')
      toast.error(res.error || 'Failed to submit claim.')
      return
    }

    toast.success('Claim submitted for verification')
    navigate('/my-claims')
  }

  return (
    <div className="max-w-2xl mx-auto p-6">
      <Card title={`Submit Ownership Claim`}>
        <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">Item ID: {itemId}</p>
        {loading ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">Loading verification questions...</p>
        ) : error && questions.length === 0 ? (
          <div className="space-y-4">
            <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
            <Button variant="secondary" onClick={() => navigate('/matches')}>
              ← Back to Matches
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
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
            <Input
              label="Documentary Proof URL (optional)"
              value={proofUrl}
              onChange={(e) => setProofUrl(e.target.value)}
              placeholder="https://..."
            />
            {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
            <div className="flex gap-3">
              <button
                type="submit"
                disabled={submitting}
                className="h-10 px-4 rounded-md bg-primary-600 text-white font-medium hover:bg-primary-700 disabled:opacity-50"
              >
                {submitting ? 'Submitting...' : 'Submit Claim'}
              </button>
              <Button variant="secondary" onClick={() => navigate(-1)}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  )
}
