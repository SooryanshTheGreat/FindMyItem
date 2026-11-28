import { useState } from 'react'
import { Routes, Route, Link, Navigate } from 'react-router-dom'
import { Toaster } from 'sonner'
import { AuthProvider, useAuth } from './contexts/AuthContext'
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
import LoginPage from './pages/LoginPage'
import MatchDetails from './pages/MatchDetails'
import MatchingResults from './pages/MatchingResults'

/**
 * App — the merged shell.
 *
 * Two contributors' route trees are preserved in full:
 *  - Items & matching (Member 2): /browse, /item/:id, /report-lost,
 *    /report-found, /matches/:itemId.
 *  - Claims, handover, inventory, admin (Members 1 & 3): /matches (ranked
 *    results), /match-details/:lostItemId, /claim/:itemId, /my-claims,
 *    /custodian/*, /admin/*.
 *
 * `/matches/:itemId` and `/matches/:lostItemId` were the same URL pattern from
 * opposite sides of the merge, so Member 3's breakdown page moved one path
 * segment to `/match-details/:lostItemId`; `/matches/:itemId` keeps the
 * documented items-page contract and every link was updated.
 *
 * In demo mode there is no Supabase session, so the app renders a demo shell
 * with the items/matching routes against the in-memory store and no
 * <AuthProvider> (restoring a session would hang against no credentials).
 */
export default function App() {
  return DEMO_MODE ? <DemoApp /> : <LiveApp />
}

/* -------------------------------------------------------------------------- */
/* Shared pieces                                                              */
/* -------------------------------------------------------------------------- */

function Placeholder({ title }) {
  return (
    <div className="max-w-3xl mx-auto p-8">
      <h1 className="text-2xl font-bold text-slate-900 mb-2">{title}</h1>
      <p className="text-sm text-slate-500">This screen has not been built yet.</p>
    </div>
  )
}

const AccessDenied = () => (
  <div className="max-w-lg mx-auto p-10 text-center">
    <h1 className="text-3xl font-bold text-slate-900 mb-3">Access Denied</h1>
    <p className="text-slate-600 mb-6">
      Your current account does not have permission to view this page.
    </p>
    <div className="flex justify-center gap-4 text-sm font-medium">
      <Link to="/matches" className="text-primary-600 hover:underline">
        Go to Matches
      </Link>
      <Link to="/login" className="text-primary-600 hover:underline">
        Switch Account
      </Link>
    </div>
  </div>
)

/** Staff screens need Supabase rows that demo mode does not have. */
const DemoUnavailable = () => (
  <div className="max-w-2xl mx-auto p-10">
    <h1 className="text-2xl font-bold text-slate-900 mb-3">Not available in demo mode</h1>
    <p className="text-slate-600 mb-4">
      Claims, handover, inventory and admin screens read real Supabase tables. Demo mode runs on an
      in-memory store, so only browsing, reporting and matching are wired here.
    </p>
    <Link to="/browse" className="text-primary-600 hover:underline font-medium">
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
          <h2 className="text-lg font-semibold text-slate-900">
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
  const { user, role, loading } = useAuth()
  if (loading) {
    return (
      <div className="max-w-4xl mx-auto p-6 text-sm text-slate-500">Checking session...</div>
    )
  }
  if (!user) {
    return <Navigate to="/login" replace />
  }
  if (allowedRoles && !allowedRoles.includes(normalizeRole(role))) {
    return <Navigate to="/unauthorized" replace />
  }
  return children
}

function LiveNavBar() {
  const { user, role } = useAuth()
  const isAdmin = normalizeRole(role) === 'ADMIN'
  const isCustodian = normalizeRole(role) === 'CUSTODIAN'

  return (
    <nav className="bg-white shadow-sm border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between h-16 items-center gap-4">
          <div className="flex items-center space-x-6 overflow-x-auto">
            <Link to="/" className="text-xl font-bold text-primary-600 shrink-0">
              Find My Item
            </Link>
            <div className="hidden space-x-4 md:flex items-center text-sm shrink-0">
              <Link to="/browse" className="text-slate-600 hover:text-slate-900 font-medium">
                Browse
              </Link>
              <Link to="/report-lost" className="text-slate-600 hover:text-slate-900 font-medium">
                Report Lost
              </Link>
              <Link to="/report-found" className="text-slate-600 hover:text-slate-900 font-medium">
                Report Found
              </Link>
              <Link to="/matches" className="text-slate-600 hover:text-slate-900 font-medium">
                Matches
              </Link>
              <Link to="/my-claims" className="text-slate-600 hover:text-slate-900 font-medium">
                My Claims
              </Link>
              {(isCustodian || isAdmin) && (
                <>
                  <Link
                    to="/custodian/handover"
                    className="text-slate-600 hover:text-slate-900 font-medium"
                  >
                    Handover
                  </Link>
                  <Link
                    to="/custodian/inventory"
                    className="text-slate-600 hover:text-slate-900 font-medium"
                  >
                    Inventory
                  </Link>
                </>
              )}
              {isAdmin && (
                <>
                  <Link to="/admin" className="text-slate-600 hover:text-slate-900 font-medium">
                    Admin
                  </Link>
                  <Link
                    to="/admin/claims"
                    className="text-slate-600 hover:text-slate-900 font-medium"
                  >
                    Claims Review
                  </Link>
                  <Link
                    to="/admin/audit"
                    className="text-slate-600 hover:text-slate-900 font-medium"
                  >
                    Audit Log
                  </Link>
                </>
              )}
            </div>
          </div>
          <div className="shrink-0 text-sm">
            <Link
              to="/login"
              className="bg-primary-600 text-white px-3 py-1.5 rounded-lg hover:bg-primary-700 font-medium"
            >
              {user ? `${user.email} (${role || 'MEMBER'})` : 'Login'}
            </Link>
          </div>
        </div>
      </div>
    </nav>
  )
}

