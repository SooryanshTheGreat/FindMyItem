import { Link, useLocation } from 'react-router-dom'
import { ClipboardCheck, FileSearch, KeyRound, LayoutDashboard, PackageCheck } from 'lucide-react'
import { SceneBackground } from '../common/SceneBackground'

const ADMIN_NAV = [
  { to: '/admin', label: 'Overview', icon: LayoutDashboard },
  { to: '/admin/claims', label: 'Pending Claims', icon: ClipboardCheck },
  { to: '/admin/inventory', label: 'Item Inventory', icon: PackageCheck },
  { to: '/custodian/handover', label: 'Handover OTP', icon: KeyRound },
  { to: '/admin/audit', label: 'Audit Logs', icon: FileSearch },
]

export default function AdminLayout({ children }) {
  const location = useLocation()

  return (
    <div className="relative min-h-[calc(100vh-4rem)]">
      <SceneBackground scene="quad" intensity="faint" />
      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
      <div className="flex flex-col lg:flex-row gap-6">
        <aside className="lg:w-60 shrink-0">
          <div className="rounded-2xl border border-[#E7E1D8] dark:border-[#2A3038] bg-white dark:bg-[#1A1E23] p-3 shadow-sm space-y-2">
            <div className="flex items-center gap-2.5 px-3 py-2 border-b border-[#E7E1D8] dark:border-[#2A3038]">
              <img
                src={`${import.meta.env.BASE_URL}logo.png`}
                alt="Find MY Item logo"
                className="h-7 w-7 rounded-lg object-contain bg-white p-0.5 border border-[#E7E1D8] dark:border-[#2A3038]"
              />
              <div>
                <p className="font-display text-xs font-semibold text-[#132A2E] dark:text-[#F3EFEA] leading-tight">
                  Find MY Item
                </p>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#516266] dark:text-[#9BA4AC]">
                  Admin Workspace
                </p>
              </div>
            </div>
            <nav className="flex flex-wrap lg:flex-col gap-1.5">
              {ADMIN_NAV.map((item) => {
                const Icon = item.icon
                const active = location.pathname === item.to
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-primary-600 text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </Link>
                )
              })}
            </nav>
          </div>
        </aside>
        <main className="flex-1 min-w-0">{children}</main>
      </div>
      </div>
    </div>
  )
}
