import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '../components/common/Button'
import { Card } from '../components/common/Card'
import { Input } from '../components/common/Input'
import { useAuth } from '../contexts/AuthContext'

export default function LoginPage() {
  const { user, role, signIn, signOut } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      await signIn(email.trim(), password)
      toast.success('Signed in')
      navigate('/matches')
    } catch (err) {
      toast.error(err?.message || 'Sign in failed')
    } finally {
      setBusy(false)
    }
  }

  if (user) {
    return (
      <div className="max-w-md mx-auto p-6">
        <Card title="Signed In">
          <p className="text-sm text-slate-600 mb-1">Active account: {user.email}</p>
          <p className="text-sm text-slate-600 mb-4">
            Role: <span className="font-semibold text-slate-900">{role || 'MEMBER'}</span>
          </p>
          <div className="flex flex-wrap gap-3">
            <Link
              to={role === 'ADMIN' ? '/admin' : role === 'CUSTODIAN' ? '/custodian/handover' : '/matches'}
              className="px-4 py-2 rounded-md bg-primary-600 text-white text-sm font-medium hover:bg-primary-700"
            >
              Continue →
            </Link>
            <Button
              variant="danger"
              onClick={async () => {
                await signOut()
                toast.success('Signed out')
              }}
            >
              Sign Out
            </Button>
          </div>
        </Card>
      </div>
    )
  }

  return (
    <div className="max-w-md mx-auto p-6">
      <Card title="Sign In (Find My Item)">
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="Email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="user@campus.edu"
            required
          />
          <Input
            label="Password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            required
          />
          <button
            type="submit"
            disabled={busy}
            className="w-full h-10 px-4 rounded-md bg-primary-600 text-white font-medium hover:bg-primary-700 disabled:opacity-50"
          >
            {busy ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
      </Card>
    </div>
  )
}
