import React from 'react'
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
    primary: 'bg-primary-600 text-white hover:bg-primary-700',
    secondary: 'bg-slate-200 text-slate-900 hover:bg-slate-300',
    danger: 'bg-red-500 text-white hover:bg-red-600',
    outline: 'border-2 border-primary-600 text-primary-600 hover:bg-primary-50',
    ghost: 'text-primary-600 hover:bg-primary-50'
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
        'inline-flex items-center justify-center font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2',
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
