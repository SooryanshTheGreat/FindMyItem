import React from 'react'

/**
 * Class Name Merge utility - Tailwind class combiner
 * Similar to clsx but with better tree-shaking support
 */
export const cn = (...classes) => {
  return classes.filter(Boolean).join(' ')
}

/**
 * Debounce hook - limits how often a function can fire
 */
export const useDebounce = (value, delay) => {
  const [debouncedValue, setDebouncedValue] = React.useState(value)

  React.useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedValue(value)
    }, delay)

    return () => {
      clearTimeout(handler)
    }
  }, [value, delay])

  return debouncedValue
}

/**
 * Format date utility
 */
export const formatDate = (dateString) => {
  if (!dateString) return 'N/A'
  const raw = String(dateString).trim()
  // Date-only values (YYYY-MM-DD) have no time-of-day; render as calendar date, not relative hours.
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [y, m, d] = raw.split('-').map(Number)
    return new Date(y, m - 1, d).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  }

  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return 'N/A'
  const now = new Date()
  const diffMs = Math.max(0, now - date)

  if (diffMs < 60000) {
    return 'Just now'
  }

  // Less than an hour
  if (diffMs < 3600000) {
    const minutes = Math.floor(diffMs / 60000)
    return `${minutes} minute${minutes !== 1 ? 's' : ''} ago`
  }

  // Less than a day
  if (diffMs < 86400000) {
    const hours = Math.floor(diffMs / 3600000)
    return `${hours} hour${hours !== 1 ? 's' : ''} ago`
  }

  // Less than a week
  if (diffMs < 604800000) {
    const days = Math.floor(diffMs / 86400000)
    return `${days} day${days !== 1 ? 's' : ''} ago`
  }

  // Format as date
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

/**
 * Truncate text utility
 */
export const truncateText = (text, maxLength) => {
  if (!text) return ''
  if (text.length <= maxLength) return text
  return text.slice(0, maxLength) + '...'
}

export default { cn, useDebounce, formatDate, truncateText }