import React from 'react'
import { cn } from '../../utils'

/**
 * Input component with multiple variants
 */
export const Input = ({ 
  label, 
  type = 'text', 
  placeholder = '',
  value, 
  onChange, 
  disabled = false,
  error,
  className = '',
  ...props
}) => {
  return (
    <div className={cn('space-y-1.5', className)}>
      {label && (
        <label className="block text-sm font-medium text-slate-700">
          {label}
        </label>
      )}
      <input
        type={type}
        placeholder={placeholder}
        value={value}
        onChange={onChange}
        disabled={disabled}
        className={cn(
          'block w-full rounded-md border-2 border-slate-300 bg-white px-3 py-2 text-sm shadow-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 sm:text-sm',
          error && 'border-red-500',
          className
        )}
        {...props}
      />
      {error && (
        <p className="text-sm text-red-600">{error}</p>
      )}
    </div>
  )
}

Input.displayName = 'Input'
