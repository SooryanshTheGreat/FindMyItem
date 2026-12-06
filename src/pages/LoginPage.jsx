import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '../components/common/Button'
import { Card } from '../components/common/Card'
import { Input } from '../components/common/Input'
import { SceneBackground } from '../components/common/SceneBackground'
import { TurnstileWidget, isCaptchaEnabled } from '../components/common/TurnstileWidget'
import { ART_SCENES } from '../assets/art/manifest.js'
import { useAuth } from '../contexts/AuthContext'
import { normalizeRole } from '../utils/dbContract.js'
import { normalizeIndianMobile, PHONE_HELPER_TEXT } from '../utils/phone.js'

function getDashboardRouteForRole(roleValue) {
  const normalized = normalizeRole(roleValue)
  if (normalized === 'ADMIN') return '/admin'
  if (normalized === 'CUSTODIAN') return '/custodian/handover'
  return '/member'
}

function sanitizeReturnUrl(rawFrom) {
  if (typeof rawFrom !== 'string') return null
  if ([...rawFrom].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) return null
  const trimmed = rawFrom.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) return null
  if (/^\/(login|register|reset-password)(\?|$)/i.test(trimmed)) return null
  return trimmed
}

export default function LoginPage({ initialMode = 'signin' }) {
  const {
    user,
    role,
    signIn,
    signUp,
    resetPassword,
    resendSignupOtp,
    checkRegistrationIdAvailable,
    actions,
    signOut,
  } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [mode, setMode] = useState(initialMode)
  const [fullName, setFullName] = useState('')
  const [studentId, setStudentId] = useState('')
  const [phone, setPhone] = useState('')
  const [phoneError, setPhoneError] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [awaitingConfirm, setAwaitingConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  const [captchaToken, setCaptchaToken] = useState('')
  const turnstileRef = useRef(null)

  const isSignUp = mode === 'register'
  const isReset = mode === 'reset'
  const returnTo = sanitizeReturnUrl(location.state?.from)

  useEffect(() => {
    setCaptchaToken('')
    turnstileRef.current?.reset?.()
  }, [mode])

  const handleSubmit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setNotice(null)
    try {
      if (isReset) {
        const trimmedEmail = email.trim().toLowerCase()
        if (!trimmedEmail || !trimmedEmail.includes('@')) {
          throw new Error('Enter a valid email address.')
        }
        const resetFn = resetPassword || actions?.resetPassword
        await resetFn?.(trimmedEmail, isCaptchaEnabled ? { captchaToken } : undefined)
        setNotice(`If an account exists for ${trimmedEmail}, a password reset link has been sent.`)
        toast.success('Password reset email sent')
      } else if (isSignUp) {
        const trimmedEmail = email.trim().toLowerCase()
        const trimmedSid = studentId.trim()
        const normalizedPhone = normalizeIndianMobile(phone)
        if (!trimmedEmail || !trimmedEmail.includes('@')) {
          throw new Error('Enter a valid email address.')
        }
        if (!trimmedSid) {
          throw new Error('Student or Staff Registration ID is required.')
        }
        if (!normalizedPhone) {
          const msg = 'Enter a valid Indian mobile number (10 digits starting 6-9, optional +91).'
          setPhoneError(msg)
          throw new Error(msg)
        }
        setPhoneError('')
        if (password.length < 6) {
          throw new Error('Password must be at least 6 characters.')
        }
        if (checkRegistrationIdAvailable) {
          const available = await checkRegistrationIdAvailable(trimmedSid)
          if (!available) {
            throw new Error('An account with this Student / Staff ID is already registered.')
          }
        }
        const result = await signUp({
          email: trimmedEmail,
          password,
          fullName: fullName.trim(),
          studentId: trimmedSid,
          phone: normalizedPhone,
          ...(isCaptchaEnabled ? { captchaToken } : {}),
        })
        if (result?.session) {
          toast.success('Account created')
          navigate(returnTo || getDashboardRouteForRole(result?.role || 'member'), { replace: true })
        } else {
          setAwaitingConfirm(true)
          setNotice(
            `We sent a confirmation link to ${trimmedEmail}. Please click the link in your inbox (or spam folder) to activate your account, then sign in.`
          )
        }
      } else {
        const result = await signIn({
          email: email.trim(),
          password,
          ...(isCaptchaEnabled ? { captchaToken } : {}),
        })
        const trimmedSid = studentId.trim()
        if (trimmedSid && !result?.profile?.student_id && actions?.updateProfile) {
          try {
            await actions.updateProfile({ student_id: trimmedSid })
          } catch {
            // Non-blocking if ID is already linked or profile update fails
          }
        }
        toast.success('Signed in')
        const resolvedRole = String(result?.role || role || 'member').toLowerCase()
        const safeReturnTo =
          returnTo && !(resolvedRole !== 'admin' && returnTo.startsWith('/admin'))
            ? returnTo
            : ''
        navigate(safeReturnTo || getDashboardRouteForRole(resolvedRole), { replace: true })
      }
    } catch (err) {
      toast.error(err?.message || (isSignUp ? 'Sign up failed' : isReset ? 'Reset failed' : 'Sign in failed'))
    } finally {
      setBusy(false)
      if (isCaptchaEnabled) {
        setCaptchaToken('')
        turnstileRef.current?.reset?.()
      }
    }
  }

  const handleResendConfirmation = async () => {
    if (!email.trim()) return
    setBusy(true)
    try {
      await resendSignupOtp(email.trim())
      toast.success('Confirmation link resent to your email')
    } catch (err) {
      toast.error(err?.message || 'Could not resend confirmation link')
    } finally {
      setBusy(false)
      if (isCaptchaEnabled) {
        setCaptchaToken('')
        turnstileRef.current?.reset?.()
      }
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
    <div className="relative min-h-screen flex items-center justify-center p-4 sm:p-6">
      <SceneBackground scene="quad" intensity="soft" eager />
      <div className="relative z-10 w-full max-w-4xl grid lg:grid-cols-12 gap-6 items-center">
        <div className="hidden lg:block lg:col-span-6 space-y-4 pr-2">
          <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm">
            <img
              src={ART_SCENES.quad.widths[640].webp}
              alt="Illustrated campus quad"
              className="h-56 w-full object-cover"
            />
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#9a4313] dark:text-[#ee935f]">
              Campus Lost &amp; Found Desk
            </p>
            <h2 className="font-display text-2xl font-semibold text-[var(--text)]">
              Verified returns, kept private until handover.
            </h2>
            <p className="text-sm text-[var(--text-muted)] leading-relaxed">
              Report what you lost or found, confirm ownership privately, and pick up safely with a one-time desk OTP.
            </p>
          </div>
        </div>
        <div className="lg:col-span-6 w-full max-w-md mx-auto">
      <Card>
        <div className="flex items-center gap-3 mb-5">
          <img
            src={`${import.meta.env.BASE_URL}logo.png`}
            alt="Find MY Item logo"
            className="h-10 w-10 rounded-xl object-contain bg-white p-0.5 border border-slate-200 dark:border-slate-700"
          />
          <div>
            <h1 className="font-display text-xl font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
              {isSignUp ? 'Create Account' : isReset ? 'Reset Password' : 'Sign In'}
            </h1>
            <p className="text-xs text-[#516266] dark:text-[#9BA4AC]">
              {isSignUp
                ? 'One account per Student / Staff Registration ID · Email link confirmation'
                : isReset
                  ? 'Enter your email to receive a password reset link'
                  : "Lost something? Let's bring it back."}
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
          {!isReset && (
            <Input
              label={isSignUp ? 'Student / Staff ID *' : 'Student / Staff ID (optional)'}
              type="text"
              value={studentId}
              onChange={(e) => setStudentId(e.target.value)}
              placeholder="e.g. 12204567 or STF-204"
              required={isSignUp}
            />
          )}
          {isSignUp && (
            <div className="space-y-1">
              <Input
                label="Phone Number *"
                type="tel"
                value={phone}
                onChange={(e) => {
                  const val = e.target.value
                  setPhone(val)
                  if (val.trim() && !normalizeIndianMobile(val)) {
                    setPhoneError('Enter 10 digits starting 6-9 (optional +91).')
                  } else {
                    setPhoneError('')
                  }
                }}
                placeholder="+91 9876543210"
                error={phoneError}
                required
              />
              <p className="text-xs text-[var(--text-muted)]">{PHONE_HELPER_TEXT}</p>
            </div>
          )}
          <Input
            label="Email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            required
          />
          {!isReset && (
            <Input
              label="Password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
            />
          )}
          <TurnstileWidget ref={turnstileRef} onTokenChange={setCaptchaToken} />
          <button
            type="submit"
            disabled={busy || (isCaptchaEnabled && !captchaToken)}
            className="btn-press w-full min-h-[44px] h-10 px-4 rounded-xl bg-primary-600 text-white font-medium hover:bg-primary-700 disabled:opacity-50"
          >
            {busy
              ? isSignUp
                ? 'Creating account...'
                : isReset
                  ? 'Sending reset link...'
                  : 'Signing in...'
              : isSignUp
                ? 'Create Account'
                : isReset
                  ? 'Send Reset Link'
                  : 'Sign In'}
          </button>
        </form>

        {notice && (
          <div className="mt-4 text-sm text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-md p-3 space-y-2">
            <p>{notice}</p>
            {isSignUp && awaitingConfirm && (
              <button
                type="button"
                disabled={busy}
                onClick={handleResendConfirmation}
                className="text-xs font-semibold text-primary-700 dark:text-primary-300 hover:underline"
              >
                Resend confirmation link
              </button>
            )}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-[#516266] dark:text-[#9BA4AC]">
          {isSignUp ? (
            <>
              <span>
                Already have an account?{' '}
                <button
                  type="button"
                  className="text-primary-600 dark:text-primary-400 hover:underline font-medium"
                  onClick={() => {
                    setMode('signin')
                    setAwaitingConfirm(false)
                    setNotice(null)
                  }}
                >
                  Sign in
                </button>
              </span>
            </>
          ) : isReset ? (
            <button
              type="button"
              className="text-primary-600 dark:text-primary-400 hover:underline font-medium"
              onClick={() => {
                setMode('signin')
                setNotice(null)
              }}
            >
              Back to Sign in
            </button>
          ) : (
            <>
              <span>
                Need an account?{' '}
                <button
                  type="button"
                  className="text-primary-600 dark:text-primary-400 hover:underline font-medium"
                  onClick={() => {
                    setMode('register')
                    setAwaitingConfirm(false)
                    setNotice(null)
                  }}
                >
                  Create one
                </button>
              </span>
              <button
                type="button"
                className="text-primary-600 dark:text-primary-400 hover:underline font-medium"
                onClick={() => {
                  setMode('reset')
                  setAwaitingConfirm(false)
                  setNotice(null)
                }}
              >
                Forgot password?
              </button>
            </>
          )}
        </div>
      </Card>
        </div>
      </div>
    </div>
  )
}
