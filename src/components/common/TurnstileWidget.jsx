import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Turnstile } from '@marsidev/react-turnstile'
import { useTheme } from '../../contexts/ThemeContext'

export const isCaptchaEnabled =
  String(import.meta.env?.VITE_CAPTCHA_ENABLED || '').toLowerCase() === 'true'

const SITE_KEY = String(import.meta.env?.VITE_TURNSTILE_SITE_KEY || '').trim()

let warnedMissingKey = false

/**
 * Reusable Cloudflare Turnstile widget gated by VITE_CAPTCHA_ENABLED & VITE_TURNSTILE_SITE_KEY.
 * Renders nothing when disabled, reserves 68px height when active to prevent layout jump,
 * follows light/dark theme, and surfaces a friendly message if blocked by an ad blocker.
 */
export const TurnstileWidget = forwardRef(function TurnstileWidget(
  { onTokenChange },
  ref
) {
  const { isDark } = useTheme()
  const widgetRef = useRef(null)
  const [loadError, setLoadError] = useState('')
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    if (isCaptchaEnabled && !SITE_KEY && import.meta.env?.DEV && !warnedMissingKey) {
      warnedMissingKey = true
      console.warn(
        '[TurnstileWidget] VITE_CAPTCHA_ENABLED is true, but VITE_TURNSTILE_SITE_KEY is missing.'
      )
    }
  }, [])

  useEffect(() => {
    if (!isCaptchaEnabled || !SITE_KEY || loaded) return undefined
    const timer = setTimeout(() => {
      if (!loaded) {
        setLoadError(
          'Verification check could not load. If you use an ad blocker, please allow Cloudflare Turnstile for this site and reload.'
        )
      }
    }, 8000)
    return () => clearTimeout(timer)
  }, [loaded])

  useImperativeHandle(
    ref,
    () => ({
      reset() {
        onTokenChange?.('')
        setLoadError('')
        widgetRef.current?.reset?.()
      },
    }),
    [onTokenChange]
  )

  if (!isCaptchaEnabled) {
    return null
  }

  if (!SITE_KEY) {
    return null
  }

  return (
    <div className="min-h-[68px] space-y-1.5" data-turnstile-slot="active">
      <Turnstile
        ref={widgetRef}
        siteKey={SITE_KEY}
        options={{ theme: isDark ? 'dark' : 'light' }}
        onWidgetLoad={() => {
          setLoaded(true)
          setLoadError('')
        }}
        onSuccess={(token) => {
          setLoaded(true)
          setLoadError('')
          onTokenChange?.(token || '')
        }}
        onExpire={() => {
          onTokenChange?.('')
          widgetRef.current?.reset?.()
        }}
        onError={() => {
          onTokenChange?.('')
          setLoadError(
            'Security check failed or was blocked by an ad blocker. Please disable ad blocking for this site and try again.'
          )
        }}
      />
      {loadError && (
        <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">
          {loadError}
        </p>
      )}
    </div>
  )
})

export default TurnstileWidget
