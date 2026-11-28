import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '../components/common/Button'
import { Card } from '../components/common/Card'
import { Input } from '../components/common/Input'
import { useAuth } from '../contexts/AuthContext'
import { normalizeRole } from '../utils/dbContract.js'

/**
 * LoginPage — sign in AND create account.
 *
 * `/login` opens in sign-in mode; `/register` opens the same screen in
 * sign-up mode (`initialMode="register"`). Sign-up goes through
 * `AuthContext.signUp` -> `authService.signUp`, which relies on the
 * `handle_new_user` database trigger to create the profile with role
 * 'member'. When the Supabase project has "Confirm email" enabled no session
 * is returned, so the screen tells the user to confirm their address instead
 * of silently doing nothing.
 */
export default function LoginPage({ initialMode = 'signin' }) {
  const { user, role, signIn, signUp, signOut } = useAuth()
  const navigate = useNavigate()
  const [mode, setMode] = useState(initialMode)
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)

  const isSignUp = mode === 'register'

  const handleSubmit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setNotice(null)
    try {
      if (isSignUp) {
        if (password.length < 6) {
          throw new Error('Password must be at least 6 characters.')
        }
        const result = await signUp(email.trim(), password, fullName.trim())
        if (result?.session) {
          toast.success('Account created')
          navigate('/matches')
        } else {
          setNotice(
            'Account created. Check your email for a confirmation link, then sign in.'
          )
          setMode('signin')
        }
      } else {
        await signIn(email.trim(), password)
        toast.success('Signed in')
        navigate('/matches')
      }
    } catch (err) {
      toast.error(err?.message || (isSignUp ? 'Sign up failed' : 'Sign in failed'))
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
              to={
                normalizeRole(role) === 'ADMIN'
                  ? '/admin'
                  : normalizeRole(role) === 'CUSTODIAN'
                    ? '/custodian/handover'
                    : '/matches'
              }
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
      <Card title={isSignUp ? 'Create Account (Find My Item)' : 'Sign In (Find My Item)'}>
        <form onSubmit={handleSubmit} className="space-y-4">
          {isSignUp && (
            <Input
              label="Full name"
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Your name"
              required
            />
          )}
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
            {busy
              ? isSignUp
                ? 'Creating account...'
                : 'Signing in...'
              : isSignUp
                ? 'Create Account'
                : 'Sign In'}
          </button>
        </form>

        {notice && (
          <p className="mt-4 text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md p-3">
            {notice}
          </p>
        )}

        <div className="mt-4 text-sm text-slate-600">
          {isSignUp ? (
            <>
              Already have an account?{' '}
              <button
                type="button"
                className="text-primary-600 hover:underline font-medium"
                onClick={() => {
                  setMode('signin')
                  setNotice(null)
                }}
              >
                Sign in
              </button>
            </>
          ) : (
            <>
              Need an account?{' '}
              <button
                type="button"
                className="text-primary-600 hover:underline font-medium"
                onClick={() => {
                  setMode('register')
                  setNotice(null)
                }}
              >
                Create one
              </button>
            </>
          )}
        </div>
      </Card>
    </div>
  )
}
