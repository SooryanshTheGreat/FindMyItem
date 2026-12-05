import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  ArrowRight,
  Camera,
  MapPin,
  PackageSearch,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react'
import { ART_SCENES } from '../assets/art/manifest.js'
import { ScrollReveal, SkeletonBlock } from '../components/common/MotionPrimitives'
import { useAuth } from '../contexts/AuthContext'
import { getFoundItems, getItems } from '../services/itemService.js'
import { computeBadges, getLeaderboard, getMyPointsEvents } from '../services/recognitionService.js'
import { ITEM_COLUMNS, ITEM_STATUSES } from '../utils/dbContract.js'
import { StatusBadge } from '../components/common/StatusBadge'
import { CollectorCard } from '../components/common/CollectorCard'
import { SceneBackground } from '../components/common/SceneBackground'
import { CategoryIcon } from '../components/common/CategoryIcon'

function formatRelativeTime(dateInput) {
  if (!dateInput) return 'Recently'
  const ts = new Date(dateInput).getTime()
  if (Number.isNaN(ts)) return 'Recently'
  const diffMins = Math.max(0, Math.floor((Date.now() - ts) / 60000))
  if (diffMins < 1) return 'Just now'
  if (diffMins < 60) return `${diffMins}m ago`
  const diffHrs = Math.floor(diffMins / 60)
  if (diffHrs < 24) return `${diffHrs}h ago`
  const diffDays = Math.floor(diffHrs / 24)
  if (diffDays < 30) return `${diffDays}d ago`
  return new Date(ts).toLocaleDateString()
}

const HOW_IT_WORKS = [
  {
    step: '01',
    title: 'Post what you lost or found',
    body: 'Add a photo, where you saw it, and a private detail only the real owner would know.',
  },
  {
    step: '02',
    title: 'Review private matches',
    body: 'We compare category, colour, place, and time, then ask claimants to answer your private check.',
  },
  {
    step: '03',
    title: 'Meet for verified handover',
    body: 'Once a claim is approved, the desk verifies a one-time OTP in person before handing the item over.',
  },
]

