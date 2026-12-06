import { useState } from 'react'
import { Routes, Route, Link, Navigate, useLocation } from 'react-router-dom'
import { Toaster } from 'sonner'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { ThemeProvider, useTheme } from './contexts/ThemeContext'
import Navbar from './components/layout/NavBar'
import Footer from './components/layout/Footer'
import { ART_SCENES } from './assets/art/manifest.js'
import { DEMO_MODE } from './demo/demoMode.js'
import { BrowseItemsPanel } from './components/items/BrowseItemsPanel'
import { ReportItemForm } from './components/items/ReportItemForm'
import { SuggestedMatchesList } from './components/items/SuggestedMatchesList'
import { ItemDetailPage } from './pages/items/ItemDetailPage'
import { ItemMatchesPage } from './pages/items/ItemMatchesPage'
import { ITEM_TYPES, normalizeRole } from './utils/dbContract.js'
import AdminDashboard from './pages/AdminDashboard'
import AuditLog from './pages/AuditLog'
import ClaimForm from './pages/ClaimForm'
import ClaimsManagement from './pages/ClaimsManagement'
import ClaimStatus from './pages/ClaimStatus'
import HandoverPanel from './pages/HandoverPanel'
import InventoryManagement from './pages/InventoryManagement'
import LandingPage from './pages/LandingPage'
import LeaderboardPage from './pages/LeaderboardPage'
import LoginPage from './pages/LoginPage'
import MatchDetails from './pages/MatchDetails'
import MatchingResults from './pages/MatchingResults'
import MemberDashboard from './pages/MemberDashboard'
import MyReportsPage from './pages/MyReportsPage'
import NotificationsPage from './pages/NotificationsPage'
import ProfilePage from './pages/ProfilePage'
import ReceiptPage from './pages/ReceiptPage'
import ReturnedItemsPage from './pages/ReturnedItemsPage'
import CustodianDropoffsPage from './pages/CustodianDropoffsPage'
import { SceneBackground } from './components/common/SceneBackground'

export default function App() {
  return (
    <ThemeProvider>
      {DEMO_MODE ? <DemoApp /> : <LiveApp />}
    </ThemeProvider>
  )
}

/* -------------------------------------------------------------------------- */
/* Shared pieces                                                              */
/* -------------------------------------------------------------------------- */

function Placeholder({ title }) {
  return (
    <div className="relative min-h-[60vh] flex items-center justify-center p-8">
      <SceneBackground scene="robot" intensity="faint" />
      <div className="relative z-10 max-w-md w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center shadow-sm space-y-3">
        <img
          src={ART_SCENES.robot.widths[640].webp}
          alt="Campus robot statue"
          className="mx-auto h-28 w-44 rounded-xl object-cover opacity-90 robot-float"
        />
        <h1 className="font-display text-2xl font-bold text-[var(--text)]">{title}</h1>
        <p className="text-sm text-[var(--text-muted)]">The robot is searching for that page.</p>
      </div>
    </div>
  )
}

const AccessDenied = () => (
  <div className="max-w-lg mx-auto p-10 text-center">
    <h1 className="text-3xl font-bold text-slate-900 dark:text-white mb-3">Access Denied</h1>
    <p className="text-slate-600 dark:text-slate-300 mb-6">
      Your current account does not have permission to view this page.
    </p>
    <div className="flex justify-center gap-4 text-sm font-medium">
      <Link to="/matches" className="text-primary-600 dark:text-primary-400 hover:underline">
        Go to Matches
      </Link>
      <Link to="/login" className="text-primary-600 dark:text-primary-400 hover:underline">
        Switch Account
      </Link>
    </div>
  </div>
)

/** Staff screens need Supabase rows that demo mode does not have. */
const DemoUnavailable = () => (
  <div className="max-w-2xl mx-auto p-10">
    <h1 className="text-2xl font-bold text-slate-900 dark:text-white mb-3">Not available in demo mode</h1>
    <p className="text-slate-600 dark:text-slate-300 mb-4">
      Claims, handover, inventory and admin screens read real Supabase tables. Demo mode runs on an
      in-memory store, so only browsing, reporting and matching are wired here.
    </p>
    <Link to="/browse" className="text-primary-600 dark:text-primary-400 hover:underline font-medium">
      Back to browse
    </Link>
  </div>
)

/**
 * Report page: the form plus the suggestions produced by that submission.
 * Stateful because the suggested matches are returned by the submit handler,
 * not derived from the route.
 */
function FormPage({ mode }) {
  const [matchResult, setMatchResult] = useState(null)

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-8">
      <ReportItemForm
        mode={mode}
        onCreated={() => setMatchResult(null)}
        onMatchesReady={setMatchResult}
      />

      {matchResult && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Suggested matches for “{matchResult.item.title}”
          </h2>
          <SuggestedMatchesList
            matches={matchResult.matches}
            sourceItem={matchResult.item}
          />
        </div>
      )}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Live app (Supabase)                                                        */
