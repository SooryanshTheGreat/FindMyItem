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
function getDashboardRouteForRole(roleValue) {
  const normalized = normalizeRole(roleValue)
  if (normalized === 'ADMIN') return '/admin'
  if (normalized === 'CUSTODIAN') return '/custodian/handover'
  return '/member'
}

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
          navigate(getDashboardRouteForRole(result?.role || 'member'), { replace: true })
        } else {
          setNotice(
            'Account created. Check your email for a confirmation link, then sign in.'
          )
          setMode('signin')
        }
      } else {
        const result = await signIn(email.trim(), password)
        toast.success('Signed in')
        navigate(getDashboardRouteForRole(result?.role || role), { replace: true })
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
          <div className="flex items-center gap-3 mb-4">
            <img
              src={`${import.meta.env.BASE_URL}logo.png`}
              alt="Find MY Item logo"
              className="h-10 w-10 rounded-xl object-contain bg-white p-0.5 border border-slate-200 dark:border-slate-700"
            />
            <div>
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                Active account: {user.email}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Role: <span className="font-semibold text-slate-900 dark:text-white uppercase">{role || 'member'}</span>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              to={getDashboardRouteForRole(role)}
              className="px-4 py-2 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700"
            >
              Go to Dashboard →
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
      <Card>
        <div className="flex items-center gap-3 mb-5">
          <img
            src={`${import.meta.env.BASE_URL}logo.png`}
            alt="Find MY Item logo"
            className="h-10 w-10 rounded-xl object-contain bg-white p-0.5 border border-slate-200 dark:border-slate-700"
          />
          <div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-white">
              {isSignUp ? 'Create Account (Find MY Item)' : 'Sign In (Find MY Item)'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Lost something? Let&apos;s bring it back.
            </p>
          </div>
        </div>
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
          <p className="mt-4 text-sm text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-md p-3">
            {notice}
          </p>
        )}

        <div className="mt-4 text-sm text-slate-600 dark:text-slate-300">
          {isSignUp ? (
            <>
              Already have an account?{' '}
              <button
                type="button"
                className="text-primary-600 dark:text-primary-400 hover:underline font-medium"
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
