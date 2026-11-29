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
      'bg-white dark:bg-[#151E30] h-full border-r border-slate-200 dark:border-slate-800 shadow-sm transition-colors duration-200',
      className
    )}>
      <div className="px-4 py-6">
        <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-6">
          {logo}
        </h2>
        <nav className="space-y-1">
          {items.map((item, i) => (
            <Link
              key={i}
              to={item.path}
              className={cn(
                'block rounded-md px-3 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800/70',
                activePath === item.path && 'bg-primary-100 dark:bg-primary-950/60 text-primary-600 dark:text-primary-400'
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