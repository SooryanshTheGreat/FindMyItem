
import { cn } from '../../utils'

/**
 * Card component for layout sections
 */
export const Card = ({ children, className, title, titleClassName }) => {
  return (
    <div className={cn(
      'rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#151E30] shadow-sm p-6 transition-colors duration-200',
      className
    )}>
      {title && (
        <h3 className={cn('text-lg font-semibold text-slate-900 dark:text-slate-100 mb-4', titleClassName)}>
          {title}
        </h3>
      )}
      {children}
    </div>
  )
}

Card.displayName = 'Card'
