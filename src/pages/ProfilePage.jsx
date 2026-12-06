import { useEffect, useState } from 'react'
import { Moon, Phone, Sun } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '../components/common/Button'
import { Card } from '../components/common/Card'
import { Input } from '../components/common/Input'
import { useAuth } from '../contexts/AuthContext'
import { useTheme } from '../contexts/ThemeContext'
import { api } from '../lib/api'
import { normalizeIndianMobile, PHONE_HELPER_TEXT } from '../utils/phone.js'

export default function ProfilePage() {
  const { user, profile, role, signOut } = useAuth()
  const { isDark, toggleTheme } = useTheme()
  const [phone, setPhone] = useState('')
  const [loadingPhone, setLoadingPhone] = useState(true)
  const [savingPhone, setSavingPhone] = useState(false)
  const [phoneError, setPhoneError] = useState('')

  useEffect(() => {
    let active = true
    api
      .get('/profile/contact')
      .then((res) => {
        if (!active) return
        if (res?.success && res.data?.phone) {
          setPhone(res.data.phone)
        }
        setLoadingPhone(false)
      })
      .catch(() => {
        if (active) setLoadingPhone(false)
      })
    return () => {
      active = false
    }
  }, [user?.id])

  const handleSavePhone = async (e) => {
    e.preventDefault()
    const norm = normalizeIndianMobile(phone)
    if (!norm) {
      setPhoneError('Enter a valid Indian mobile number (10 digits starting 6-9, optional +91).')
      return
    }
    setSavingPhone(true)
    setPhoneError('')
    const res = await api.put('/profile/contact', { phone: norm })
    setSavingPhone(false)
    if (!res?.success) {
      setPhoneError(res?.error || 'Could not update phone number.')
      return
    }
    setPhone(res.data.phone)
    toast.success('Phone number updated')
  }

  return (
    <div className="max-w-2xl mx-auto p-6 space-y-6">
      <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Profile &amp; Preferences</h1>
      <Card title="Account Details">
        <div className="space-y-3 text-sm">
          <div>
            <span className="text-slate-500 dark:text-slate-400">Full Name: </span>
            <span className="font-medium text-slate-900 dark:text-white">
              {profile?.full_name || user?.user_metadata?.full_name || '-'}
            </span>
          </div>
          <div>
            <span className="text-slate-500 dark:text-slate-400">Email: </span>
            <span className="font-medium text-slate-900 dark:text-white">{user?.email || '-'}</span>
          </div>
          <div>
            <span className="text-slate-500 dark:text-slate-400">Student / Staff ID: </span>
            <span className="font-medium text-slate-900 dark:text-white">
              {profile?.student_id || user?.user_metadata?.student_id || '-'}
            </span>
          </div>
          <div>
            <span className="text-slate-500 dark:text-slate-400">Role: </span>
            <span className="inline-block rounded bg-primary-100 dark:bg-primary-900/50 px-2 py-0.5 text-xs font-semibold uppercase text-primary-700 dark:text-primary-300">
              {role || 'member'}
            </span>
          </div>
        </div>
      </Card>

      <Card title="My Phone Number">
        <form onSubmit={handleSavePhone} className="space-y-3">
          <div className="flex items-start gap-2 text-xs text-[var(--text-muted)]">
            <Phone className="h-4 w-4 shrink-0 mt-0.5 text-primary-600 dark:text-primary-400" />
            <p>{PHONE_HELPER_TEXT}</p>
          </div>
          {loadingPhone ? (
            <p className="text-sm text-[var(--text-muted)]">Loading phone number...</p>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="flex-1">
                <Input
                  label="Mobile Number"
                  type="tel"
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value)
                    if (phoneError) setPhoneError('')
                  }}
                  placeholder="+91 9876543210"
                  error={phoneError}
                />
              </div>
              <Button type="submit" disabled={savingPhone}>
                {savingPhone ? 'Saving...' : 'Save Phone'}
              </Button>
            </div>
          )}
        </form>
      </Card>

      <Card title="Appearance">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-white">Theme Mode</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Currently using {isDark ? 'Dark' : 'Light'} mode (saved in localStorage).
            </p>
          </div>
          <Button variant="outline" onClick={toggleTheme}>
            {isDark ? <Sun className="h-4 w-4 mr-2" /> : <Moon className="h-4 w-4 mr-2" />}
            Switch to {isDark ? 'Light' : 'Dark'}
          </Button>
        </div>
      </Card>

      <div>
        <Button variant="danger" onClick={() => signOut()}>
          Sign Out
        </Button>
      </div>
    </div>
  )
}
