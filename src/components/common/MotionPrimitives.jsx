import { useEffect, useRef, useState } from 'react'

/**
 * Animates a numeric counter once when scrolled into view (instant under
 * prefers-reduced-motion).
 */
export function CountUpNumber({ value = 0, duration = 400, className = '' }) {
  const target = Number(value) || 0
  const [display, setDisplay] = useState(target)
  const ref = useRef(null)
  const hasAnimatedRef = useRef(false)

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced || typeof IntersectionObserver === 'undefined' || target === 0) {
      setDisplay(target)
      return undefined
    }

    const node = ref.current
    if (!node) {
      setDisplay(target)
      return undefined
    }

    let rafId = 0
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !hasAnimatedRef.current) {
          hasAnimatedRef.current = true
          const start = performance.now()
          const step = (now) => {
            const p = Math.min(1, (now - start) / duration)
            const eased = 1 - Math.pow(1 - p, 3)
            setDisplay(Math.round(target * eased))
            if (p < 1) {
              rafId = requestAnimationFrame(step)
            }
          }
          rafId = requestAnimationFrame(step)
          observer.disconnect()
        }
      },
      { threshold: 0.1 }
    )

    observer.observe(node)
    return () => {
      observer.disconnect()
      if (rafId) cancelAnimationFrame(rafId)
    }
  }, [target, duration])

  return (
    <span ref={ref} className={className}>
      {display}
    </span>
  )
}

/**
 * Once-only IntersectionObserver scroll-reveal wrapper (instant if reduced motion).
 */
export function ScrollReveal({ children, className = '' }) {
  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const [visible, setVisible] = useState(prefersReduced)
  const ref = useRef(null)

  useEffect(() => {
    if (prefersReduced || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return undefined
    }
    const node = ref.current
    if (!node) {
      setVisible(true)
      return undefined
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true)
          obs.disconnect()
        }
      },
      { threshold: 0.05, rootMargin: '120px 0px' }
    )
    const fallbackTimer = setTimeout(() => setVisible(true), 350)
    obs.observe(node)
    return () => {
      clearTimeout(fallbackTimer)
      obs.disconnect()
    }
  }, [prefersReduced])

  return (
    <div
      ref={ref}
      className={`transition-all duration-300 ${
        visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
      } ${className}`}
    >
      {children}
    </div>
  )
}

/**
 * Reusable shimmer skeleton block for loading states.
 */
export function SkeletonBlock({ className = 'h-24 w-full rounded-2xl' }) {
  return (
    <div
      aria-hidden="true"
      className={`skeleton-shimmer bg-[#e7e1d8]/75 dark:bg-[#1e313b]/80 ${className}`}
    />
  )
}

/**
 * Animated SVG checkmark draw for claim submission, approval, and handover.
 */
export function SuccessCheckmark({ size = 44, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className={`text-emerald-600 dark:text-emerald-400 ${className}`}
    >
      <circle cx="24" cy="24" r="21" stroke="currentColor" strokeWidth="2.5" strokeOpacity="0.25" />
      <path
        d="M15 24.5L21 30.5L33 18"
        stroke="currentColor"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="checkmark-draw"
      />
    </svg>
  )
}

const CONFETTI_COLORS = ['#0f4c5c', '#d96b27', '#d09f50', '#606e5d', '#4db3b7']

/**
 * Lightweight 20-element CSS confetti burst that removes itself after 2 seconds.
 */
export function ConfettiBurst({ active = false }) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!active) return undefined
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced) return undefined

    setVisible(true)
    const timer = setTimeout(() => setVisible(false), 2000)
    return () => clearTimeout(timer)
  }, [active])

  if (!visible) return null

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-50 overflow-hidden">
      {Array.from({ length: 20 }).map((_, i) => {
        const left = `${10 + ((i * 4.2) % 80)}%`
        const tx = `${((i % 2 === 0 ? 1 : -1) * (20 + (i * 11) % 70))}px`
        const ty = `${140 + (i * 23) % 180}px`
        return (
          <span
            key={i}
            className="confetti-piece absolute top-16 h-2.5 w-2.5 rounded-sm"
            style={{
              left,
              backgroundColor: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
              '--tx': tx,
              '--ty': ty,
            }}
          />
        )
      })}
    </div>
  )
}
