import { useEffect, useRef } from 'react'
import { cn } from '../utils'

/**
 * Accessible modal dialog with scale/fade entrance, Escape handling, and focus trap.
 */
export const Modal = ({
  isOpen,
  onClose,
  title,
  children,
  className = '',
  size = 'md',
}) => {
  const panelRef = useRef(null)

  useEffect(() => {
    if (!isOpen) return undefined
    const prevFocus = document.activeElement
    const panel = panelRef.current
    const focusables = panel?.querySelectorAll(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    )
    if (focusables && focusables.length > 0) {
      focusables[0].focus()
    }

    const handleKey = (e) => {
      if (e.key === 'Escape') {
        onClose?.()
        return
      }
      if (e.key === 'Tab' && focusables && focusables.length > 0) {
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }

    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('keydown', handleKey)
      if (prevFocus && typeof prevFocus.focus === 'function') {
        prevFocus.focus()
      }
    }
  }, [isOpen, onClose])

  if (!isOpen) return null

  const sizeClasses = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-lg',
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title || 'Dialog'}
      className="fixed inset-0 z-50 overflow-y-auto"
    >
      <div
        className={cn(
          'flex min-h-full items-center justify-center bg-black/55 p-4 md:backdrop-blur-sm',
          className
        )}
      >
        <div
          ref={panelRef}
          className={cn(
            'modal-scale-in w-full bg-[var(--surface-raised)] border border-[var(--border)] rounded-xl shadow-xl overflow-hidden',
            sizeClasses[size],
            'max-h-[90vh]'
          )}
        >
          {title && (
            <div className="flex items-center border-b border-[var(--border)] px-6 py-3">
              <h3 className="text-lg font-medium text-[var(--text)]">
                {title}
              </h3>
              <button
                type="button"
                onClick={onClose}
                className="ml-auto inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text)] focus:outline-none focus:ring-2 focus:ring-primary-500"
                aria-label="Close modal"
              >
                ×
              </button>
            </div>
          )}

          <div className="p-6 text-[var(--text)]">{children}</div>

          <div className="border-t border-[var(--border)] px-6 py-3">
            <button
              type="button"
              onClick={onClose}
              className="btn-press w-full min-h-[44px] inline-flex items-center justify-center rounded-lg border border-[var(--input)] px-4 py-2 text-sm font-medium text-[var(--text-muted)] hover:bg-[var(--muted)]"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

Modal.displayName = 'Modal'