/* -------------------------------------------------------------------------- */

function RequireRole({ allowedRoles, children }) {
  const { user, profile, role, loading, profileError, actions, signOut } = useAuth()
  const location = useLocation()
  if (loading) {
    return (
      <div className="max-w-4xl mx-auto p-6 text-sm text-slate-500 dark:text-slate-400">
        Checking session...
      </div>
    )
  }
  if (!user) {
    const returnTo = `${location.pathname}${location.search || ''}`
    return <Navigate to="/login" state={{ from: returnTo }} replace />
  }
  if (!profile) {
    if (profileError) {
      return (
        <div className="max-w-lg mx-auto p-10 text-center space-y-4">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Unable to Load Profile
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Your session is active, but your profile could not be loaded. Please retry or sign in again.
          </p>
          <div className="flex justify-center gap-3">
            <button
              type="button"
              onClick={() => actions?.refreshProfile?.()}
              className="px-4 py-2 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => signOut()}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Sign Out
            </button>
          </div>
        </div>
      )
    }
    return (
      <div className="relative min-h-[50vh] flex flex-col items-center justify-center p-6 gap-3">
        <SceneBackground scene="robot" intensity="faint" />
        <img
          src={ART_SCENES.robot.widths[640].webp}
          alt="Campus robot statue"
          className="relative z-10 h-20 w-32 rounded-xl object-cover opacity-85 robot-float"
        />
        <p className="relative z-10 text-sm text-[var(--text-muted)]">The robot is searching for that page...</p>
      </div>
    )
  }
  if (allowedRoles && !allowedRoles.includes(normalizeRole(role))) {
    return <Navigate to="/unauthorized" replace />
  }
  return children
}

const MEMBER_ROLES = ['MEMBER', 'CUSTODIAN', 'ADMIN']
const STAFF_ROLES = ['CUSTODIAN', 'ADMIN']

function LiveRoutes() {
  return (
    <Routes>
      {/* Public Auth Routes Only */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<LoginPage initialMode="register" />} />
      <Route path="/reset-password" element={<LoginPage initialMode="reset" />} />

      {/* Authenticated Routes (login required for everything else) */}
      <Route
        path="/"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <LandingPage />
          </RequireRole>
        }
      />
      <Route
        path="/unauthorized"
        element={
          <RequireRole>
            <AccessDenied />
          </RequireRole>
        }
      />

      {/* Member — items & matching */}
      <Route
        path="/member"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <MemberDashboard />
          </RequireRole>
        }
      />
      <Route
        path="/browse"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <BrowseItemsPanel />
          </RequireRole>
        }
      />
      <Route
        path="/returned"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <ReturnedItemsPage />
          </RequireRole>
        }
      />
      <Route
        path="/leaderboard"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <LeaderboardPage />
          </RequireRole>
        }
      />
      <Route
        path="/item/:id"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <ItemDetailPage />
          </RequireRole>
        }
      />
      <Route
        path="/report-lost"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <FormPage mode={ITEM_TYPES.LOST} />
          </RequireRole>
        }
      />
      <Route
        path="/report-found"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <FormPage mode={ITEM_TYPES.FOUND} />
          </RequireRole>
        }
      />
      <Route
        path="/matches"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <MatchingResults />
          </RequireRole>
        }
      />
      <Route
        path="/matches/:itemId"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <ItemMatchesPage />
          </RequireRole>
        }
      />
      <Route
        path="/match-details/:lostItemId"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <MatchDetails />
          </RequireRole>
        }
      />
      <Route
        path="/claim/:itemId"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <ClaimForm />
          </RequireRole>
        }
      />
      <Route
        path="/my-reports"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <MyReportsPage />
          </RequireRole>
        }
      />
      <Route
        path="/my-claims"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <ClaimStatus />
          </RequireRole>
        }
      />
      <Route
        path="/notifications"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <NotificationsPage />
          </RequireRole>
        }
      />
      <Route
        path="/profile"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <ProfilePage />
          </RequireRole>
        }
      />
      <Route
        path="/settings"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <ProfilePage />
          </RequireRole>
        }
      />

      <Route
        path="/receipt/:receiptId"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <ReceiptPage />
          </RequireRole>
        }
      />

      {/* Custodian */}
      <Route
        path="/custodian"
        element={
          <RequireRole allowedRoles={STAFF_ROLES}>
            <Navigate to="/custodian/dropoffs" replace />
          </RequireRole>
        }
      />
      <Route
        path="/custodian/dropoffs"
        element={
          <RequireRole allowedRoles={STAFF_ROLES}>
            <CustodianDropoffsPage />
          </RequireRole>
        }
      />
      <Route
        path="/custodian/inventory"
        element={
          <RequireRole allowedRoles={STAFF_ROLES}>
            <InventoryManagement />
          </RequireRole>
        }
      />
      <Route
        path="/custodian/handover"
        element={
          <RequireRole allowedRoles={STAFF_ROLES}>
            <HandoverPanel />
          </RequireRole>
        }
      />

      {/* Admin */}
      <Route
        path="/admin"
        element={
          <RequireRole allowedRoles={['ADMIN']}>
            <AdminDashboard />
          </RequireRole>
        }
      />
      <Route
        path="/admin/claims"
        element={
          <RequireRole allowedRoles={['ADMIN']}>
            <ClaimsManagement />
          </RequireRole>
        }
      />
      <Route
        path="/admin/inventory"
        element={
          <RequireRole allowedRoles={['ADMIN']}>
            <InventoryManagement />
          </RequireRole>
        }
      />
      <Route
        path="/admin/audit"
        element={
          <RequireRole allowedRoles={['ADMIN']}>
            <AuditLog />
          </RequireRole>
        }
      />

      {/* Fallback */}
      <Route
        path="*"
        element={
          <RequireRole>
            <Placeholder title="404 Not Found" />
          </RequireRole>
        }
      />
    </Routes>
  )
}

