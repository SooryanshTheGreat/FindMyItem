import React from 'react'
import { Link } from 'react-router-dom'
import { cn } from '../utils'

/**
 * Sidebar navigation component
 */
export const Sidebar = ({ 
  items,
  activePath,
  onSelect,
  className = '',
  logo = 'Find My Item'
}) => {
  return (
    <nav className={cn(
      'bg-white h-full border-r border-slate-200 shadow-sm',
      className
    )}>
      <div className="px-4 py-6">
        <h2 className="text-lg font-bold text-slate-900 mb-6">
          {logo}
        </h2>
        <nav className="space-y-1">
          {items.map((item, i) => (
            <Link
              key={i}
              to={item.path}
              className={cn(
                'block rounded-md px-3 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50',
                activePath === item.path && 'bg-primary-100 text-primary-600'
              )}
              onClick={() => onSelect?.(item.path)}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </div>
    </nav>
  )
}

Sidebar.displayName = 'Sidebar'