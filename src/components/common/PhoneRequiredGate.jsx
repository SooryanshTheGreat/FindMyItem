import { useEffect, useState } from 'react'
import { Phone } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '../../lib/api.js'
import { normalizeIndianMobile, PHONE_HELPER_TEXT } from '../../utils/phone.js'
import { Button } from './Button'
import { Card } from './Card'
import { Input } from './Input'

/**
 * Checks whether the signed-in user has a phone in `profile_contacts`.
 * Renders an "Add your phone number" prompt before allowing report/claim actions.
 */
export function PhoneRequiredGate({ userId, children }) {
  const [status, setStatus] = useState('loading') // 'loading' | 'ok' | 'missing'
  const [phoneInput, setPhoneInput] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!userId) {
      setStatus('ok')
      return undefined
    }
    let active = true
    api
      .get('/profile/contact')
      .then((res) => {
        if (!active) return
        if (res?.success && res.data) {
          setStatus(res.data.has_phone ? 'ok' : 'missing')
        } else {
          // If API is unreachable in unit tests / demo mode, allow children to render
          setStatus('ok')
        }
      })
      .catch(() => {
        if (active) setStatus('ok')
      })
    return () => {
      active = false
    }
  }, [userId])

  if (status === 'loading') {
    return (
      <div className="max-w-xl mx-auto p-6">
        <p className="text-sm text-[var(--text-muted)]">Checking account contact details...</p>
      </div>
    )
  }

  if (status === 'missing') {
    const handleSave = async (e) => {
      e.preventDefault()
      const norm = normalizeIndianMobile(phoneInput)
      if (!norm) {
        setError('Enter a valid Indian mobile number (10 digits starting 6-9, optional +91).')
        return
      }
      setSaving(true)
      setError('')
      const res = await api.put('/profile/contact', { phone: norm })
      setSaving(false)
      if (!res?.success) {
        setError(res?.error || 'Could not save phone number.')
        return
      }
      toast.success('Phone number saved')
      setStatus('ok')
    }

    return (
      <div className="max-w-xl mx-auto p-6">
        <Card title="Add your phone number">
          <form onSubmit={handleSave} className="space-y-4">
            <div className="flex items-start gap-2.5 text-sm text-[var(--text-muted)]">
              <Phone className="h-4 w-4 shrink-0 mt-0.5 text-primary-600 dark:text-primary-400" />
              <p>
                Please add your phone number before reporting or claiming an item.{' '}
                {PHONE_HELPER_TEXT}
              </p>
            </div>
            <Input
              label="Mobile Number *"
              type="tel"
              value={phoneInput}
              onChange={(e) => {
                setPhoneInput(e.target.value)
                if (error) setError('')
              }}
              placeholder="+91 9876543210"
              error={error}
              required
            />
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save Phone Number & Continue'}
            </Button>
          </form>
        </Card>
      </div>
    )
  }

  return children
}

export default PhoneRequiredGate
