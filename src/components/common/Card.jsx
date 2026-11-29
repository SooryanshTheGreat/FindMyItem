
import { cn } from '../../utils'

/**
 * Card component for layout sections
 */
export const Card = ({ children, className, title, titleClassName }) => {
  return (
    <div className={cn(
      'rounded-2xl border border-[#E7E1D8] dark:border-[#2A3038] bg-white dark:bg-[#1A1E23] shadow-sm p-6 transition-colors duration-200',
      className
    )}>
      {title && (
        <h3 className={cn('text-lg font-semibold text-[#132A2E] dark:text-[#F3EFEA] mb-4', titleClassName)}>
          {title}
        </h3>
      )}
      {children}
    </div>
  )
}

Card.displayName = 'Card'
