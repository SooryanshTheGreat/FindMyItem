import { useCallback, useEffect, useMemo, useState } from 'react'
import { Award, Crown, Flame, Medal, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Card } from '../components/common/Card'
import { CountUpNumber, SkeletonBlock } from '../components/common/MotionPrimitives'
import { SceneBackground } from '../components/common/SceneBackground'
import {
  CollectorCard,
  RANK_TIERS,
  getRankForPoints,
} from '../components/common/CollectorCard'
import { useAuth } from '../contexts/AuthContext'
import {
  computeBadges,
  getLeaderboard,
  getMyPointsEvents,
  setLeaderboardOptIn,
} from '../services/recognitionService.js'

const BADGE_STYLE = {
  'First Return': 'bg-primary-50 text-primary-700 dark:bg-primary-950/60 dark:text-primary-300',
  '5 Returns': 'bg-accent-50 text-accent-700 dark:bg-accent-500/20 dark:text-accent-400',
  'Campus Hero': 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
}

function TopRankBadge({ rank }) {
  if (rank === 1) {
    return (
      <span
        title="Rank #1"
        className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-amber-400 text-[#132A2E] font-display text-sm font-bold shadow-sm ring-2 ring-amber-300/60"
      >
        1
      </span>
    )
  }
  if (rank === 2) {
    return (
      <span
        title="Rank #2"
        className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-slate-200 text-slate-900 font-display text-sm font-bold shadow-sm ring-2 ring-slate-300/70"
      >
        2
      </span>
    )
  }
  if (rank === 3) {
    return (
      <span
        title="Rank #3"
        className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#9A5616] text-white font-display text-sm font-bold shadow-sm ring-2 ring-[#E89B54]/60"
      >
        3
      </span>
    )
  }
  return (
    <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#F2EDE4] dark:bg-[#22272E] text-[#516266] dark:text-[#9BA4AC] font-display text-xs font-semibold">
      {rank}
    </span>
  )
}

export default function LeaderboardPage() {
  const { user, profile, actions } = useAuth()
  const [period, setPeriod] = useState('month')
  const [rows, setRows] = useState([])
  const [myEvents, setMyEvents] = useState([])
  const [optIn, setOptIn] = useState(Boolean(profile?.leaderboard_opt_in))
  const [savingOptIn, setSavingOptIn] = useState(false)
  const [selectedTierLevel, setSelectedTierLevel] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    setOptIn(Boolean(profile?.leaderboard_opt_in))
  }, [profile?.leaderboard_opt_in])

  const loadLeaderboard = useCallback(async () => {
    setLoading(true)
    setError('')
    const [lbRes, evRes] = await Promise.all([
      getLeaderboard(period),
      user?.id ? getMyPointsEvents(user.id) : Promise.resolve({ data: [], error: null }),
    ])
    if (lbRes.error) {
      setError(lbRes.error.message || 'Could not load leaderboard.')
      setRows([])
    } else {
      setRows(lbRes.data || [])
    }
    if (!evRes.error) {
      setMyEvents(evRes.data || [])
    }
    setLoading(false)
  }, [period, user])

  useEffect(() => {
    loadLeaderboard()
  }, [loadLeaderboard])

  const handleToggleOptIn = async () => {
    if (!user || savingOptIn) return
    const next = !optIn
    setSavingOptIn(true)
    const { error: err } = await setLeaderboardOptIn(next)
    setSavingOptIn(false)
    if (err) {
      toast.error(err.message || 'Could not update display preference.')
      return
    }
    setOptIn(next)
    toast.success(next ? 'Full name shown on leaderboard' : 'Switched to initials on leaderboard')
    actions?.refreshProfile?.()
    loadLeaderboard()
  }

  const myStats = useMemo(() => {
    const points = myEvents.reduce((sum, ev) => sum + (Number(ev.points) || 0), 0)
    const returnsCount = myEvents.filter(
      (ev) => ev.reason === 'handover_verified' && !ev.revoked_at
    ).length
    const rank = getRankForPoints(points)
    const badges = computeBadges(returnsCount)
    const holderName =
      String(profile?.full_name || user?.user_metadata?.full_name || '').trim() || 'Campus Finder'
    return { points, returnsCount, rank, badges, holderName }
  }, [myEvents, profile?.full_name, user?.user_metadata?.full_name])

  const topThree = rows.slice(0, 3)
  const activeTier = RANK_TIERS.find((t) => t.level === selectedTierLevel) || myStats.rank

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6 animate-fade-up">
      <div className="relative isolate overflow-hidden rounded-2xl border border-[#e2dacb] dark:border-[#273c47] bg-[var(--surface)] p-5 sm:p-6 flex flex-wrap items-end justify-between gap-4">
        <SceneBackground
          scene="robot"
          intensity="hero"
          position="absolute"
          imageClassName="object-cover object-right"
        />
        <div className="relative z-10 rounded-xl bg-[var(--surface)] px-4 py-3 space-y-1 max-w-xl">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#9a4313] dark:text-[#ee935f]">
            Campus Karma &amp; Ranks
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
            Top Campus Finders
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            Earn +200 Karma per completed return: 100 for delivering to the desk, 100 when the owner collected.
          </p>
        </div>

        <div className="relative z-10 inline-flex rounded-xl border border-[#E7E1D8] dark:border-[#2A3038] bg-white dark:bg-[#1A1E23] p-1">
          <button
            type="button"
            onClick={() => setPeriod('month')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              period === 'month'
                ? 'bg-primary-600 text-white'
                : 'text-[#516266] dark:text-[#9BA4AC] hover:text-[#132A2E] dark:hover:text-[#F3EFEA]'
            }`}
          >
            This Month
          </button>
          <button
            type="button"
            onClick={() => setPeriod('all')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              period === 'all'
                ? 'bg-primary-600 text-white'
                : 'text-[#516266] dark:text-[#9BA4AC] hover:text-[#132A2E] dark:hover:text-[#F3EFEA]'
            }`}
          >
            All-Time
          </button>
        </div>
      </div>

      {/* Personal Gamified Brag Card */}
      {user && (
        <CollectorCard
          holderName={myStats.holderName}
          points={myStats.points}
          returnsCount={myStats.returnsCount}
          badges={myStats.badges}
          optIn={optIn}
          savingOptIn={savingOptIn}
          onToggleOptIn={handleToggleOptIn}
          shareUrl={window.location.href}
        />
      )}

      {/* Interactive Rank Tiers */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-[#516266] dark:text-[#9BA4AC] flex items-center gap-1.5">
            <Flame className="h-3.5 w-3.5 text-accent-500" />
            Interactive Rank Progression
          </span>
          <span className="text-xs text-[#516266] dark:text-[#9BA4AC]">
            {activeTier.title}: {activeTier.perk} ({activeTier.minPoints}+ pts)
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {RANK_TIERS.map((tier) => {
            const isSelected = activeTier.level === tier.level
            const unlocked = user ? myStats.points >= tier.minPoints : tier.level === 1
            return (
              <button
                key={tier.level}
                type="button"
                onClick={() => setSelectedTierLevel(tier.level)}
                className={`rounded-xl border p-3 text-left transition-all ${
                  isSelected
                    ? 'border-primary-600 bg-primary-50 dark:bg-primary-950/60'
                    : 'border-[#E7E1D8] dark:border-[#2A3038] bg-[#FAF8F5] dark:bg-[#121518] hover:border-primary-400'
                }`}
              >
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#9a4313] dark:text-[#ee935f]">
                  Lv.{tier.level} · {unlocked ? 'Unlocked' : `${tier.minPoints} pts`}
                </p>
                <p className="text-sm font-semibold text-[#132A2E] dark:text-[#F3EFEA] mt-0.5">
                  {tier.title}
                </p>
              </button>
            )
          })}
        </div>
      </Card>

      {/* Top-3 Podium with numbered badges */}
      {!loading && !error && topThree.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {topThree.map((entry, idx) => {
            const rankNum = idx + 1
            const rankInfo = getRankForPoints(Number(entry.points) || 0)
            const isFirst = rankNum === 1
            return (
              <div
                key={entry.user_id}
                className={`hover-lift rounded-2xl border p-5 space-y-3 ${
                  isFirst
                    ? 'border-amber-400/70 bg-white dark:bg-[#1A1E23] shadow-md'
                    : 'border-[#E7E1D8] dark:border-[#2A3038] bg-white dark:bg-[#1A1E23] shadow-sm'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TopRankBadge rank={rankNum} />
                    {isFirst && <Crown className="h-4 w-4 text-amber-500" />}
                  </div>
                  <span className="rounded-full bg-[#F2EDE4] dark:bg-[#22272E] px-2.5 py-0.5 text-[11px] font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
                    Lv.{rankInfo.level} {rankInfo.title}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-600 text-white text-xs font-bold">
                    {entry.initials || 'F'}
                  </div>
                  <div>
                    <p className="font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
                      {entry.display_name}
                    </p>
                    <p className="text-xs text-[#516266] dark:text-[#9BA4AC]">
                      {entry.returns_count} verified{' '}
                      {Number(entry.returns_count) === 1 ? 'return' : 'returns'}
                    </p>
                  </div>
                </div>
                <p className="font-display text-2xl font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
                  <CountUpNumber value={entry.points} />{' '}
                  <span className="text-xs font-sans font-normal text-[#516266] dark:text-[#9BA4AC]">
                    pts
                  </span>
                </p>
              </div>
            )
          })}
        </div>
      )}

      {/* Full Game-Style Leaderboard List */}
      <Card>
        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <SkeletonBlock key={i} className="h-12 rounded-xl" />
            ))}
          </div>
        ) : error ? (
          <div className="text-sm text-red-600 dark:text-red-400">{error}</div>
        ) : rows.length === 0 ? (
          <div className="py-8 text-left space-y-2">
            <Medal className="h-6 w-6 text-[#516266] dark:text-[#9BA4AC]" />
            <p className="text-sm font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
              No verified returns for this period yet
            </p>
            <p className="text-xs text-[#516266] dark:text-[#9BA4AC]">
              Log a found item and complete a desk handover to appear here.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#E7E1D8] dark:divide-[#2A3038]">
            {rows.map((entry, idx) => {
              const rankNum = idx + 1
              const rankInfo = getRankForPoints(Number(entry.points) || 0)
              return (
                <div
                  key={entry.user_id}
                  className="flex flex-wrap items-center justify-between gap-4 py-3.5 first:pt-0 last:pb-0"
                >
                  <div className="flex items-center gap-3.5">
                    <TopRankBadge rank={rankNum} />
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary-50 dark:bg-primary-950/70 text-primary-700 dark:text-primary-300 text-xs font-bold">
                      {entry.initials || 'F'}
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
                        {entry.display_name}{' '}
                        <span className="text-xs font-normal text-[#516266] dark:text-[#9BA4AC]">
                          · Lv.{rankInfo.level} {rankInfo.title}
                        </span>
                      </p>
                      <p className="text-xs text-[#516266] dark:text-[#9BA4AC]">
                        {entry.returns_count} verified{' '}
                        {Number(entry.returns_count) === 1 ? 'return' : 'returns'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {(entry.badges || []).map((badge) => (
                      <span
                        key={badge}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          BADGE_STYLE[badge] || 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {badge === 'Campus Hero' ? (
                          <ShieldCheck className="h-3 w-3" />
                        ) : (
                          <Award className="h-3 w-3" />
                        )}
                        {badge}
                      </span>
                    ))}
                    <span className="ml-2 font-display text-base font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
                      {entry.points} pts
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Card>
    </div>
  )
}
