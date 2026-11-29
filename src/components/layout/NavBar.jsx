import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { LogOut, Menu, Moon, Settings, Sun, User as UserIcon, X } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../contexts/AuthContext'
import { useTheme } from '../../contexts/ThemeContext'

function getUserInitials(profile, user) {
  const name = String(profile?.full_name || user?.user_metadata?.full_name || '').trim()
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean)
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
    }
    return name.slice(0, 2).toUpperCase()
  }
  const localPart = String(user?.email || 'U').split('@')[0]
  return localPart.slice(0, 2).toUpperCase()
}

export default function Navbar() {
  const { user, profile, role, signOut } = useAuth()
  const { isDark, toggleTheme } = useTheme()
  const location = useLocation()
  const navigate = useNavigate()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef(null)

  const normalizedRole = String(role || '').toLowerCase()
  const isAdmin = normalizedRole === 'admin'
  const isCustodian = normalizedRole === 'custodian'

  useEffect(() => {
    setMenuOpen(false)
    setMobileOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!menuOpen) return undefined
    const handleOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false)
      }
    }
    const handleEscape = (e) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [menuOpen])

  const handleSignOut = async () => {
    setMenuOpen(false)
    setMobileOpen(false)
    try {
      await signOut()
      toast.success('Signed out')
      navigate('/login', { replace: true })
    } catch (err) {
      toast.error(err?.message || 'Sign out failed')
    }
  }

  const primaryLinks = [
    { to: '/', label: 'Home' },
    { to: '/browse', label: 'Browse Items' },
    { to: '/report-lost', label: 'Report Lost' },
    { to: '/report-found', label: 'Report Found' },
    { to: '/matches', label: 'Matches' },
  ]

  const memberLinks = user
    ? [
        { to: '/member', label: 'Dashboard' },
        { to: '/my-reports', label: 'My Reports' },
        { to: '/my-claims', label: 'My Claims' },
        { to: '/notifications', label: 'Notifications' },
      ]
    : []

  const staffLinks = [
    ...(isCustodian || isAdmin ? [{ to: '/custodian/handover', label: 'Handover' }] : []),
    ...(isAdmin ? [{ to: '/admin', label: 'Admin' }] : []),
  ]

  const allLinks = [...primaryLinks, ...memberLinks, ...staffLinks]

  const linkClass = (path) => {
    const active = location.pathname === path
    return `px-2 py-1.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
      active
        ? 'bg-primary-50 text-primary-600 dark:bg-primary-950/60 dark:text-primary-400'
        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-300 dark:hover:text-white dark:hover:bg-slate-800/70'
    }`
  }

  const initials = getUserInitials(profile, user)
  const displayName =
    String(profile?.full_name || user?.user_metadata?.full_name || '').trim() || 'Campus Account'

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur-md transition-colors duration-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between gap-3">
          <Link
            to="/"
            onClick={() => setMobileOpen(false)}
            className="flex items-center gap-2.5 shrink-0 group"
          >
            <img
              src={`${import.meta.env.BASE_URL}logo.png`}
              alt="Find MY Item logo"
              className="h-9 w-9 rounded-xl object-contain bg-white p-0.5 border border-slate-200 dark:border-slate-700 shadow-sm"
            />
            <div className="leading-tight">
              <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
                Find <span className="text-primary-600 dark:text-primary-400">MY</span> Item
              </span>
              <p className="hidden sm:block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                Lost something? Let&apos;s bring it back.
              </p>
            </div>
          </Link>

          <nav className="hidden 2xl:flex items-center gap-0.5">
            {allLinks.map((item) => (
              <Link key={item.to} to={item.to} className={linkClass(item.to)}>
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#151E30] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              {isDark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
            </button>

            {user ? (
              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setMenuOpen((prev) => !prev)}
                  aria-label="Open account menu"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border-2 border-primary-500/30 dark:border-primary-400/40 bg-primary-600 text-white text-xs font-bold shadow-sm hover:bg-primary-700 transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 overflow-hidden"
                >
                  {profile?.avatar_url ? (
                    <img
                      src={profile.avatar_url}
                      alt={displayName}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span>{initials}</span>
                  )}
                </button>

                {menuOpen && (
                  <div
                    role="menu"
                    aria-label="Account menu"
                    className="absolute right-0 mt-2 w-60 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#151E30] shadow-lg py-2 z-50"
                  >
                    <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {displayName}
                      </p>
                      <span className="mt-1 inline-block rounded bg-primary-100 dark:bg-primary-900/50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary-700 dark:text-primary-300">
                        {normalizedRole || 'member'}
                      </span>
                    </div>

                    <div className="py-1">
                      <Link
                        to="/profile"
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <UserIcon className="h-4 w-4 text-slate-400" />
                        Profile
                      </Link>
                      <Link
                        to="/settings"
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Settings className="h-4 w-4 text-slate-400" />
                        Account Settings
                      </Link>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          toggleTheme()
                          setMenuOpen(false)
                        }}
                        className="w-full flex items-center justify-between px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <span className="flex items-center gap-2.5">
                          {isDark ? (
                            <Sun className="h-4 w-4 text-amber-400" />
                          ) : (
                            <Moon className="h-4 w-4 text-slate-400" />
                          )}
                          Theme: {isDark ? 'Dark' : 'Light'}
                        </span>
                      </button>
                    </div>

                    <div className="pt-1 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={handleSignOut}
                        className="w-full flex items-center gap-2.5 px-4 py-2 text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                      >
                        <LogOut className="h-4 w-4" />
                        Sign Out
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="hidden sm:flex items-center gap-2">
                <Link
                  to="/login"
                  className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  Login
                </Link>
                <Link
                  to="/register"
                  className="rounded-lg bg-primary-600 px-3.5 py-1.5 text-sm font-medium text-white shadow-sm hover:bg-primary-700 transition-colors"
                >
                  Sign Up
                </Link>
              </div>
            )}

            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-label="Toggle navigation menu"
              className="2xl:hidden inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>
      </div>

      {mobileOpen && (
        <div className="2xl:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] px-4 py-3 space-y-2">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
            {allLinks.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className={linkClass(item.to)}
              >
                {item.label}
              </Link>
            ))}
          </div>
          {!user && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex gap-2">
              <Link
                to="/login"
                onClick={() => setMobileOpen(false)}
                className="flex-1 text-center rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-200"
              >
                Login
              </Link>
              <Link
                to="/register"
                onClick={() => setMobileOpen(false)}
                className="flex-1 text-center rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-medium text-white"
              >
                Sign Up
              </Link>
            </div>
          )}
        </div>
      )}
    </header>
  )
}
