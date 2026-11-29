
import { cn } from '../utils'

/**
 * Modal component with overlay
 */
export const Modal = ({ 
  isOpen, 
  onClose,
  title,
  children,
  className = '',
  size = 'md'
}) => {
  if (!isOpen) return null

  const sizeClasses = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-lg',
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div
        className={cn(
          'flex min-h-full items-center justify-center bg-black/50 p-4 backdrop-blur-sm',
          className
        )}
      >
        <div
          className={cn(
            'w-full bg-white dark:bg-[#151E30] border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden transform transition-all duration-300',
            sizeClasses[size],
            'max-h-[90vh]'
          )}
        >
          {/* Header */}
          {title && (
            <div className="flex items-center border-b border-slate-200 dark:border-slate-800 px-6 py-3">
              <h3 className="text-lg font-medium text-slate-900 dark:text-white">
                {title}
              </h3>
              <button
                onClick={onClose}
                className="ml-auto text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                aria-label="Close modal"
              >
                ×
              </button>
            </div>
          )}

          {/* Body */}
          <div className="p-6 text-slate-700 dark:text-slate-200">{children}</div>

          {/* Footer */}
          <div className="border-t border-slate-200 dark:border-slate-800 px-6 py-3">
            <button
              onClick={onClose}
              className="w-full inline-flex justify-center rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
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