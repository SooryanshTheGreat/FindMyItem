import React from 'react'
import { cn } from '../../utils'

/**
 * Card component for layout sections
 */
export const Card = ({ children, className, title, titleClassName }) => {
  return (
    <div className={cn(
      'rounded-lg border border-slate-200 bg-white shadow-sm p-6',
      className
    )}>
      {title && (
        <h3 className={cn('text-lg font-medium text-slate-900 mb-4', titleClassName)}>
          {title}
        </h3>
      )}
      {children}
    </div>
  )
}

Card.displayName = 'Card'