export default function LandingPage() {
  const { user, profile } = useAuth()
  const navigate = useNavigate()
  const [heroSearch, setHeroSearch] = useState('')
  const [recentFound, setRecentFound] = useState([])
  const [returnedCount, setReturnedCount] = useState(0)
  const [myEvents, setMyEvents] = useState([])
  const [topFinder, setTopFinder] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadHomeData = useCallback(async () => {
    setLoading(true)
    setError('')
    const [foundRes, returnedRes, lbRes, evRes] = await Promise.all([
      getFoundItems({
        pageSize: 6,
        sortBy: ITEM_COLUMNS.CREATED_AT,
        sortOrder: 'desc',
        requirePhoto: true,
        activeOnly: true,
        status: [ITEM_STATUSES.REPORTED, ITEM_STATUSES.IN_STOCK, ITEM_STATUSES.IN_CUSTODY],
      }),
      getItems({ status: ITEM_STATUSES.RETURNED, pageSize: 50 }),
      getLeaderboard('all'),
      user?.id ? getMyPointsEvents(user.id) : Promise.resolve({ data: [], error: null }),
    ])

    if (foundRes.error) {
      setError(foundRes.error.message || 'Could not load recently found items.')
      setRecentFound([])
    } else {
      setRecentFound(foundRes.data || [])
    }

    if (!returnedRes.error) {
      setReturnedCount(returnedRes.count ?? (returnedRes.data || []).length)
    }
    if (!lbRes.error && Array.isArray(lbRes.data) && lbRes.data.length > 0) {
      setTopFinder(lbRes.data[0])
    }
    if (!evRes.error) {
      setMyEvents(evRes.data || [])
    }
    setLoading(false)
  }, [user])

  useEffect(() => {
    loadHomeData()
  }, [loadHomeData])

  const cardStats = useMemo(() => {
    if (user) {
      const points = myEvents.reduce((sum, ev) => sum + (Number(ev.points) || 0), 0)
      const returnsCount = myEvents.filter(
        (ev) => ev.reason === 'handover_verified' && !ev.revoked_at
      ).length
      const holderName =
        String(profile?.full_name || user?.user_metadata?.full_name || '').trim() || 'Campus Finder'
      return {
        holderName,
        points,
        returnsCount,
        badges: computeBadges(returnsCount),
      }
    }

    if (topFinder) {
      return {
        holderName: `${topFinder.display_name} (#1 Finder)`,
        points: Number(topFinder.points) || 0,
        returnsCount: Number(topFinder.returns_count) || 0,
        badges: topFinder.badges || [],
      }
    }

    return {
      holderName: 'Campus Finder',
      points: 0,
      returnsCount: 0,
      badges: [],
    }
  }, [user, myEvents, profile?.full_name, topFinder])

  return (
    <div className="relative isolate pb-20">
      <SceneBackground scene="quad" intensity="faint" />
      <div className="relative z-10 space-y-16">
      {/* Hero — Two-column editorial layout; robot clearly visible on the right */}
      <section className="relative isolate overflow-hidden border-b border-[var(--border)] bg-[#faf6ee] dark:bg-[#0d171c]">
        {/* Mobile robot banner strip at full opacity */}
        <div className="lg:hidden relative h-44 w-full overflow-hidden border-b border-[var(--border)] bg-[#eceee1] dark:bg-[#132128]">
          <img
            src={ART_SCENES.robot.widths[640].webp}
            alt="Campus robot statue in the quad"
            className="h-full w-full object-cover object-center opacity-100"
          />
        </div>

        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 lg:py-16">
          <div className="grid lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 rounded-3xl border border-[var(--border)] bg-[#faf6ee]/95 dark:bg-[#0d171c]/95 p-6 sm:p-8 shadow-sm space-y-5 animate-fade-up">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#9a4313] dark:text-[#ee935f]">
                Campus Lost &amp; Found Desk
              </p>
              <h1 className="font-display text-3xl sm:text-5xl lg:text-[3.25rem] font-semibold tracking-tight text-[#132A2E] dark:text-[#F3EFEA] leading-[1.08]">
                Lost something on campus? Let&apos;s bring it back.
              </h1>
              <p className="text-base sm:text-lg text-[var(--text-muted)] max-w-2xl leading-relaxed">
                Post a missing item or log something you picked up in a lecture hall. Ownership is
                verified at the desk with your private details and an OTP handover.
              </p>

              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const q = heroSearch.trim()
                  navigate(q ? `/browse?search=${encodeURIComponent(q)}` : '/browse')
                }}
                className="flex items-center gap-2 max-w-xl"
              >
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[var(--text-muted)]" />
                  <input
                    type="search"
                    value={heroSearch}
                    onChange={(e) => setHeroSearch(e.target.value)}
                    aria-label="Search lost and found items"
                    placeholder="Search earbuds, ID card, bottle, location..."
                    className="w-full min-h-[44px] rounded-xl border border-[var(--input)] bg-[var(--surface-raised)] pl-10 pr-4 py-2.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] placeholder:opacity-100 focus:outline-none focus:ring-2 focus:ring-primary-500"
                  />
                </div>
                <button
                  type="submit"
                  className="btn-press min-h-[44px] rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-primary-700"
                >
                  Search
                </button>
              </form>

              <div className="flex flex-wrap gap-3 pt-1">
                <Link
                  to="/report-lost"
                  className="btn-press inline-flex items-center gap-2.5 rounded-xl bg-primary-600 px-6 py-3.5 text-sm font-semibold text-white shadow-sm hover:bg-primary-700 transition-all hover:-translate-y-0.5"
                >
                  I lost something
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  to="/report-found"
                  className="btn-press inline-flex items-center gap-2.5 rounded-xl bg-accent-500 px-6 py-3.5 text-sm font-semibold text-white shadow-sm hover:bg-accent-600 transition-all hover:-translate-y-0.5"
                >
                  I found something
                  <Camera className="h-4 w-4" />
                </Link>
                <Link
                  to="/browse"
                  className="btn-press inline-flex items-center gap-2 rounded-xl border border-[#D6CFC4] dark:border-[#363D47] bg-[var(--surface-raised)] px-5 py-3.5 text-sm font-semibold text-[#132A2E] dark:text-[#F3EFEA] hover:bg-[#F2EDE4] dark:hover:bg-[#22272E] transition-colors"
                >
                  Browse all items
                </Link>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1" aria-label="Quick categories">
                {['Bags', 'Books', 'Bottles', 'Electronics', 'Audio', 'Keys'].map((cat, idx) => (
                  <Link
                    key={cat}
                    to={`/browse?search=${encodeURIComponent(cat)}`}
                    className="icon-bob inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-raised)] px-2.5 py-1 text-xs font-medium text-[var(--text)] hover:border-primary-500"
                    style={{ '--bob-i': idx }}
                  >
                    <CategoryIcon category={cat} size={22} />
                    <span>{cat}</span>
                  </Link>
                ))}
              </div>
            </div>

            {/* Desktop right column: Robot statue scene clearly visible with feathered radial mask */}
            <div className="hidden lg:flex lg:col-span-5 items-center justify-center">
              <div
                className="relative w-full aspect-[4/3] overflow-hidden rounded-3xl robot-float"
                style={{
                  maskImage: 'radial-gradient(ellipse 90% 88% at 50% 50%, rgba(0,0,0,1) 52%, rgba(0,0,0,0) 98%)',
                  WebkitMaskImage: 'radial-gradient(ellipse 90% 88% at 50% 50%, rgba(0,0,0,1) 52%, rgba(0,0,0,0) 98%)',
                }}
              >
                <picture className="block h-full w-full">
                  <source
                    type="image/avif"
                    srcSet={`${ART_SCENES.robot.widths[640].avif} 640w, ${ART_SCENES.robot.widths[1280].avif} 1280w`}
                    sizes="(max-width: 1024px) 100vw, 42vw"
                  />
                  <source
                    type="image/webp"
                    srcSet={`${ART_SCENES.robot.widths[640].webp} 640w, ${ART_SCENES.robot.widths[1280].webp} 1280w`}
                    sizes="(max-width: 1024px) 100vw, 42vw"
                  />
                  <img
                    src={ART_SCENES.robot.widths[1280].webp}
                    alt="Campus robot statue landmark in the quad"
                    className="h-full w-full object-cover object-center opacity-[0.65] dark:opacity-[0.50]"
                  />
                </picture>
              </div>
            </div>
          </div>

          {/* Verified Campus Desk stats strip placed below the hero row so it never covers the robot */}
          <div className="mt-8 rounded-2xl border border-[var(--border)] bg-[var(--surface-raised)] p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <img
                src={`${import.meta.env.BASE_URL}logo.png`}
                alt="Find MY Item logo"
                className="h-11 w-11 rounded-xl object-contain bg-white p-0.5 border border-[var(--border)]"
              />
              <div>
                <p className="font-display text-base font-semibold text-[var(--text)] flex items-center gap-1.5">
                  Verified Campus Desk
                  <ShieldCheck className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  OTP-protected handovers
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-6">
              <div>
                <p className="text-xs text-[var(--text-muted)]">Recent found</p>
                <p className="font-display text-2xl font-semibold text-[var(--text)]">
                  {recentFound.length}
                </p>
              </div>
              <div>
                <p className="text-xs text-[var(--text-muted)]">Items returned</p>
                <p className="font-display text-2xl font-semibold text-[#9a4313] dark:text-[#ee935f]">
                  {returnedCount}
                </p>
              </div>
              <Link
                to="/leaderboard"
                className="inline-flex items-center gap-2 rounded-xl bg-[#F2EDE4] dark:bg-[#22272E] px-4 py-2.5 text-xs font-semibold text-[var(--text)] hover:bg-[#E7E1D8] dark:hover:bg-[#2A3038] transition-colors"
              >
                <span>View top campus finders &amp; badges</span>
                <ArrowRight className="h-4 w-4 text-[#9a4313] dark:text-[#ee935f]" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Recently Found Items */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
              Recently found around campus
            </h2>
            <p className="text-sm text-[var(--text-muted)]">
              Browse recently reported found items. Open an item to claim it at the desk.
            </p>
          </div>
          <Link
            to="/browse"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary-600 dark:text-primary-400 hover:underline"
          >
            See full feed
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {Array.from({ length: 6 }).map((_, idx) => (
              <SkeletonBlock key={idx} className="h-80 rounded-2xl" />
            ))}
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="h-5 w-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-red-900 dark:text-red-200">
                  Unable to load recently found items
                </p>
                <p className="text-xs text-red-700 dark:text-red-300 mt-0.5">{error}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={loadHomeData}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 dark:border-red-800 px-3.5 py-2 text-xs font-semibold text-red-800 dark:text-red-200 hover:bg-red-100 dark:hover:bg-red-900/40"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Try again
            </button>
          </div>
        ) : recentFound.length === 0 ? (
          <div className="rounded-2xl border border-[#E7E1D8] dark:border-[#2A3038] bg-white dark:bg-[#1A1E23] p-10 text-left space-y-3">
            <PackageSearch className="h-7 w-7 text-[#516266] dark:text-[#9BA4AC]" />
            <h3 className="text-base font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
              No found items logged yet
            </h3>
            <p className="text-sm text-[#516266] dark:text-[#9BA4AC] max-w-md">
              Picked up keys, a charger, or a student ID? Log it here so the owner can verify and
              pick it up.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {recentFound.map((item) => {
              const photoUrl = item[ITEM_COLUMNS.IMAGE_URL] || item.image_url
              const createdAt = item[ITEM_COLUMNS.CREATED_AT] || item[ITEM_COLUMNS.DATE_REPORTED]
              return (
                <article
                  key={item.id}
                  className="group flex flex-col overflow-hidden rounded-2xl border border-[#E7E1D8] dark:border-[#2A3038] bg-white dark:bg-[#1A1E23] shadow-sm hover:shadow-md transition-all duration-200 hover:-translate-y-0.5"
                >
                  <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#F2EDE4] dark:bg-[#22272E]">
                    {photoUrl ? (
                      <img
                        src={photoUrl}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover blur-md scale-110 pointer-events-none select-none"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-[#f2ede4] dark:bg-[#142229]">
                        <CategoryIcon category={item.category} size={64} />
                      </div>
                    )}
                    <div className="absolute top-3 left-3 inline-flex items-center gap-1 rounded-full bg-[#132A2E]/80 text-[#FAF8F5] px-2.5 py-1 text-[11px] font-medium">
                      Found
                    </div>
                    <div className="absolute top-3 right-3">
                      <StatusBadge status={String(item.status || 'reported').toLowerCase()} />
                    </div>
                    {photoUrl && (
                      <div className="absolute bottom-2 inset-x-2 rounded-lg bg-[#132A2E]/80 px-2.5 py-1 text-center text-[11px] font-medium text-[#FAF8F5]">
                        Photo hidden to protect the owner
                      </div>
                    )}
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-5 space-y-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                        <span className="inline-flex items-center gap-1 truncate">
                          <MapPin className="h-3.5 w-3.5 shrink-0 text-[#9a4313] dark:text-[#ee935f]" />
                          {item.location || 'Campus desk'}
                        </span>
                        <span className="shrink-0">{formatRelativeTime(createdAt)}</span>
                      </div>
                      <h3 className="text-lg font-semibold text-[var(--text)] line-clamp-1">
                        {item.title}
                      </h3>
                    </div>

                    <Link
                      to={`/item/${item.id}`}
                      className="inline-flex w-full items-center justify-between rounded-xl border border-[#E7E1D8] dark:border-[#2A3038] bg-[#FAF8F5] dark:bg-[#22272E] px-4 py-2.5 text-sm font-semibold text-[#132A2E] dark:text-[#F3EFEA] hover:border-primary-500 hover:text-primary-700 dark:hover:text-primary-300 transition-colors"
                    >
                      Inspect item
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      {/* How it works (3 steps, left-aligned) + Bench illustration + Brag-worthy Share Card */}
      <ScrollReveal>
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid lg:grid-cols-12 gap-8 items-start">
          {/* 3-step How It Works */}
          <div className="lg:col-span-7 space-y-6">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary-600 dark:text-primary-400">
                How it works
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
                Three calm steps to a verified handover
              </h2>
            </div>

            <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[#faf4e8] dark:bg-[#132128]">
              <img
                src={ART_SCENES.bench.widths[640].webp}
                alt="Park bench with misplaced backpack, diary, bottle, phone and headphones"
                loading="lazy"
                decoding="async"
                className="h-44 w-full object-cover opacity-90 dark:opacity-80"
              />
            </div>

            <div className="space-y-4">
              {HOW_IT_WORKS.map((item) => (
                <div
                  key={item.step}
                  className="flex gap-4 rounded-2xl border border-[#E7E1D8] dark:border-[#2A3038] bg-white dark:bg-[#1A1E23] p-5"
                >
                  <span className="font-display text-xl font-semibold text-[#9a4313] dark:text-[#ee935f] shrink-0 w-8">
                    {item.step}
                  </span>
                  <div className="space-y-1">
                    <h3 className="text-base font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
                      {item.title}
                    </h3>
                    <p className="text-sm text-[var(--text-muted)] leading-relaxed">
                      {item.body}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Share Card (same CollectorCard component as Leaderboard) */}
          <div className="lg:col-span-5">
            <CollectorCard
              holderName={cardStats.holderName}
              points={cardStats.points}
              returnsCount={cardStats.returnsCount}
              badges={cardStats.badges}
              shareUrl={`${window.location.origin}${import.meta.env.BASE_URL}leaderboard`}
            />
          </div>
        </div>
      </section>
      </ScrollReveal>
      </div>
    </div>
  )
}
