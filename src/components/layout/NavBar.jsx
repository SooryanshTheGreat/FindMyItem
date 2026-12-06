import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  ChevronDown,
  CheckCircle2,
  ClipboardList,
  FileText,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PlusCircle,
  Search,
  Settings,
  Sparkles,
  Sun,
  Trophy,
  User as UserIcon,
  X,
} from 'lucide-react'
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
  const [reportOpen, setReportOpen] = useState(false)
  const menuRef = useRef(null)
  const reportRef = useRef(null)

  const normalizedRole = String(role || '').toLowerCase()
  const isAdmin = normalizedRole === 'admin'
  const isCustodian = normalizedRole === 'custodian'

  useEffect(() => {
    setMenuOpen(false)
    setReportOpen(false)
    setMobileOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!menuOpen && !reportOpen) return undefined
    const handleOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false)
      }
      if (reportRef.current && !reportRef.current.contains(e.target)) {
        setReportOpen(false)
      }
    }
    const handleEscape = (e) => {
      if (e.key === 'Escape') {
        setMenuOpen(false)
        setReportOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [menuOpen, reportOpen])

  const handleSignOut = async () => {
    setMenuOpen(false)
    setMobileOpen(false)
    try {
      await signOut()
      toast.success('Signed out')
      navigate('/login', { replace: true, state: null })
    } catch (err) {
      toast.error(err?.message || 'Sign out failed')
    }
  }

  const linkClass = (path) => {
    const active = location.pathname === path || (path !== '/' && location.pathname.startsWith(path))
    return `relative px-2 py-1.5 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
      active
        ? 'bg-primary-50 text-primary-700 dark:bg-primary-950/70 dark:text-primary-300 after:absolute after:inset-x-2 after:-bottom-0.5 after:h-0.5 after:rounded-full after:bg-primary-600 dark:after:bg-primary-400'
        : 'text-[#516266] hover:text-[#132A2E] hover:bg-[#F2EDE4] dark:text-[#9BA4AC] dark:hover:text-[#F3EFEA] dark:hover:bg-[#22272E]'
    }`
  }

  const initials = getUserInitials(profile, user)
  const displayName =
    String(profile?.full_name || user?.user_metadata?.full_name || '').trim() || 'Campus Account'
  const reportActive = location.pathname === '/report-lost' || location.pathname === '/report-found'

  return (
    <>
    <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[#faf6ee] dark:bg-[#0d171c] transition-colors duration-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between gap-4">
          <Link
            to="/"
            onClick={() => setMobileOpen(false)}
            className="flex items-center gap-2.5 shrink-0 group"
          >
            <img
              src={`${import.meta.env.BASE_URL}logo.png`}
              alt="Find MY Item logo"
              className="h-9 w-9 rounded-xl object-contain bg-white p-0.5 border border-[#E7E1D8] dark:border-[#2A3038] shadow-sm"
            />
            <div className="leading-tight">
              <span className="font-display text-lg font-semibold tracking-tight text-[#132A2E] dark:text-[#F3EFEA]">
                Find <span className="text-[var(--accent)]">MY</span> Item
              </span>
              <p className="hidden sm:block text-[10px] font-medium text-[#516266] dark:text-[#9BA4AC]">
                Campus lost &amp; found
              </p>
            </div>
          </Link>

          {/* Primary Navigation */}
          <nav className="hidden md:flex items-center gap-1">
            <Link to="/browse" className={linkClass('/browse')}>
              Browse
            </Link>
            <Link to="/returned" className={linkClass('/returned')}>
              Returned
            </Link>

            <div className="relative" ref={reportRef}>
              <button
                type="button"
                onClick={() => setReportOpen((prev) => !prev)}
                aria-expanded={reportOpen}
                aria-haspopup="menu"
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  reportActive
                    ? 'bg-primary-50 text-primary-700 dark:bg-primary-950/70 dark:text-primary-300'
                    : 'text-[#516266] hover:text-[#132A2E] hover:bg-[#F2EDE4] dark:text-[#9BA4AC] dark:hover:text-[#F3EFEA] dark:hover:bg-[#22272E]'
                }`}
              >
                Report
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${reportOpen ? 'rotate-180' : ''}`} />
              </button>
              {reportOpen && (
                <div
                  role="menu"
                  className="absolute left-0 mt-2 w-52 rounded-xl border border-[#E7E1D8] dark:border-[#2A3038] bg-white dark:bg-[#1A1E23] shadow-lg py-1.5 z-50 animate-fade-up"
                >
                  <Link
                    to="/report-lost"
                    role="menuitem"
                    onClick={() => setReportOpen(false)}
                    className="block px-4 py-2 text-sm text-[#132A2E] dark:text-[#F3EFEA] hover:bg-[#F2EDE4] dark:hover:bg-[#22272E]"
                  >
                    I lost something
                  </Link>
                  <Link
                    to="/report-found"
                    role="menuitem"
                    onClick={() => setReportOpen(false)}
                    className="block px-4 py-2 text-sm text-[#132A2E] dark:text-[#F3EFEA] hover:bg-[#F2EDE4] dark:hover:bg-[#22272E]"
                  >
                    I found something
                  </Link>
                </div>
              )}
            </div>

            <Link
              to="/leaderboard"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold transition-all whitespace-nowrap ${
                location.pathname === '/leaderboard'
                  ? 'bg-accent-500 text-white shadow-sm'
                  : 'border border-accent-500/30 bg-accent-50/70 text-accent-700 hover:bg-accent-100 dark:border-accent-400/30 dark:bg-accent-500/15 dark:text-accent-400 dark:hover:bg-accent-500/25'
              }`}
            >
              <Trophy className="h-3.5 w-3.5" />
              Leaderboard
            </Link>

            {user && (
              <>
                <Link to="/my-reports" className={linkClass('/my-reports')}>
                  My Reports
                </Link>
                <Link to="/my-claims" className={linkClass('/my-claims')}>
                  My Claims
                </Link>
                <Link to="/notifications" className={linkClass('/notifications')}>
                  Notifications
                </Link>
              </>
            )}

            {(isAdmin || isCustodian) && (
              <>
                <Link to="/custodian/dropoffs" className={linkClass('/custodian/dropoffs')}>
                  Drop-offs
                </Link>
                <Link
                  to={isAdmin ? '/admin' : '/custodian/handover'}
                  className={linkClass(isAdmin ? '/admin' : '/custodian')}
                >
                  {isAdmin ? 'Admin' : 'Handover'}
                </Link>
              </>
            )}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E7E1D8] dark:border-[#2A3038] bg-white dark:bg-[#1A1E23] text-[#132A2E] dark:text-[#F3EFEA] hover:bg-[#F2EDE4] dark:hover:bg-[#22272E] transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              {isDark ? <Sun className="h-4 w-4 text-accent-400" /> : <Moon className="h-4 w-4" />}
            </button>

            {user ? (
              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setMenuOpen((prev) => !prev)}
                  aria-label="Open account menu"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-primary-700/20 dark:border-primary-400/30 bg-primary-600 text-white text-xs font-bold shadow-sm hover:bg-primary-700 transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 overflow-hidden"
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
                    className="absolute right-0 mt-2 w-60 max-w-[calc(100vw-2rem)] rounded-2xl border border-[var(--border)] bg-white dark:bg-[#182932] shadow-lg py-2 z-50 animate-fade-up"
                  >
                    <div className="px-4 py-2.5 border-b border-[#E7E1D8] dark:border-[#2A3038]">
                      <p className="text-sm font-semibold text-[#132A2E] dark:text-[#F3EFEA] truncate">
                        {displayName}
                      </p>
                      <span className="mt-1 inline-block rounded-md bg-primary-50 dark:bg-primary-950/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary-700 dark:text-primary-300">
                        {normalizedRole || 'member'}
                      </span>
                    </div>

                    <div className="py-1">
                      <Link
                        to="/member"
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-sm text-[#132A2E] dark:text-[#F3EFEA] hover:bg-[#F2EDE4] dark:hover:bg-[#22272E] transition-colors"
                      >
                        <LayoutDashboard className="h-4 w-4 text-[#516266] dark:text-[#9BA4AC]" />
                        Dashboard
                      </Link>
                      <Link
                        to="/my-reports"
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-sm text-[#132A2E] dark:text-[#F3EFEA] hover:bg-[#F2EDE4] dark:hover:bg-[#22272E] transition-colors"
                      >
                        <FileText className="h-4 w-4 text-[#516266] dark:text-[#9BA4AC]" />
                        My Reports
                      </Link>
                      <Link
                        to="/matches"
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-sm text-[#132A2E] dark:text-[#F3EFEA] hover:bg-[#F2EDE4] dark:hover:bg-[#22272E] transition-colors"
                      >
                        <Sparkles className="h-4 w-4 text-[#516266] dark:text-[#9BA4AC]" />
                        Matches
                      </Link>
                      <Link
                        to="/leaderboard"
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-sm text-[#132A2E] dark:text-[#F3EFEA] hover:bg-[#F2EDE4] dark:hover:bg-[#22272E] transition-colors"
                      >
                        <Trophy className="h-4 w-4 text-[#516266] dark:text-[#9BA4AC]" />
                        Leaderboard
                      </Link>
                      <Link
                        to="/profile"
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-sm text-[#132A2E] dark:text-[#F3EFEA] hover:bg-[#F2EDE4] dark:hover:bg-[#22272E] transition-colors"
                      >
                        <UserIcon className="h-4 w-4 text-[#516266] dark:text-[#9BA4AC]" />
                        Profile
                      </Link>
                      <Link
                        to="/settings"
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 px-4 py-2 text-sm text-[#132A2E] dark:text-[#F3EFEA] hover:bg-[#F2EDE4] dark:hover:bg-[#22272E] transition-colors"
                      >
                        <Settings className="h-4 w-4 text-[#516266] dark:text-[#9BA4AC]" />
                        Account Settings
                      </Link>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          toggleTheme()
                          setMenuOpen(false)
                        }}
                        className="w-full flex items-center justify-between px-4 py-2 text-sm text-[#132A2E] dark:text-[#F3EFEA] hover:bg-[#F2EDE4] dark:hover:bg-[#22272E] transition-colors"
                      >
                        <span className="flex items-center gap-2.5">
                          {isDark ? (
                            <Sun className="h-4 w-4 text-accent-400" />
                          ) : (
                            <Moon className="h-4 w-4 text-[#516266]" />
                          )}
                          Theme: {isDark ? 'Dark' : 'Light'}
                        </span>
                      </button>
                    </div>

                    <div className="pt-1 border-t border-[#E7E1D8] dark:border-[#2A3038]">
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
                  className="rounded-lg px-3 py-1.5 text-sm font-medium text-[#132A2E] dark:text-[#F3EFEA] hover:bg-[#F2EDE4] dark:hover:bg-[#22272E] transition-colors"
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
              className="md:hidden inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[#E7E1D8] dark:border-[#2A3038] text-[#132A2E] dark:text-[#F3EFEA] hover:bg-[#F2EDE4] dark:hover:bg-[#22272E] transition-colors"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>
      </div>

      {mobileOpen && (
        <div className="md:hidden border-t border-[#E7E1D8] dark:border-[#2A3038] bg-[#FAF8F5] dark:bg-[#121518] px-4 py-3 space-y-2 animate-fade-up">
          <div className="grid grid-cols-2 gap-1.5">
            <Link to="/browse" onClick={() => setMobileOpen(false)} className={`${linkClass('/browse')} min-h-[44px] inline-flex items-center`}>
              Browse
            </Link>
            <Link to="/returned" onClick={() => setMobileOpen(false)} className={`${linkClass('/returned')} min-h-[44px] inline-flex items-center`}>
              Returned
            </Link>
            <Link to="/report-lost" onClick={() => setMobileOpen(false)} className={`${linkClass('/report-lost')} min-h-[44px] inline-flex items-center`}>
              Report Lost
            </Link>
            <Link to="/report-found" onClick={() => setMobileOpen(false)} className={`${linkClass('/report-found')} min-h-[44px] inline-flex items-center`}>
              Report Found
            </Link>
            <Link
              to="/leaderboard"
              onClick={() => setMobileOpen(false)}
              className={`min-h-[44px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                location.pathname === '/leaderboard'
                  ? 'bg-accent-500 text-white'
                  : 'border border-accent-500/30 bg-accent-50/70 text-accent-700 hover:bg-accent-100 dark:border-accent-400/30 dark:bg-accent-500/15 dark:text-accent-400 dark:hover:bg-accent-500/25'
              }`}
            >
              <Trophy className="h-3.5 w-3.5" />
              Leaderboard
            </Link>

            {user && (
              <>
                <Link to="/my-reports" onClick={() => setMobileOpen(false)} className={`${linkClass('/my-reports')} min-h-[44px] inline-flex items-center`}>
                  My Reports
                </Link>
                <Link to="/my-claims" onClick={() => setMobileOpen(false)} className={`${linkClass('/my-claims')} min-h-[44px] inline-flex items-center`}>
                  My Claims
                </Link>
                <Link to="/notifications" onClick={() => setMobileOpen(false)} className={`${linkClass('/notifications')} min-h-[44px] inline-flex items-center`}>
                  Notifications
                </Link>
              </>
            )}
            {(isAdmin || isCustodian) && (
              <>
                <Link to="/custodian/dropoffs" onClick={() => setMobileOpen(false)} className={`${linkClass('/custodian/dropoffs')} min-h-[44px] inline-flex items-center`}>
                  Drop-offs
                </Link>
                <Link
                  to={isAdmin ? '/admin' : '/custodian/handover'}
                  onClick={() => setMobileOpen(false)}
                  className={`${linkClass(isAdmin ? '/admin' : '/custodian')} min-h-[44px] inline-flex items-center`}
                >
                  {isAdmin ? 'Admin' : 'Handover'}
                </Link>
              </>
            )}
          </div>
          {!user && (
            <div className="pt-2 border-t border-[#E7E1D8] dark:border-[#2A3038] flex gap-2">
              <Link
                to="/login"
                onClick={() => setMobileOpen(false)}
                className="flex-1 min-h-[44px] inline-flex items-center justify-center rounded-lg border border-[#D6CFC4] dark:border-[#363D47] px-3 py-1.5 text-sm font-medium text-[#132A2E] dark:text-[#F3EFEA]"
              >
                Login
              </Link>
              <Link
                to="/register"
                onClick={() => setMobileOpen(false)}
                className="flex-1 min-h-[44px] inline-flex items-center justify-center rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-medium text-white"
              >
                Sign Up
              </Link>
            </div>
          )}
        </div>
      )}
      </header>
      {user && (
        <nav
          aria-label="Mobile bottom navigation"
          className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[var(--border)] bg-[#faf6ee] dark:bg-[#0d171c] grid grid-cols-5"
        >
          {[
            { to: '/', label: 'Home', Icon: Home },
            { to: '/browse', label: 'Browse', Icon: Search },
            { to: '/report-lost', label: 'Report', Icon: PlusCircle },
            { to: '/my-claims', label: 'Claims', Icon: ClipboardList },
            { to: '/returned', label: 'Returned', Icon: CheckCircle2 },
          ].map(({ to, label, Icon }) => {
            const active = to === '/' ? location.pathname === '/' : location.pathname.startsWith(to)
            return (
              <Link
                key={to}
                to={to}
                className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                  active
                    ? 'text-primary-600 dark:text-primary-400'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{label}</span>
              </Link>
            )
          })}
        </nav>
      )}
    </>
  )
}
