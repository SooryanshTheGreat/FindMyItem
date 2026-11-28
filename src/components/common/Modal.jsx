import React, { useState } from 'react'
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
    <div className={cn('fixed inset-0 z-50', sizeClasses[size])}>
      <div
        className={cn(
          'flex min-h-full items-center justify-center bg-black/50 backdrop-blur-sm',
          className
        )}
      >
        <div
          className={cn(
            'bg-white rounded-lg shadow-xl overflow-hidden transform transition-all duration-300',
            sizeClasses[size],
            'max-h-[90vh]'
          )}
        >
          {/* Header */}
          {title && (
            <div className="border-b border-slate-200 px-6 py-3">
              <h3 className="text-lg font-medium text-slate-900">
                {title}
              </h3>
              <button
                onClick={onClose}
                className="ml-auto text-slate-400 hover:text-slate-500"
                aria-label="Close modal"
              >
                ×
              </button>
            </div>
          )}

          {/* Body */}
          <div className="p-6">{children}</div>

          {/* Footer */}
          <div className="border-t border-slate-200 px-6 py-3">
            <button
              onClick={onClose}
              className="w-full inline-flex justify-center rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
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