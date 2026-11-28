import React from 'react'
import { useToast } from '@sonner/react'

/**
 * Toast notifications using Sonner
 */
export const useNotifications = () => {
  const toast = useToast()

  return {
    success: (title, description) =>
      toast.success(title, {
        description,
        action: [
          { label: 'Undo', onClick: () => {} }
        ],
      }),
    error: (title, description) =>
      toast.error(title, {
        description,
      }),
    warning: (title, description) =>
      toast.warning(title, {
        description,
      }),
    info: (title, description) =>
      toast.info(title, {
        description,
      }),
  }
}

/**
 * Pre-styled notification helpers
 */
export const Notification = ({ type = 'success', title, description, duration }) => {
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