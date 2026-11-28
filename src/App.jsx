import { Routes, Route, Link, Navigate } from 'react-router-dom'
import { Toaster } from 'sonner'
import { AuthProvider, useAuth } from './contexts/AuthContext'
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

// Placeholder pages to establish routing skeleton
const Placeholder = ({ title }) => (
  <div className="min-h-screen flex items-center justify-center">
    <div className="text-center">
      <h1 className="text-3xl font-bold text-slate-900 mb-4">{title}</h1>
      <p className="text-slate-500 mb-6">This page is under construction.</p>
      <Link to="/" className="text-primary-600 hover:underline font-medium">
        ← Back to Home
      </Link>
    </div>
  </div>
)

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

function RequireRole({ allowedRoles, children }) {
  const { user, role, loading } = useAuth()
  if (loading) {
    return (
      <div className="max-w-4xl mx-auto p-6 text-sm text-slate-500">
        Checking session...
      </div>
    )
  }
  if (!user) {
    return <Navigate to="/login" replace />
  }
  if (allowedRoles && !allowedRoles.includes(role)) {
    return <Navigate to="/unauthorized" replace />
  }
  return children
}

function NavBar() {
  const { user, role } = useAuth()
  const isAdmin = role === 'ADMIN'
  const isCustodian = role === 'CUSTODIAN'

  return (
    <nav className="bg-white shadow-sm border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between h-16 items-center gap-4">
          <div className="flex items-center space-x-6 overflow-x-auto">
            <Link to="/" className="text-xl font-bold text-primary-600 shrink-0">
              Find My Item
            </Link>
            <div className="hidden space-x-4 md:flex items-center text-sm shrink-0">
              <Link to="/matches" className="text-slate-600 hover:text-slate-900 font-medium">Matches</Link>
              <Link to="/my-claims" className="text-slate-600 hover:text-slate-900 font-medium">My Claims</Link>
              {(isCustodian || isAdmin) && (
                <>
                  <Link to="/custodian/handover" className="text-slate-600 hover:text-slate-900 font-medium">Handover</Link>
                  <Link to="/custodian/inventory" className="text-slate-600 hover:text-slate-900 font-medium">Inventory</Link>
                </>
              )}
              {isAdmin && (
                <>
                  <Link to="/admin" className="text-slate-600 hover:text-slate-900 font-medium">Admin</Link>
                  <Link to="/admin/claims" className="text-slate-600 hover:text-slate-900 font-medium">Claims Review</Link>
                  <Link to="/admin/audit" className="text-slate-600 hover:text-slate-900 font-medium">Audit Log</Link>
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

function App() {
  return (
    <AuthProvider>
      <Toaster position="top-right" richColors />
      <div className="min-h-screen bg-slate-50">
        <NavBar />

        <Routes>
          {/* Public / Auth */}
          <Route
            path="/"
            element={
              <RequireRole allowedRoles={['MEMBER', 'CUSTODIAN', 'ADMIN']}>
                <MatchingResults />
              </RequireRole>
            }
          />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<Placeholder title="Register" />} />
          <Route path="/unauthorized" element={<AccessDenied />} />

          {/* Member */}
          <Route path="/member" element={<Placeholder title="Member Dashboard" />} />
          <Route path="/browse" element={<Placeholder title="Browse Items" />} />
          <Route path="/item/:id" element={<Placeholder title="Item Details" />} />
          <Route path="/report-lost" element={<Placeholder title="Report Lost" />} />
          <Route path="/report-found" element={<Placeholder title="Report Found" />} />
          <Route
            path="/matches"
            element={
              <RequireRole allowedRoles={['MEMBER', 'CUSTODIAN', 'ADMIN']}>
                <MatchingResults />
              </RequireRole>
            }
          />
          <Route
            path="/matches/:lostItemId"
            element={
              <RequireRole allowedRoles={['MEMBER', 'CUSTODIAN', 'ADMIN']}>
                <MatchDetails />
              </RequireRole>
            }
          />
          <Route
            path="/claim/:itemId"
            element={
              <RequireRole allowedRoles={['MEMBER', 'CUSTODIAN', 'ADMIN']}>
                <ClaimForm />
              </RequireRole>
            }
          />
          <Route path="/my-reports" element={<Placeholder title="My Reports" />} />
          <Route
            path="/my-claims"
            element={
              <RequireRole allowedRoles={['MEMBER', 'CUSTODIAN', 'ADMIN']}>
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
              <RequireRole allowedRoles={['CUSTODIAN', 'ADMIN']}>
                <InventoryManagement />
              </RequireRole>
            }
          />
          <Route path="/custodian/receive" element={<Placeholder title="Receive Item" />} />
          <Route
            path="/custodian/handover"
            element={
              <RequireRole allowedRoles={['CUSTODIAN', 'ADMIN']}>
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
      </div>
    </AuthProvider>
  )
}

export default App
