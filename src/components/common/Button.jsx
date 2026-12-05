
import { cn } from '../../utils'

/**
 * Primary button component with multiple variants
 */
export const Button = ({ 
  children, 
  variant = 'primary', 
  size = 'md', 
  disabled = false,
  className = '',
  onClick,
  asButton = 'button'
}) => {
  const variantStyles = {
    primary: 'bg-primary-600 text-white hover:bg-primary-700 shadow-sm',
    secondary: 'bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-slate-100 hover:bg-slate-300 dark:hover:bg-slate-700',
    danger: 'bg-red-500 text-white hover:bg-red-600 shadow-sm',
    outline: 'border border-primary-600 dark:border-primary-400 text-primary-600 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-950/40',
    ghost: 'text-primary-600 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-950/40'
  }

  const sizeStyles = {
    sm: 'h-8 px-3 text-sm rounded',
    md: 'h-10 px-4 text-base rounded',
    lg: 'h-12 px-6 text-lg rounded'
  }

  const Component = onClick ? 'button' : asButton

  return (
    <Component
      type="button"
      disabled={disabled}
      className={cn(
        'btn-press inline-flex items-center justify-center font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2',
        variantStyles[variant],
        sizeStyles[size],
        'rounded-md',
        className
      )}
      onClick={onClick}
    >
      {children}
    </Component>
  )
}

Button.displayName = 'Button'
