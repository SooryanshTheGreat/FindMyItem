import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  MapPin,
  Sparkles,
  Tag,
  User as UserIcon,
  AlertCircle,
  PackageX,
  Lock,
  Share2,
  ShieldAlert,
  Award,
  EyeOff,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../demo/demoAuth.js'
import {
  getItemById,
  getItemPrivateDetails,
  updateItemStatus,
} from '../../services/itemService.js'
import { updateRewardStatus } from '../../services/recognitionService.js'
import { api } from '../../lib/api.js'
import { shareOrDownloadCard } from '../../utils/shareCardCanvas.js'
import {
  ITEM_COLUMNS,
  ITEM_OWNER_COLUMN,
  ITEM_STATUSES,
  ITEM_TYPES,
  ROLES,
  normalizeEnum,
} from '../../utils/dbContract.js'
import { formatDate } from '../../utils'
import { Button } from '../../components/common/Button'
import { Card } from '../../components/common/Card'
import { Modal } from '../../components/common/Modal'
import { StatusBadge } from '../../components/common/StatusBadge'

/**
 * Resolve role safely because `AuthContext.role` may currently be a Promise.
 */
async function resolveUserRole(roleValue) {
  if (typeof roleValue === 'string') return normalizeEnum(roleValue, ROLES) || ROLES.MEMBER
  if (roleValue && typeof roleValue.then === 'function') {
    try {
      const resolved = await roleValue
      return (typeof resolved === 'string' ? normalizeEnum(resolved, ROLES) : null) || ROLES.MEMBER
    } catch {
      return ROLES.MEMBER
    }
  }
  return ROLES.MEMBER
}

/**
 * Item details view displaying public item attributes, image, status badge,
 * reporter-only "View Matches" button, and staff/reporter private details.
 */
