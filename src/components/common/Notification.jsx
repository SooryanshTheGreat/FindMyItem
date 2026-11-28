import { toast } from 'sonner'

/**
 * Toast notifications using Sonner.
 *
 * `sonner` is the installed toast library used by the rest of the app
 * (`App.jsx` mounts <Toaster /> and pages import `{ toast }`). The previous
 * version imported `useToast` from `@sonner/react`, a package that does not
 * exist, so this module could not be resolved at all. It now uses the real
 * `toast` object and keeps the same helper surface.
 */
export const useNotifications = () => {
  const notify = (type, title, description) => {
    const fn = toast[type] ?? toast
    return fn(title, description ? { description } : undefined)
  }

  return {
    success: (title, description) => notify('success', title, description),
    error: (title, description) => notify('error', title, description),
    warning: (title, description) => notify('warning', title, description),
    info: (title, description) => notify('info', title, description),
  }
}

/**
 * Pre-styled notification trigger (kept for backwards compatibility).
 */
export const Notification = ({ type = 'success', title, description }) => {
  const { success, error, warning, info } = useNotifications()

  const handlers = {
    success,
    error,
    warning,
    info,
  }

  return (
    <button
      onClick={() => handlers[type](title, description)}
      className="hidden"
    >
      Trigger {type}
    </button>
  )
}

Notification.displayName = 'Notification'
