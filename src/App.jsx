import { Routes, Route, Link } from 'react-router-dom'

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

function App() {
  return (
    <div className="min-h-screen bg-slate-50">
      {/* Simple navigation bar */}
      <nav className="bg-white shadow-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16 items-center">
            <div className="flex items-center space-x-8">
              <Link to="/" className="text-2xl font-bold text-primary-600">
                Find My Item
              </Link>
              <div className="hidden space-x-4 md:flex">
                <Link to="/browse" className="text-slate-600 hover:text-slate-900 font-medium">Browse Items</Link>
                <Link to="/report-lost" className="text-slate-600 hover:text-slate-900 font-medium">Report Lost</Link>
                <Link to="/report-found" className="text-slate-600 hover:text-slate-900 font-medium">Report Found</Link>
                <Link to="/login" className="bg-primary-600 text-white px-4 py-2 rounded-lg hover:bg-primary-700 font-medium">
                  Login
                </Link>
              </div>
            </div>
          </div>
        </div>
      </nav>

      <Routes>
        {/* Public / Auth */}
        <Route path="/" element={<Placeholder title="Home" />} />
        <Route path="/login" element={<Placeholder title="Login" />} />
        <Route path="/register" element={<Placeholder title="Register" />} />
        <Route path="/unauthorized" element={<Placeholder title="Access Denied" />} />

        {/* Member */}
        <Route path="/member" element={<Placeholder title="Member Dashboard" />} />
        <Route path="/browse" element={<Placeholder title="Browse Items" />} />
        <Route path="/item/:id" element={<Placeholder title="Item Details" />} />
        <Route path="/report-lost" element={<Placeholder title="Report Lost" />} />
        <Route path="/report-found" element={<Placeholder title="Report Found" />} />
        <Route path="/matches" element={<Placeholder title="Possible Matches" />} />
        <Route path="/claim/:itemId" element={<Placeholder title="Submit Claim" />} />
        <Route path="/my-reports" element={<Placeholder title="My Reports" />} />
        <Route path="/my-claims" element={<Placeholder title="My Claims" />} />
        <Route path="/notifications" element={<Placeholder title="Notifications" />} />
        <Route path="/profile" element={<Placeholder title="Profile" />} />

        {/* Custodian */}
        <Route path="/custodian" element={<Placeholder title="Custodian Dashboard" />} />
        <Route path="/custodian/incoming" element={<Placeholder title="Incoming Items" />} />
        <Route path="/custodian/inventory" element={<Placeholder title="Inventory" />} />
        <Route path="/custodian/receive" element={<Placeholder title="Receive Item" />} />
        <Route path="/custodian/handover" element={<Placeholder title="Handover Verification" />} />
        <Route path="/custodian/history" element={<Placeholder title="Handover History" />} />

        {/* Admin */}
        <Route path="/admin" element={<Placeholder title="Admin Dashboard" />} />
        <Route path="/admin/reports" element={<Placeholder title="All Reports" />} />
        <Route path="/admin/items" element={<Placeholder title="Manage Items" />} />
        <Route path="/admin/claims" element={<Placeholder title="Claims Review" />} />
        <Route path="/admin/inventory" element={<Placeholder title="Inventory Management" />} />
        <Route path="/admin/audit" element={<Placeholder title="Audit Logs" />} />
        <Route path="/admin/reconciliation" element={<Placeholder title="Reconciliation" />} />
        <Route path="/admin/users" element={<Placeholder title="User Management" />} />

        {/* Fallback */}
        <Route path="*" element={<Placeholder title="404 Not Found" />} />
      </Routes>
    </div>
  )
}

export default App