export function ItemDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user, role } = useAuth()

  const [item, setItem] = useState(null)
  const [signedPhotoUrl, setSignedPhotoUrl] = useState('')
  const [privateDetails, setPrivateDetails] = useState(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  // `AuthContext` currently exposes `role` as a *new* Promise on every provider
  // render, so resolving it inside loadItem made every provider re-render a new
  // fetch. Resolve it once into a string and depend on that instead.
  const [resolvedRole, setResolvedRole] = useState(ROLES.MEMBER)
  const [confirmFoundOpen, setConfirmFoundOpen] = useState(false)
  const [markingFound, setMarkingFound] = useState(false)
  const [markFoundError, setMarkFoundError] = useState('')
  const [rewardBusy, setRewardBusy] = useState(false)
  const [sharingCard, setSharingCard] = useState(false)
  const requestIdRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    resolveUserRole(role).then((value) => {
      if (!cancelled) setResolvedRole(value)
    })
    return () => {
      cancelled = true
    }
  }, [role])

  // Invalidate any in-flight request on unmount so late responses do not write state.
  useEffect(() => () => {
    requestIdRef.current += 1
  }, [])

  const loadItem = useCallback(async () => {
    const reqId = ++requestIdRef.current
    setLoading(true)
    setNotFound(false)
    setErrorMessage('')
    setPrivateDetails(null)

    const { data, error } = await getItemById(id)
    if (reqId !== requestIdRef.current) return

    if (error) {
      const isMissing = error.code === 'PGRST116' || /not found|0 rows/i.test(error.message || '')
      if (isMissing) {
        setNotFound(true)
      } else {
        setErrorMessage(error.message || 'Failed to load item details.')
      }
      setLoading(false)
      return
    }

    if (!data) {
      setNotFound(true)
      setLoading(false)
      return
    }

    setItem(data)
    setSignedPhotoUrl('')
    setLoading(false)

    // Load sharp 60s signed original only if authorized (reporter, staff, or active reveal)
    if (user?.id && data.type === ITEM_TYPES.FOUND) {
      api.get(`/items/${data.id}/photo-url`).then((photoRes) => {
        if (reqId !== requestIdRef.current) return
        if (photoRes.success && photoRes.data?.url) {
          setSignedPhotoUrl(photoRes.data.url)
        }
      })
    }

    // Only load private verification details for the reporter or Custodian/Admin
    if (user?.id) {
      const isReporter = data[ITEM_OWNER_COLUMN] && user.id === data[ITEM_OWNER_COLUMN]
      const isStaff = resolvedRole === ROLES.ADMIN || resolvedRole === ROLES.CUSTODIAN
      if (isReporter || isStaff) {
        const privRes = await getItemPrivateDetails(data.id)
        if (reqId !== requestIdRef.current) return
        if (!privRes.error && privRes.data?.[ITEM_COLUMNS.PRIVATE_DETAILS]) {
          setPrivateDetails(privRes.data[ITEM_COLUMNS.PRIVATE_DETAILS])
        }
      }
    }
  }, [id, user?.id, resolvedRole])

  useEffect(() => {
    loadItem()
  }, [loadItem])

  const handleMarkAsFound = async () => {
    if (!item?.id || markingFound) return
    setMarkingFound(true)
    setMarkFoundError('')
    const { error } = await updateItemStatus(item.id, ITEM_STATUSES.RETURNED, {
      strictTransition: true,
    })
    setMarkingFound(false)

    if (error) {
      const msg = error.message || 'Failed to mark item as found.'
      setMarkFoundError(msg)
      toast.error(msg)
      return
    }

    setConfirmFoundOpen(false)
    toast.success('Lost item marked as found.')
    await loadItem()
  }

  const handleRewardAction = async (action) => {
    if (!item?.id || rewardBusy) return
    setRewardBusy(true)
    const { error } = await updateRewardStatus(item.id, action)
    setRewardBusy(false)
    if (error) {
      toast.error(error.message || 'Could not update reward status.')
      return
    }
    toast.success(
      action === 'mark_given' ? 'Marked reward as given.' : 'Confirmed reward received.'
    )
    await loadItem()
  }

  const handleSharePng = async () => {
    if (!item || sharingCard) return
    setSharingCard(true)
    try {
      const isReturned = normalizeEnum(item.status, ITEM_STATUSES) === ITEM_STATUSES.RETURNED
      const res = await shareOrDownloadCard({
        template: isReturned ? 'returned' : 'lost',
        title: item.title,
        location: item.location || 'Campus',
        dateLabel: formatDate(item[ITEM_COLUMNS.DATE_REPORTED] || item[ITEM_COLUMNS.CREATED_AT]),
        photoUrl: item[ITEM_COLUMNS.IMAGE_URL] || item.image_url || '',
        itemUrl: window.location.href,
        returnsCount: 1,
        rankTitle: 'Campus Hero',
        points: 100,
      })
      if (res.method === 'download') {
        toast.success('1080x1920 PNG share card downloaded')
      }
    } catch (err) {
      toast.error(err?.message || 'Failed to generate share card')
    } finally {
      setSharingCard(false)
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <Card className="h-80 animate-pulse bg-slate-100 dark:bg-slate-800/60" />
      </div>
    )
  }

  if (notFound) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <Card className="p-8 text-center">
          <PackageX className="mx-auto mb-3 h-10 w-10 text-slate-400 dark:text-slate-500" />
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white">Item not found</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            This item report may have been removed or the link is invalid.
          </p>
          <div className="mt-6 flex justify-center">
            <Button variant="secondary" onClick={() => navigate('/browse')}>
              Browse Items
            </Button>
          </div>
        </Card>
      </div>
    )
  }

  if (errorMessage) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <Card className="border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-8 text-center">
          <AlertCircle className="mx-auto mb-3 h-8 w-8 text-red-600 dark:text-red-400" />
          <h2 className="text-lg font-semibold text-red-900 dark:text-red-200">Unable to load item</h2>
          <p className="mt-1 text-sm text-red-700 dark:text-red-300">{errorMessage}</p>
          <div className="mt-5 flex justify-center gap-3">
            <Button variant="outline" onClick={loadItem}>
              Retry
            </Button>
            <Button variant="secondary" onClick={() => navigate('/browse')}>
              Back to Items
            </Button>
          </div>
        </Card>
      </div>
    )
  }

  // `item` is nullable state and is dereferenced below; never render the detail
  // body without it (a notFound/error render is handled above).
  if (!item) return null

  const isReporter = Boolean(user?.id && item[ITEM_OWNER_COLUMN] && user.id === item[ITEM_OWNER_COLUMN])
  const isStaff = resolvedRole === ROLES.ADMIN || resolvedRole === ROLES.CUSTODIAN
  const normalizedStatus = normalizeEnum(item.status, ITEM_STATUSES)
  // Only a FOUND item still waiting for an owner can be claimed by someone else.
  const canClaim =
    item.type === ITEM_TYPES.FOUND &&
    !isReporter &&
    (normalizedStatus === ITEM_STATUSES.REPORTED || normalizedStatus === ITEM_STATUSES.IN_CUSTODY)
  const canMarkAsFound =
    item.type === ITEM_TYPES.LOST &&
    (isReporter || isStaff) &&
    normalizedStatus === ITEM_STATUSES.REPORTED
  const imageSrc = signedPhotoUrl || item[ITEM_COLUMNS.IMAGE_URL] || item.image_url
  const showPrivacyLabel = item.type === ITEM_TYPES.FOUND && !signedPhotoUrl && Boolean(imageSrc)

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8">
      <div>
        <Button variant="ghost" size="sm" onClick={() => navigate(-1)} className="gap-1.5">
          <ArrowLeft className="h-4 w-4" />
          Back
        </Button>
      </div>

      <Card className="overflow-hidden p-0">
        <div className="grid grid-cols-1 md:grid-cols-2">
          <div className="relative overflow-hidden flex items-center justify-center bg-slate-100 dark:bg-slate-900/60 min-h-[16rem]">
            {imageSrc ? (
              <>
                <img
                  src={imageSrc}
                  alt={item.title}
                  className="h-full max-h-96 w-full object-cover"
                />
                {showPrivacyLabel && (
                  <span className="absolute top-3 left-3 inline-flex items-center gap-1 rounded-full bg-[#132A2E]/80 text-[#FAF8F5] px-2.5 py-1 text-[11px] font-medium">
                    <EyeOff className="h-3 w-3" />
                    Blurred preview
                  </span>
                )}
              </>
            ) : (
              <span className="text-sm text-slate-400 dark:text-slate-500">No photo uploaded</span>
            )}
          </div>

          <div className="flex flex-col justify-between space-y-4 p-6">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-primary-600 dark:text-primary-400">
                  {item.type} · {item.category}
                </span>
                <StatusBadge status={(item.status || 'reported').toLowerCase()} />
              </div>

              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{item.title}</h1>

              <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {item.description || 'No additional description provided.'}
              </p>

              <dl className="grid grid-cols-2 gap-3 pt-2 text-sm">
                <div>
                  <dt className="text-xs text-slate-400 dark:text-slate-400">Colour</dt>
                  <dd className="font-medium text-slate-800 dark:text-slate-100">{item.color || 'N/A'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-400 dark:text-slate-400">Brand</dt>
                  <dd className="font-medium text-slate-800 dark:text-slate-100">{item.brand || 'N/A'}</dd>
                </div>
                <div className="flex items-start gap-1.5">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                  <div>
                    <dt className="text-xs text-slate-400 dark:text-slate-400">Location</dt>
                    <dd className="font-medium text-slate-800 dark:text-slate-100">{item.location || 'N/A'}</dd>
                  </div>
                </div>
                <div className="flex items-start gap-1.5">
                  <Calendar className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                  <div>
                    <dt className="text-xs text-slate-400 dark:text-slate-400">Reported</dt>
                    <dd
                      className="font-medium text-slate-800 dark:text-slate-100"
                      title={
                        item[ITEM_COLUMNS.CREATED_AT]
                          ? new Date(item[ITEM_COLUMNS.CREATED_AT]).toLocaleString()
                          : undefined
                      }
                    >
                      {item[ITEM_COLUMNS.CREATED_AT]
                        ? `${formatDate(item[ITEM_COLUMNS.CREATED_AT])} (${new Date(item[ITEM_COLUMNS.CREATED_AT]).toLocaleString()})`
                        : formatDate(item[ITEM_COLUMNS.DATE_REPORTED])}
                    </dd>
                  </div>
                </div>
                {item.profiles?.full_name && (
                  <div className="flex items-start gap-1.5 col-span-2">
                    <UserIcon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                    <div>
                      <dt className="text-xs text-slate-400 dark:text-slate-400">Reported By</dt>
                      <dd className="font-medium text-slate-800 dark:text-slate-100">{item.profiles.full_name}</dd>
                    </div>
                  </div>
                )}
                {(item.tag_number || item.shelf_location) && (
                  <div className="flex items-start gap-1.5 col-span-2">
                    <Tag className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                    <div>
                      <dt className="text-xs text-slate-400 dark:text-slate-400">Inventory</dt>
                      <dd className="font-medium text-slate-800 dark:text-slate-100">
                        {[item.tag_number && `Tag #${item.tag_number}`, item.shelf_location]
                          .filter(Boolean)
                          .join(' · ')}
                      </dd>
                    </div>
                  </div>
                )}
              </dl>

              {privateDetails && (
                <div className="rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <Lock className="h-3.5 w-3.5" />
                    Private Verification Details
                  </div>
                  <p className="mt-1">{privateDetails}</p>
                </div>
              )}

              {Number(item[ITEM_COLUMNS.REWARD_AMOUNT]) > 0 && (
                <div className="rounded-xl border border-[#E7E1D8] dark:border-[#2A3038] bg-[#FAF8F5] dark:bg-[#121518] p-3 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
                      <Award className="h-3.5 w-3.5 text-accent-500" />
                      Reward offered: Rs {item[ITEM_COLUMNS.REWARD_AMOUNT]}
                    </span>
                    <span className="uppercase text-[10px] font-semibold px-2 py-0.5 rounded-full bg-accent-50 text-accent-700 dark:bg-accent-500/20 dark:text-accent-400">
                      {item[ITEM_COLUMNS.REWARD_STATUS] || 'offered'}
                    </span>
                  </div>
                  {item[ITEM_COLUMNS.REWARD_NOTE] && (
                    <p className="text-[#516266] dark:text-[#9BA4AC]">{item[ITEM_COLUMNS.REWARD_NOTE]}</p>
                  )}
                  <p className="text-[11px] text-[#516266] dark:text-[#9BA4AC]">
                    Voluntary pledge arranged directly after verified handover. Platform does not hold funds.
                  </p>
                </div>
              )}

              {item.type === ITEM_TYPES.FOUND && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-950 dark:text-amber-200">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-accent-500 mt-0.5" />
                  <p className="leading-relaxed">
                    <strong>Return &amp; earn Karma:</strong> Please hand found items in at the
                    Campus Collection Office to earn <strong>+100 Karma points</strong> and keep
                    everyone&apos;s privacy safe. Knowingly keeping someone else&apos;s lost
                    property can lead to legal action.
                  </p>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2 border-t border-slate-100 dark:border-slate-800 pt-4">
              {isReporter && (
                <Button
                  variant="primary"
                  onClick={() => navigate(`/matches/${item.id}`)}
                  className="gap-1.5"
                >
                  <Sparkles className="h-4 w-4" />
                  View Matches
                </Button>
              )}
              {canMarkAsFound && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setMarkFoundError('')
                    setConfirmFoundOpen(true)
                  }}
                  className="gap-1.5 border-emerald-600 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-400 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Mark as Found
                </Button>
              )}
              {canClaim && (
                <Button
                  variant="outline"
                  onClick={() => navigate(`/claim/${item.id}`)}
                >
                  Claim This Item
                </Button>
              )}
              {(item.type === ITEM_TYPES.LOST || normalizedStatus === ITEM_STATUSES.RETURNED) && (
                <Button
                  variant="secondary"
                  disabled={sharingCard}
                  onClick={handleSharePng}
                  className="gap-1.5"
                >
                  <Share2 className="h-4 w-4" />
                  {sharingCard ? 'Rendering...' : 'Share PNG Card'}
                </Button>
              )}
              {normalizedStatus === ITEM_STATUSES.RETURNED &&
                Number(item[ITEM_COLUMNS.REWARD_AMOUNT]) > 0 &&
                item[ITEM_COLUMNS.REWARD_STATUS] === 'offered' &&
                !isReporter && (
                  <Button
                    variant="outline"
                    disabled={rewardBusy}
                    onClick={() => handleRewardAction('mark_given')}
                  >
                    Mark Reward Given
                  </Button>
                )}
              {normalizedStatus === ITEM_STATUSES.RETURNED &&
                Number(item[ITEM_COLUMNS.REWARD_AMOUNT]) > 0 &&
                item[ITEM_COLUMNS.REWARD_STATUS] === 'given' &&
                isReporter &&
                item.type === ITEM_TYPES.FOUND && (
                  <Button
                    variant="outline"
                    disabled={rewardBusy}
                    onClick={() => handleRewardAction('confirm_received')}
                  >
                    Confirm Reward Received
                  </Button>
                )}
            </div>
          </div>
        </div>
      </Card>

      <Modal
        isOpen={confirmFoundOpen}
        onClose={() => {
          if (!markingFound) setConfirmFoundOpen(false)
        }}
        title="Confirm Mark as Found"
        size="md"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Are you sure you want to mark <span className="font-semibold text-slate-900 dark:text-white">{item.title}</span> as found?
            This will update its status to <span className="font-semibold">returned</span> and close the lost report.
          </p>
          {markFoundError && (
            <p className="rounded-md border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {markFoundError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              disabled={markingFound}
              onClick={() => setConfirmFoundOpen(false)}
            >
              Keep Lost
            </Button>
            <Button
              variant="primary"
              disabled={markingFound}
              onClick={handleMarkAsFound}
              className="bg-emerald-600 hover:bg-emerald-700"
            >
              {markingFound ? 'Updating...' : 'Confirm Found'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}

export default ItemDetailPage
