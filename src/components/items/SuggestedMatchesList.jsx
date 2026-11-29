
import { useNavigate } from 'react-router-dom'
import { CheckCircle2, ArrowRight, AlertCircle, Sparkles } from 'lucide-react'
import { formatDate } from '../../utils'
import {
  ITEM_COLUMNS,
  ITEM_STATUSES,
  ITEM_TYPES,
  normalizeEnum,
} from '../../utils/dbContract.js'
import { Card } from '../common/Card'
import { Button } from '../common/Button'
import { StatusBadge } from '../common/StatusBadge'

const ATTRIBUTE_LABELS = {
  titleDescription: 'Title / Desc',
  colour: 'Colour',
  brand: 'Brand',
  date: 'Date',
  location: 'Location',
}

/**
 * A FOUND item can only be claimed while it is still waiting for an owner.
 * (Contract values come from `dbContract.js`, a pure constants module, so this
 * presentational component still never pulls the Supabase client into render.)
 */
const CLAIMABLE_STATUSES = [ITEM_STATUSES.REPORTED, ITEM_STATUSES.IN_CUSTODY]

const isClaimableStatus = (status) =>
  CLAIMABLE_STATUSES.includes(normalizeEnum(status, ITEM_STATUSES))

/**
 * Displays ranked suggested matches with confidence percentage, attribute
 * score breakdown, and actions to inspect or claim a candidate item.
 */
export function SuggestedMatchesList({
  matches = [],
  loading = false,
  error = '',
  sourceItem = null,
  onInspectItem,
  onClaimMatch,
}) {
  const navigate = useNavigate()

  if (error) {
    return (
      <Card className="border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-6 text-center">
        <AlertCircle className="mx-auto mb-2 h-6 w-6 text-red-600 dark:text-red-400" />
        <p className="text-sm font-medium text-red-800 dark:text-red-200">{error}</p>
      </Card>
    )
  }

  if (loading) {
    return (
      <div className="space-y-3">
        {Array.from({ length: 3 }).map((_, idx) => (
          <Card key={idx} className="h-28 animate-pulse bg-slate-100 dark:bg-slate-800/60 p-4" />
        ))}
      </div>
    )
  }

  if (!matches.length) {
    return (
      <Card className="p-6 text-center">
        <Sparkles className="mx-auto mb-2 h-7 w-7 text-slate-400 dark:text-slate-500" />
        <h3 className="text-base font-medium text-slate-900 dark:text-white">No suggested matches yet</h3>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          No active opposite-type items currently meet the match threshold.
        </p>
      </Card>
    )
  }

  const handleInspect = (candidate) => {
    if (onInspectItem) {
      onInspectItem(candidate)
      return
    }
    navigate(`/item/${candidate.id}`)
  }

  const handleClaim = (matchEntry) => {
    const candidate = matchEntry.candidate || matchEntry.item
    if (!candidate?.id) return

    // Member 3's /claim/:foundItemId route always claims the FOUND item, so the
    // target is whichever side of the pair is FOUND and `lostItemId` is the other.
    // (Previously `lostItemId` was dropped whenever the page was for the FOUND
    // item, because the found item was both the target and the comparison source.)
    const candidateIsFound = candidate.type === ITEM_TYPES.FOUND
    const sourceIsLost = sourceItem?.type === ITEM_TYPES.LOST

    // Never offer a claim on an item that is already CLAIMED/RETURNED/DISPOSED.
    const claimStatus = candidateIsFound ? candidate.status : sourceItem?.status
    if (!isClaimableStatus(claimStatus)) return

    const claimTargetId = candidateIsFound ? candidate.id : sourceItem?.id
    const lostItemId = candidateIsFound
      ? (sourceIsLost ? sourceItem.id : undefined)
      : candidate.id

    if (!claimTargetId) return

    if (onClaimMatch) {
      onClaimMatch({
        claimItemId: claimTargetId,
        lostItemId,
        candidate,
        sourceItem,
        match: matchEntry,
      })
      return
    }

    const params = new URLSearchParams()
    if (lostItemId && lostItemId !== claimTargetId) {
      params.set('lostItemId', lostItemId)
    }
    if (Number.isFinite(matchEntry.totalScore)) {
      params.set('score', String(Math.round(matchEntry.totalScore)))
    }
    const qs = params.toString()
    navigate(`/claim/${claimTargetId}${qs ? `?${qs}` : ''}`)
  }

  return (
    <div className="space-y-3">
      {matches.map((entry) => {
        const candidate = entry.candidate || entry.item
        if (!candidate?.id) return null
        const roundedScore = Math.round(entry.totalScore ?? 0)
        const claimStatus = candidate.type === ITEM_TYPES.FOUND ? candidate.status : sourceItem?.status
        const canClaim = isClaimableStatus(claimStatus)
        const confidenceClass =
          roundedScore >= 75
            ? 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300'
            : roundedScore >= 55
              ? 'bg-primary-100 text-primary-800 dark:bg-primary-900/50 dark:text-primary-300'
              : 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300'

        const candidateImg = candidate[ITEM_COLUMNS.IMAGE_URL] || candidate.image_url

        return (
          <Card key={candidate.id} className="p-4">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div className="flex gap-3">
                {candidateImg && (
                  <img
                    src={candidateImg}
                    alt={candidate.title}
                    className="h-20 w-20 shrink-0 rounded-md object-cover bg-slate-100 dark:bg-slate-800"
                  />
                )}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${confidenceClass}`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {roundedScore}% Confidence
                    </span>
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {candidate.type} · {candidate.category}
                    </span>
                    {candidate.status && (
                      <StatusBadge status={candidate.status.toLowerCase()} />
                    )}
                  </div>

                  <h4 className="font-semibold text-slate-900 dark:text-white">{candidate.title}</h4>

                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {[candidate.brand, candidate[ITEM_COLUMNS.COLOR], candidate.location, formatDate(candidate[ITEM_COLUMNS.DATE_REPORTED])]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>

                  {entry.breakdown && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {Object.entries(entry.breakdown).map(([key, detail]) => (
                        <span
                          key={key}
                          className="rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] text-slate-700 dark:text-slate-300"
                        >
                          {ATTRIBUTE_LABELS[key] || key}: {detail.weightedScore}/{detail.weight}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleInspect(candidate)}
                >
                  Inspect
                </Button>
                {canClaim && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => handleClaim(entry)}
                    className="gap-1"
                  >
                    Claim
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </div>
          </Card>
        )
      })}
    </div>
  )
}

export default SuggestedMatchesList