const MEMBER_ROLES = ['MEMBER', 'CUSTODIAN', 'ADMIN']
const STAFF_ROLES = ['CUSTODIAN', 'ADMIN']

function LiveRoutes() {
  return (
    <Routes>
      {/* Public / Auth */}
      <Route
        path="/"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <MatchingResults />
          </RequireRole>
        }
      />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<LoginPage initialMode="register" />} />
      <Route path="/unauthorized" element={<AccessDenied />} />

      {/* Member — items & matching */}
      <Route path="/member" element={<Placeholder title="Member Dashboard" />} />
      <Route path="/browse" element={<BrowseItemsPanel />} />
      <Route path="/item/:id" element={<ItemDetailPage />} />
      <Route path="/report-lost" element={<FormPage mode={ITEM_TYPES.LOST} />} />
      <Route path="/report-found" element={<FormPage mode={ITEM_TYPES.FOUND} />} />
      <Route
        path="/matches"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <MatchingResults />
          </RequireRole>
        }
      />
      <Route path="/matches/:itemId" element={<ItemMatchesPage />} />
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
      <Route path="/my-reports" element={<Placeholder title="My Reports" />} />
      <Route
        path="/my-claims"
        element={
          <RequireRole allowedRoles={MEMBER_ROLES}>
            <ClaimStatus />
          </RequireRole>
        }
      />
      <Route path="/notifications" element={<Placeholder title="Notifications" />} />
      <Route path="/profile" element={<Placeholder title="Profile" />} />

      {/* Custodian */}
      <Route path="/custodian" element={<Placeholder title="Custodian Dashboard" />} />
      <Route path="/custodian/incoming" element={<Placeholder title="Incoming Items" />} />
      <Route
        path="/custodian/inventory"
        element={
          <RequireRole allowedRoles={STAFF_ROLES}>
            <InventoryManagement />
          </RequireRole>
        }
      />
      <Route path="/custodian/receive" element={<Placeholder title="Receive Item" />} />
      <Route
        path="/custodian/handover"
        element={
          <RequireRole allowedRoles={STAFF_ROLES}>
            <HandoverPanel />
          </RequireRole>
        }
      />
      <Route path="/custodian/history" element={<Placeholder title="Handover History" />} />

      {/* Admin */}
      <Route
        path="/admin"
        element={
          <RequireRole allowedRoles={['ADMIN']}>
            <AdminDashboard />
          </RequireRole>
        }
      />
      <Route path="/admin/reports" element={<Placeholder title="All Reports" />} />
      <Route path="/admin/items" element={<Placeholder title="Manage Items" />} />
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
      <Route path="/admin/reconciliation" element={<Placeholder title="Reconciliation" />} />
      <Route path="/admin/users" element={<Placeholder title="User Management" />} />

      {/* Fallback */}
      <Route path="*" element={<Placeholder title="404 Not Found" />} />
    </Routes>
  )
}

function LiveApp() {
  return (
    <AuthProvider>
      <Toaster position="top-right" richColors />
      <div className="min-h-screen bg-slate-50">
        <LiveNavBar />
        <LiveRoutes />
      </div>
    </AuthProvider>
  )
}

/* -------------------------------------------------------------------------- */
/* Demo app (in-memory store, no Supabase)                                    */
/* -------------------------------------------------------------------------- */

function DemoApp() {
  return (
    <div className="min-h-screen bg-slate-50">
      <nav className="bg-white shadow-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16 items-center">
            <div className="flex items-center space-x-6">
              <Link to="/" className="text-2xl font-bold text-primary-600">
                Find My Item
              </Link>
              <span
                className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-amber-800"
                title="Running on in-memory demo data — no Supabase connection"
              >
                Demo mode
              </span>
              <div className="hidden space-x-4 md:flex">
                <Link to="/browse" className="text-slate-600 hover:text-slate-900 font-medium">
                  Browse Items
                </Link>
                <Link to="/report-lost" className="text-slate-600 hover:text-slate-900 font-medium">
                  Report Lost
                </Link>
                <Link
                  to="/report-found"
                  className="text-slate-600 hover:text-slate-900 font-medium"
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

      <Toaster position="top-right" richColors />
    </div>
  )
}
