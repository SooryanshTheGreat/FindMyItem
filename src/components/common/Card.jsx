
import { cn } from '../../utils'

/**
 * Card component for layout sections
 */
export const Card = ({ children, className, title, titleClassName }) => {
  return (
    <div className={cn(
      'rounded-2xl border border-[#e2dacb] dark:border-[#273c47] bg-[var(--surface)] md:backdrop-blur-sm shadow-sm p-6 transition-colors duration-200',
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
