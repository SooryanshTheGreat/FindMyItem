import { useState } from 'react'
import { useAuth } from './hooks/useAuth.js'
import { usePermissions } from './hooks/usePermissions.js'
import * as authService from './services/authService.js'

/**
 * App — Member 1 baseline shell.
 *
 * Shows auth status, the loaded profile + role, and permission checks, plus
 * minimal sign in / sign up / password-reset forms so the whole Member 1
 * foundation can be demoed without Member 2/3 features. Members 2 and 3
 * will replace this screen with the real routed UI (dashboard, items,
 * claims, inventory) on top of the same AuthProvider / useAuth /
 * usePermissions API.
 */
export default function App() {
  const { user, profile, ready, actions } = useAuth()
  const { role, isStaff, isAdmin, canAccess } = usePermissions()
  const [mode, setMode] = useState('signin') // signin | signup | reset
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null) // { kind, text }

  const run = async (fn) => {
    setBusy(true)
    setNotice(null)
    try {
      await fn()
    } catch (err) {
      setNotice({ kind: 'error', text: err?.message ?? String(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto max-w-2xl px-6 py-16 font-sans text-slate-900">
      <h1 className="text-3xl font-bold text-primary-700">Find My Item</h1>
      <p className="mt-1 text-slate-600">Campus lost-and-found — every item accounted for.</p>

      {!authService.isConfigured && (
        <div className="mt-6 rounded-lg bg-amber-50 p-4 text-sm text-amber-800">
          Supabase is not configured. Copy <code>.env.example</code> to <code>.env</code> and fill
          in <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> (see
          docs/SUPABASE_SETUP.md). Auth calls will fail until then.
        </div>
      )}

      {/* Authenticated status */}
      {user ? (
        <section className="mt-8 rounded-xl border border-slate-200 p-5">
          <h2 className="text-lg font-semibold">Signed in</h2>
          <dl className="mt-3 space-y-1 text-sm">
            <div><span className="font-medium">Email:</span> {user.email}</div>
            <div><span className="font-medium">Name:</span> {profile?.full_name || (ready ? '(no profile yet)' : 'loading…')}</div>
            <div><span className="font-medium">Role:</span> <span className="font-mono">{role ?? '—'}</span></div>
            <div>
              <span className="font-medium">Permissions:</span>{' '}
              isStaff={String(isStaff)} · isAdmin={String(isAdmin)} ·
              canAccess('custodian')={String(canAccess('custodian'))} ·
              canAccess('admin')={String(canAccess('admin'))}
            </div>
          </dl>
          <button
            className="mt-4 rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-50"
            disabled={busy}
            onClick={() => run(actions.signOut)}
          >
            Sign out
          </button>
        </section>
      ) : (
        <section className="mt-8 rounded-xl border border-slate-200 p-5">
          {mode === 'signin' && (
            <SignInForm
              busy={busy}
              onNotice={setNotice}
              onSubmit={(values) => run(() => actions.signIn(values))}
              switchTo={(m) => setMode(m)}
            />
          )}
          {mode === 'signup' && (
            <SignInForm
              busy={busy}
              mode="signup"
              onNotice={setNotice}
              onSubmit={(values) => run(() => actions.signUp(values))}
              switchTo={(m) => setMode(m)}
            />
          )}
          {mode === 'reset' && (
            <ResetForm
              busy={busy}
              onNotice={setNotice}
              onSubmit={(email) => run(() => actions.resetPassword(email))}
              switchTo={(m) => setMode(m)}
            />
          )}
        </section>
      )}

      {notice && (
        <p className={`mt-4 text-sm ${notice.kind === 'error' ? 'text-red-600' : 'text-emerald-700'}`}>
          {notice.text}
        </p>
      )}
    </main>
  )
}

function Field({ label, ...props }) {
  return (
    <label className="block text-sm">
      <span className="font-medium text-slate-700">{label}</span>
      <input
        {...props}
        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-primary-500 focus:outline-none"
      />
    </label>
  )
}

function SignInForm({ busy, mode, onNotice, onSubmit, switchTo }) {
  const [values, setValues] = useState({ email: '', password: '', fullName: '' })
  const set = (key) => (e) => setValues((v) => ({ ...v, [key]: e.target.value }))
  const isSignup = mode === 'signup'

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit(isSignup ? { email: values.email, password: values.password, fullName: values.fullName } : values)
      }}
    >
      <h2 className="text-lg font-semibold">{isSignup ? 'Create account' : 'Sign in'}</h2>
      {isSignup && (
        <Field label="Full name" value={values.fullName} onChange={set('fullName')} required />
      )}
      <Field label="Email" type="email" value={values.email} onChange={set('email')} required />
      <Field label="Password" type="password" value={values.password} onChange={set('password')} required />
      <button
        type="submit"
        disabled={busy}
        className="w-full rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-50"
      >
        {isSignup ? 'Sign up' : 'Sign in'}
      </button>
      <div className="flex justify-between text-sm">
        {isSignup ? (
          <button type="button" className="text-primary-700 hover:underline" onClick={() => switchTo('signin')}>
            Already have an account? Sign in
          </button>
        ) : (
          <>
            <button type="button" className="text-primary-700 hover:underline" onClick={() => switchTo('signup')}>
              Create an account
            </button>
            <button type="button" className="text-slate-500 hover:underline" onClick={() => switchTo('reset')}>
              Forgot password?
            </button>
          </>
        )}
      </div>
      {busy && <p className="text-xs text-slate-500">Working…</p>}
    </form>
  )
}

function ResetForm({ busy, onNotice, onSubmit, switchTo }) {
  const [email, setEmail] = useState('')
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit(email)
        onNotice({ kind: 'info', text: 'If that address exists, a reset link has been sent.' })
      }}
    >
      <h2 className="text-lg font-semibold">Reset password</h2>
      <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      <button
        type="submit"
        disabled={busy}
        className="w-full rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-50"
      >
        Send reset link
      </button>
      <button type="button" className="text-sm text-primary-700 hover:underline" onClick={() => switchTo('signin')}>
        Back to sign in
      </button>
    </form>
  )
}
