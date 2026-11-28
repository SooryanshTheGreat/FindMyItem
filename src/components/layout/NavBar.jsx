import React from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Menu, X, Search } from 'lucide-react'
import { cn } from '../../utils'

/**
 * Top navigation bar with mobile sidebar toggle
 */
export const NavBar = ({ 
  title = 'Find My Item',
  showSearch = true,
  onSearch = () => {}
}) => {
  const location = useLocation()

  return (
    <nav className="bg-white border-b border-slate-200 shadow-sm h-16 flex items-center px-4 sm:px-6 lg:px-8">
      <div className="flex items-center space-x-8">
        <Link to="/" className="text-2xl font-bold text-primary-600">
          {title}
        </Link>

        {/* Search bar (mobile + desktop small) */}
        {showSearch && (
          <div className="relative flex-1 max-w-xs">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search..."
              className="pl-8 pr-3 py-1.5 rounded-md border border-slate-300 focus:outline-none focus:ring-2 focus:ring-primary-500"
              onChange={onSearch}
            />
          </div>
        )}

        {/* User menu (right side) */}
        <div className="hidden space-x-4 md:flex items-center">
          <Link to="/profile" className="text-slate-600 hover:text-slate-900 font-medium">
            Profile
          </Link>
          <Link to="/login" className="bg-primary-600 text-white px-4 py-2 rounded-lg hover:bg-primary-700 font-medium">
            Login
          </Link>
        </div>
      </div>

      {/* Mobile menu toggle */}
      <button
        className="md:hidden p-2 rounded-lg hover:bg-slate-50"
        aria-label="Open menu"
      >
        <Menu className="h-5 w-5" />
      </button>
    </nav>
  )
}

NavBar.displayName = 'NavBar'