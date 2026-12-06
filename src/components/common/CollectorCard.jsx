import { useState } from 'react'
import { Share2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from './Button'
import { FantasyRankCrest } from './FantasyRankCrest'
import { shareOrDownloadCard } from '../../utils/shareCardCanvas.js'

export const CARD_DESIGN_THEMES = [
  {
    id: 'teal',
    label: 'Royal Teal',
    wrapper: 'border-[#0B3B47] bg-[#132A2E] text-[#FAF8F5]',
    panel: 'bg-[#1C3A40] border-white/10',
    muted: 'text-[#A9C0C4]',
  },
  {
    id: 'obsidian',
    label: 'Obsidian Gold',
    wrapper: 'border-amber-500/40 bg-[#0E1015] text-[#F8FAFC]',
    panel: 'bg-[#191D26] border-amber-400/20',
    muted: 'text-[#94A3B8]',
  },
  {
    id: 'terracotta',
    label: 'Sunset Ember',
    wrapper: 'border-amber-300/30 bg-[#2A1814] text-[#FFF8F3]',
    panel: 'bg-[#3D231D] border-amber-200/15',
    muted: 'text-[#D6B8B0]',
  },
]

export const RANK_TIERS = [
  { level: 1, title: 'Campus Scout', minPoints: 0, perk: 'First verified desk return' },
  { level: 2, title: 'Trail Finder', minPoints: 200, perk: '2+ verified returns' },
  { level: 3, title: 'Campus Guardian', minPoints: 500, perk: '5+ verified returns' },
  { level: 4, title: 'Vault Legend', minPoints: 1000, perk: '10+ verified returns · Campus Hero' },
]

export function getRankForPoints(points) {
  let current = RANK_TIERS[0]
  for (const tier of RANK_TIERS) {
    if (points >= tier.minPoints) current = tier
  }
  const next = RANK_TIERS.find((t) => t.level === current.level + 1) || null
  const progressPct = next
    ? Math.min(
        100,
        Math.round(((points - current.minPoints) / Math.max(1, next.minPoints - current.minPoints)) * 100)
      )
    : 100
  return { ...current, next, progressPct }
}

export function CollectorCard({
  holderName = 'Campus Finder',
  points = 0,
  returnsCount = 0,
  badges = [],
  optIn,
  savingOptIn = false,
  onToggleOptIn,
  shareUrl,
}) {
  const [cardTheme, setCardTheme] = useState('teal')
  const [sharingCard, setSharingCard] = useState(false)

  const rank = getRankForPoints(points)
  const activeDesign = CARD_DESIGN_THEMES.find((t) => t.id === cardTheme) || CARD_DESIGN_THEMES[0]
  const displayBadges = badges.length > 0 ? badges : ['Campus Scout']

  const handleShare = async () => {
    if (sharingCard) return
    setSharingCard(true)
    try {
      const res = await shareOrDownloadCard({
        template: 'returned',
        cardTheme,
        title: 'campus belongings',
        holderName,
        returnsCount,
        rankLevel: rank.level,
        rankTitle: rank.title,
        points,
        badges: displayBadges,
        itemUrl: shareUrl || window.location.href,
        shareText: `Lv.${rank.level} ${rank.title} on Find MY Item — ${points} Karma pts & ${returnsCount} verified returns!`,
      })
      if (res.method === 'download') {
        toast.success('1080x1920 PNG Karma Card downloaded')
      }
    } catch (err) {
      toast.error(err?.message || 'Could not generate Karma Card')
    } finally {
      setSharingCard(false)
    }
  }

  return (
    <div
      className={`rounded-3xl border p-6 sm:p-7 shadow-md space-y-5 overflow-hidden transition-colors duration-300 ${activeDesign.wrapper}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-accent-400">
          Hall of Heroes · Collector Card
        </span>
        <div className="flex flex-wrap gap-1.5">
          {CARD_DESIGN_THEMES.map((themeOpt) => (
            <button
              key={themeOpt.id}
              type="button"
              onClick={() => setCardTheme(themeOpt.id)}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-all ${
                cardTheme === themeOpt.id
                  ? 'bg-accent-500 text-white shadow-sm'
                  : 'bg-white/10 text-white/80 hover:bg-white/20'
              }`}
            >
              {themeOpt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-5">
        <div className="flex items-center gap-4 min-w-0 flex-1 basis-56">
          <FantasyRankCrest level={rank.level} size={88} className="shrink-0" />
          <div className="space-y-1 min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-accent-400">
              Lv.{rank.level} · {rank.title}
            </p>
            <h3 className="font-display text-2xl sm:text-3xl font-semibold text-white break-words">
              {holderName}
            </h3>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {displayBadges.map((b) => (
                <span
                  key={b}
                  className="rounded-full bg-white/10 border border-white/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300"
                >
                  {b}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 w-full sm:w-auto sm:min-w-[13rem] shrink-0">
          <div className={`rounded-2xl border p-3.5 ${activeDesign.panel}`}>
            <p className={`text-[11px] uppercase tracking-wider ${activeDesign.muted}`}>Karma</p>
            <p className="font-display text-3xl font-semibold text-white mt-0.5">{points}</p>
          </div>
          <div className={`rounded-2xl border p-3.5 ${activeDesign.panel}`}>
            <p className={`text-[11px] uppercase tracking-wider ${activeDesign.muted}`}>Returns</p>
            <p className="font-display text-3xl font-semibold text-accent-400 mt-0.5">
              {returnsCount}
            </p>
          </div>
        </div>
      </div>

      <p className={`text-[11px] ${activeDesign.muted}`}>
        100 for delivering to the desk, 100 when the owner collected
      </p>

      <div className="space-y-1.5">
        <div className={`flex justify-between text-xs ${activeDesign.muted}`}>
          <span>Rank progress</span>
          <span>
            {rank.next
              ? `${points} / ${rank.next.minPoints} pts to ${rank.next.title}`
              : 'Max rank unlocked'}
          </span>
        </div>
        <div className="h-2.5 w-full rounded-full bg-white/10 overflow-hidden">
          <div
            className="h-full rounded-full bg-accent-500 transition-all duration-500"
            style={{ width: `${rank.progressPct}%` }}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
        {typeof onToggleOptIn === 'function' ? (
          <Button
            variant="outline"
            size="sm"
            disabled={savingOptIn}
            onClick={onToggleOptIn}
            className="border-white/25 text-white hover:bg-white/10"
          >
            {optIn ? 'Use initials on board' : 'Show full name on board'}
          </Button>
        ) : (
          <span className={`text-xs ${activeDesign.muted}`}>
            Find MY Item · Verified Campus Returns
          </span>
        )}
        <button
          type="button"
          disabled={sharingCard}
          onClick={handleShare}
          className="inline-flex items-center gap-1.5 rounded-xl bg-accent-500 px-4 py-2 text-xs font-semibold text-white hover:bg-accent-600 transition-colors disabled:opacity-60"
        >
          <Share2 className="h-3.5 w-3.5" />
          {sharingCard ? 'Rendering PNG...' : 'Share 1080x1920 PNG Card'}
        </button>
      </div>
    </div>
  )
}
