import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  EyeOff,
  FileSearch,
  Layers,
  Lock,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'

const DEMO_STATS = [
  { label: 'Total Lost Reports', value: '142', detail: 'Campus-wide submissions' },
  { label: 'Total Found Reports', value: '118', detail: 'Logged at desks & finders' },
  { label: 'Items Returned', value: '89', detail: 'Verified OTP handovers' },
  { label: 'Successful Matches', value: '94%', detail: 'High-confidence pairing' },
]

const STEPS = [
  {
    step: '01',
    title: 'Report',
    desc: 'Submit lost or found item details with optional hidden ownership clues.',
    icon: Layers,
  },
  {
    step: '02',
    title: 'Discover',
    desc: 'Browse and filter reported belongings by category, campus spot, and date.',
    icon: Search,
  },
  {
    step: '03',
    title: 'Match',
    desc: 'Receive ranked match suggestions with transparent confidence scores.',
    icon: Sparkles,
  },
  {
    step: '04',
    title: 'Recover',
    desc: 'Verify ownership with staff and collect your item using a one-time OTP.',
    icon: CheckCircle2,
  },
]

const FEATURES = [
  {
    title: 'Smart Matching',
    desc: 'Weighted scoring across category, title, colour, location, and date.',
    icon: Sparkles,
  },
  {
    title: 'Secure Claims',
    desc: 'Hidden verification answers are never exposed publicly or to other users.',
    icon: Lock,
  },
  {
    title: 'Verified Users',
    desc: 'Role-based access separates members, desk custodians, and admins.',
    icon: ShieldCheck,
  },
  {
    title: 'Real-Time Notifications',
    desc: 'Track claim approvals, rejections, and handover readiness immediately.',
    icon: Bell,
  },
  {
    title: 'Privacy Protection',
    desc: 'Sensitive documents and private details remain masked in public listings.',
    icon: EyeOff,
  },
  {
    title: 'Transparent Item Tracking',
    desc: 'Every approval, OTP attempt, and status change is recorded in audit logs.',
    icon: FileSearch,
  },
]

export default function LandingPage() {
  return (
    <div className="space-y-16 pb-16">
      {/* Hero */}
      <section className="relative overflow-hidden border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-24">
          <div className="grid lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7 space-y-6">
              <span className="inline-flex items-center gap-2 rounded-full border border-primary-200 dark:border-primary-800 bg-primary-50 dark:bg-primary-950/60 px-3.5 py-1 text-xs font-semibold text-primary-700 dark:text-primary-300">
                <Sparkles className="h-3.5 w-3.5" />
                Campus Lost-and-Found Platform
              </span>
              <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-tight">
                Lost Something on Campus?
              </h1>
              <p className="text-lg text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
                A smarter way to reconnect lost belongings with their rightful owners. Report,
                discover, match, and recover — all in one place.
              </p>
              <div className="flex flex-wrap gap-3 pt-2">
                <Link
                  to="/report-lost"
                  className="inline-flex items-center gap-2 rounded-xl bg-primary-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-primary-700 transition-all hover:-translate-y-0.5"
                >
                  Report Lost Item
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  to="/report-found"
                  className="inline-flex items-center gap-2 rounded-xl bg-accent-500 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-accent-600 transition-all hover:-translate-y-0.5"
                >
                  Report Found Item
                </Link>
                <Link
                  to="/browse"
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#151E30] px-5 py-3 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  Browse Items
                </Link>
              </div>
            </div>

            {/* Minimalist SaaS Visual Card */}
            <div className="lg:col-span-5">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#151E30] p-6 shadow-sm space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Live Recovery Flow
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 dark:bg-emerald-900/50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    92% Match
                  </span>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/70 p-4 space-y-2">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Black Wireless Earbuds
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Library · Electronics · Matched with Shelf-A1 Custody
                  </p>
                  <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div className="h-full w-[92%] rounded-full bg-accent-500" />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="rounded-lg bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 p-2.5">
                    <p className="font-semibold text-primary-600 dark:text-primary-400">1. Claim</p>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">Hidden clue</p>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 p-2.5">
                    <p className="font-semibold text-primary-600 dark:text-primary-400">2. Approve</p>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">6-digit OTP</p>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 p-2.5">
                    <p className="font-semibold text-accent-500">3. Return</p>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">Audited</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Statistics */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">Platform Impact</h2>
          <span className="rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#151E30] px-3 py-1 text-xs font-medium text-slate-500 dark:text-slate-400">
            Sample Campus Metrics (Demo)
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {DEMO_STATS.map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#151E30] p-6 shadow-sm transition-transform hover:-translate-y-0.5"
            >
              <p className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {stat.label}
              </p>
              <p className="mt-2 text-3xl font-extrabold text-primary-600 dark:text-primary-400">
                {stat.value}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{stat.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {/* How It Works */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="text-center max-w-2xl mx-auto">
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white">How It Works</h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            Four clear steps from reporting a missing item to verified in-person handover.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {STEPS.map((item) => {
            const Icon = item.icon
            return (
              <div
                key={item.step}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#151E30] p-6 shadow-sm space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-primary-50 dark:bg-primary-950/60 text-primary-600 dark:text-primary-400">
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="text-xs font-bold text-slate-400 dark:text-slate-500">
                    {item.step}
                  </span>
                </div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {item.title}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-400">{item.desc}</p>
              </div>
            )
          })}
        </div>
      </section>

      {/* Features */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="text-center max-w-2xl mx-auto">
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
            Built for Campus Trust
          </h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {FEATURES.map((feat) => {
            const Icon = feat.icon
            return (
              <div
                key={feat.title}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#151E30] p-6 shadow-sm space-y-2.5"
              >
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-accent-50 dark:bg-emerald-950/50 text-accent-600 dark:text-emerald-400">
                  <Icon className="h-4 w-4" />
                </span>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {feat.title}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-400">{feat.desc}</p>
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}