function LiveShell() {
  const { user, loading } = useAuth()
  const location = useLocation()
  return (
    <div className="min-h-screen flex flex-col bg-[var(--background)] text-[var(--text)] transition-colors duration-200">
      {!loading && user ? <Navbar /> : null}
      <div key={location.pathname} className="route-enter flex-1 pb-16 md:pb-0">
        <LiveRoutes />
      </div>
      {!loading && user ? <Footer /> : null}
    </div>
  )
}

function LiveApp() {
  const { theme } = useTheme()
  return (
    <AuthProvider>
      <Toaster position="top-right" richColors theme={theme} />
      <LiveShell />
    </AuthProvider>
  )
}

/* -------------------------------------------------------------------------- */
/* Demo app (in-memory store, no Supabase)                                    */
/* -------------------------------------------------------------------------- */

function DemoApp() {
  const { theme } = useTheme()
  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#132A2E] dark:bg-[#121518] dark:text-[#F3EFEA] transition-colors duration-200">
      <nav className="bg-white dark:bg-[#1A1E23] shadow-sm border-b border-[#E7E1D8] dark:border-[#2A3038]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16 items-center">
            <div className="flex items-center space-x-6">
              <Link to="/" className="text-2xl font-bold text-primary-600 dark:text-primary-400">
                Find My Item
              </Link>
              <span
                className="rounded-full bg-amber-100 dark:bg-amber-900/40 px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300"
                title="Running on in-memory demo data — no Supabase connection"
              >
                Demo mode
              </span>
              <div className="hidden space-x-4 md:flex">
                <Link to="/browse" className="text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-medium">
                  Browse Items
                </Link>
                <Link to="/report-lost" className="text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-medium">
                  Report Lost
                </Link>
                <Link
                  to="/report-found"
                  className="text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-medium"
                >
                  Report Found
                </Link>
              </div>
            </div>
          </div>
        </div>
      </nav>

      <Routes>
        <Route path="/" element={<Navigate to="/browse" replace />} />
        <Route path="/login" element={<Placeholder title="Login" />} />
        <Route path="/register" element={<Placeholder title="Register" />} />
        <Route path="/unauthorized" element={<AccessDenied />} />

        <Route path="/browse" element={<BrowseItemsPanel />} />
        <Route path="/item/:id" element={<ItemDetailPage />} />
        <Route path="/report-lost" element={<FormPage mode={ITEM_TYPES.LOST} />} />
        <Route path="/report-found" element={<FormPage mode={ITEM_TYPES.FOUND} />} />
        <Route path="/matches" element={<Placeholder title="Possible Matches" />} />
        <Route path="/matches/:itemId" element={<ItemMatchesPage />} />

        <Route path="/my-reports" element={<Placeholder title="My Reports" />} />
        <Route path="/my-claims" element={<DemoUnavailable />} />
        <Route path="/claim/:itemId" element={<DemoUnavailable />} />
        <Route path="/notifications" element={<Placeholder title="Notifications" />} />
        <Route path="/profile" element={<Placeholder title="Profile" />} />

        <Route path="/custodian/*" element={<DemoUnavailable />} />
        <Route path="/admin/*" element={<DemoUnavailable />} />

        <Route path="*" element={<Placeholder title="404 Not Found" />} />
      </Routes>

      <Toaster position="top-right" richColors theme={theme} />
    </div>
  )
}
