import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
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
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../demo/demoAuth.js'
import { api } from '../../lib/api.js'
import { formatReporterText } from '../../components/items/ReporterLine'
import {
  getItemById,
  getItemPrivateDetails,
  updateItemStatus,
  uploadItemImage,
  validateImageFile,
} from '../../services/itemService.js'
import { updateRewardStatus } from '../../services/recognitionService.js'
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
import { DropoffGuidanceCard } from '../../components/items/DropoffGuidanceCard'
import { PhoneRequiredGate } from '../../components/common/PhoneRequiredGate'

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
  const [privateDetails, setPrivateDetails] = useState(null)
  const [activeClaim, setActiveClaim] = useState(null)
  const [signedPhotoUrl, setSignedPhotoUrl] = useState('')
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
  const [foundModalOpen, setFoundModalOpen] = useState(false)
  const [foundForm, setFoundForm] = useState({
    location: '',
    incident_date: new Date().toISOString().slice(0, 10),
    description: '',
    color: '',
    confirmedGenuine: false,
  })
  const [foundPhotoFile, setFoundPhotoFile] = useState(null)
  const [foundSubmitting, setFoundSubmitting] = useState(false)
  const [foundError, setFoundError] = useState('')
  const [foundResult, setFoundResult] = useState(null)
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
    setActiveClaim(null)
    setSignedPhotoUrl('')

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
    setLoading(false)

    // Load private verification details (staff/reporter) and any existing active claim by this user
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
      let canRevealPhoto = isReporter || isStaff
      if (data.type === ITEM_TYPES.FOUND && !isReporter) {
        const claimsRes = await api.get('/claims/mine').catch(() => null)
        if (reqId !== requestIdRef.current) return
        if (claimsRes?.success && Array.isArray(claimsRes.data)) {
          const activeMatch = claimsRes.data.find(
            (c) =>
              c.item_id === data.id &&
              ['pending', 'approved', 'admin_review'].includes(String(c.claim_status || '').toLowerCase())
          )
          setActiveClaim(activeMatch || null)
          const revealedMatch = claimsRes.data.find(
            (c) =>
              c.item_id === data.id &&
              ['approved', 'completed'].includes(String(c.claim_status || '').toLowerCase())
          )
          if (revealedMatch) canRevealPhoto = true
        }
      }
      if (data.type === ITEM_TYPES.FOUND && canRevealPhoto && (data[ITEM_COLUMNS.IMAGE_URL] || data.image_url)) {
        const photoRes = await api.get(`/items/${encodeURIComponent(data.id)}/photo`).catch(() => null)
        if (reqId !== requestIdRef.current) return
        if (photoRes?.success && photoRes.data?.signedUrl) {
          setSignedPhotoUrl(photoRes.data.signedUrl)
        }
      }
      // Load enriched reporter display after claim/photo calls
      api.get(`/items/${encodeURIComponent(data.id)}`).then((detailRes) => {
        if (reqId !== requestIdRef.current) return
        if (detailRes?.success && detailRes.data && !Array.isArray(detailRes.data)) {
          setItem((prev) => (prev ? { ...prev, ...detailRes.data } : prev))
        }
      }).catch(() => null)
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
  const isAwaitingDropoff =
    item.type === ITEM_TYPES.FOUND && normalizedStatus === ITEM_STATUSES.REPORTED
  const isClaimableFoundStatus =
    normalizedStatus === ITEM_STATUSES.IN_STOCK ||
    normalizedStatus === ITEM_STATUSES.IN_CUSTODY
  // Only a FOUND item received at the office (in_stock or in_custody) can be claimed by a signed-in non-reporter without an existing active claim.
  const canClaim =
    Boolean(user?.id) &&
    item.type === ITEM_TYPES.FOUND &&
    !isReporter &&
    !activeClaim &&
    isClaimableFoundStatus
  const claimUnavailableReason =
    item.type === ITEM_TYPES.FOUND && !isReporter && !activeClaim && !isClaimableFoundStatus
      ? isAwaitingDropoff
        ? 'Claim unavailable: this item is awaiting drop-off at the Security Office.'
        : normalizedStatus === ITEM_STATUSES.RETURNED
          ? 'Claim unavailable: this item has already been returned to its owner.'
          : normalizedStatus === ITEM_STATUSES.CLAIMED
            ? 'Claim unavailable: an approved claim is already in progress for this item.'
            : 'Claim unavailable: this item is no longer active in custody.'
      : null
  const canMarkAsFound =
    item.type === ITEM_TYPES.LOST &&
    (isReporter || isStaff) &&
    normalizedStatus === ITEM_STATUSES.REPORTED
  const isOpenLost =
    item.type === ITEM_TYPES.LOST &&
    !['returned', 'disposed', 'transferred', 'removed'].includes(normalizedStatus)
  const canReportFoundForLost = Boolean(user?.id) && isOpenLost && !isReporter

  const handleSubmitFoundForLost = async (e) => {
    e.preventDefault()
    if (foundSubmitting) return
    setFoundError('')
    if (!foundForm.confirmedGenuine) {
      setFoundError('Please confirm that this report is genuine.')
      return
    }
    setFoundSubmitting(true)
    try {
      let photoUrl = null
      if (foundPhotoFile) {
        const val = validateImageFile(foundPhotoFile)
        if (!val.valid) {
          setFoundError(val.error || 'Invalid image file.')
          setFoundSubmitting(false)
          return
        }
        const up = await uploadItemImage(foundPhotoFile, { userId: user.id })
        if (up.error) {
          setFoundError(up.error.message || 'Image upload failed.')
          setFoundSubmitting(false)
          return
        }
        photoUrl = up.data?.publicUrl || null
      }
      const res = await api.post('/items', {
        type: 'found',
        related_lost_item_id: item.id,
        title: `Found: ${item.title}`.slice(0, 120),
        category: item.category,
        location: foundForm.location.trim(),
        date_lost_or_found: foundForm.incident_date,
        description: foundForm.description.trim(),
        color: foundForm.color.trim(),
        photo_url: photoUrl,
      })
      if (!res.success) {
        setFoundError(res.error || 'Could not submit found report.')
        setFoundSubmitting(false)
        return
      }
      toast.success('Found report submitted! Please bring the item to the Security Office.')
      setFoundResult(res.data)
    } catch (err) {
      setFoundError(err?.message || 'Unexpected error submitting report.')
    } finally {
      setFoundSubmitting(false)
    }
  }
  const imageSrc = item[ITEM_COLUMNS.IMAGE_URL] || item.image_url

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8">
      <div>
        <Button variant="ghost" size="sm" onClick={() => navigate(-1)} className="gap-1.5">
          <ArrowLeft className="h-4 w-4" />
          Back
        </Button>
      </div>

      <Card className="overflow-visible p-0">
        <div className="grid grid-cols-1 lg:grid-cols-12">
          <div className="lg:col-span-7 relative overflow-hidden flex items-center justify-center bg-slate-100 dark:bg-slate-900/60 min-h-[18rem] rounded-t-2xl lg:rounded-l-2xl lg:rounded-tr-none">
            {item.type === ITEM_TYPES.FOUND ? (
              signedPhotoUrl ? (
                <>
                  <img
                    src={signedPhotoUrl}
                    alt={item.title}
                    decoding="async"
                    className="h-full max-h-96 w-full object-cover"
                  />
                  <div className="absolute bottom-3 inset-x-3 rounded-lg bg-[#132A2E]/85 px-3 py-1.5 text-center text-xs font-medium text-[#FAF8F5]">
                    Only you and staff can see this
                  </div>
                </>
              ) : imageSrc ? (
                <>
                  <img
                    src={imageSrc}
                    alt={item.title}
                    decoding="async"
                    className="h-full max-h-96 w-full object-cover blur-md scale-110 pointer-events-none select-none"
                  />
                  <div className="absolute bottom-3 inset-x-3 rounded-lg bg-[#132A2E]/85 px-3 py-1.5 text-center text-xs font-medium text-[#FAF8F5]">
                    Photo hidden to protect the owner
                  </div>
                </>
              ) : (
                <span className="text-sm text-slate-400 dark:text-slate-500">No photo uploaded</span>
              )
            ) : imageSrc ? (
              <img
                src={imageSrc}
                alt={item.title}
                decoding="async"
                className="h-full max-h-96 w-full object-cover"
              />
            ) : (
              <span className="text-sm text-slate-400 dark:text-slate-500">No photo uploaded</span>
            )}
          </div>

          <div className="lg:col-span-5 lg:sticky lg:top-24 self-start flex flex-col justify-between space-y-4 p-6">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-primary-600 dark:text-primary-400">
                  {item.type} · {item.category}
                </span>
                <StatusBadge status={isAwaitingDropoff ? 'awaiting_dropoff' : (item.status || 'reported').toLowerCase()} />
              </div>

              {isAwaitingDropoff && item.dropoff_deadline && (
                <p className="text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-lg px-3 py-1.5">
                  Please deliver by {formatDate(item.dropoff_deadline)}
                </p>
              )}
              {isStaff && item.related_lost_item_id && (
                <p className="text-xs font-medium text-primary-800 dark:text-primary-200 bg-primary-50 dark:bg-primary-950/40 border border-primary-200 dark:border-primary-800 rounded-lg px-3 py-1.5">
                  Reported against lost item{' '}
                  <Link to={`/item/${item.related_lost_item_id}`} className="font-mono underline">
                    #{item.related_lost_item_id.slice(0, 8)}
                  </Link>
                </p>
              )}

              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{item.title}</h1>

              <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {item.description || 'No additional description provided.'}
              </p>

              <dl className="grid grid-cols-2 gap-3 pt-2 text-sm">
                <div>
                  <dt className="text-xs text-[var(--text-muted)]">Colour</dt>
                  <dd className="font-medium text-slate-800 dark:text-slate-100">{item.color || 'N/A'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--text-muted)]">Brand</dt>
                  <dd className="font-medium text-slate-800 dark:text-slate-100">{item.brand || 'N/A'}</dd>
                </div>
                <div className="flex items-start gap-1.5">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">Location</dt>
                    <dd className="font-medium text-slate-800 dark:text-slate-100">{item.location || 'N/A'}</dd>
                  </div>
                </div>
                <div className="flex items-start gap-1.5">
                  <Calendar className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">Reported</dt>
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
                {(item.reported_by_name || item.profiles?.full_name) && (
                  <div className="flex items-start gap-1.5 col-span-2">
                    <UserIcon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                    <div>
                      <dt className="text-xs text-[var(--text-muted)]">Reported By</dt>
                      <dd className="font-medium text-slate-800 dark:text-slate-100">
                        {formatReporterText(
                          {
                            ...item,
                            reported_by_name: item.reported_by_name || item.profiles?.full_name,
                          },
                          { isStaff: resolvedRole === ROLES.ADMIN || resolvedRole === ROLES.CUSTODIAN }
                        )}
                      </dd>
                    </div>
                  </div>
                )}
                {(item.tag_number || item.shelf_location) && (
                  <div className="flex items-start gap-1.5 col-span-2">
                    <Tag className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                    <div>
                      <dt className="text-xs text-[var(--text-muted)]">Inventory</dt>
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
                  {(() => {
                    try {
                      const parsed = JSON.parse(privateDetails)
                      if (Array.isArray(parsed)) {
                        return (
                          <ul className="mt-1 space-y-1 list-disc list-inside">
                            {parsed.map((entry, idx) => (
                              <li key={entry.id || idx}>
                                <span className="font-medium">{entry.question || `Detail ${idx + 1}`}:</span>{' '}
                                {entry.answer || '-'}
                              </li>
                            ))}
                          </ul>
                        )
                      }
                    } catch {
                      // plain text fallback
                    }
                    return <p className="mt-1">{privateDetails}</p>
                  })()}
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

              {item.type === ITEM_TYPES.FOUND && (
                <ol
                  aria-label="Item lifecycle timeline"
                  className="grid grid-cols-4 gap-1.5 text-[11px] font-semibold"
                >
                  {[
                    { key: 'reported', label: 'Reported' },
                    { key: 'in_stock', label: 'In Stock' },
                    { key: 'claimed', label: 'Claimed' },
                    { key: 'returned', label: 'Returned' },
                  ].map((step, sIdx) => {
                    const order = { reported: 0, in_stock: 1, in_custody: 1, claimed: 2, returned: 3 }
                    const currentIdx = order[normalizedStatus] ?? -1
                    const reached = currentIdx >= sIdx
                    return (
                      <li
                        key={step.key}
                        className={`rounded-md border px-2 py-1 text-center ${
                          reached
                            ? 'border-primary-600 bg-primary-50 text-primary-800 dark:border-primary-400 dark:bg-primary-950/60 dark:text-primary-200'
                            : 'border-[var(--border)] bg-[var(--muted)]/40 text-[var(--text-muted)]'
                        }`}
                      >
                        {step.label}
                      </li>
                    )
                  })}
                </ol>
              )}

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
              {canReportFoundForLost && (
                <Button
                  variant="primary"
                  onClick={() => {
                    setFoundResult(null)
                    setFoundError('')
                    setFoundModalOpen(true)
                  }}
                >
                  I found this
                </Button>
              )}
              {activeClaim && (
                <Button
                  variant="primary"
                  onClick={() => navigate('/my-claims')}
                >
                  View your claim
                </Button>
              )}
              {canClaim && (
                <Button
                  variant="primary"
                  onClick={() => navigate(`/claim/${item.id}`)}
                >
                  Claim this item
                </Button>
              )}
              {claimUnavailableReason && (
                <p className="w-full text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-lg px-3 py-2">
                  {claimUnavailableReason}
                </p>
              )}
              {item.receipt_id && (isReporter || isStaff) && (
                <Button
                  variant="outline"
                  onClick={() => navigate(`/receipt/${item.receipt_id}`)}
                >
                  View Office Receipt ({item.receipt_id})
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

      {isAwaitingDropoff && isReporter && (
        <DropoffGuidanceCard item={item} />
      )}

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

      <Modal
        isOpen={foundModalOpen}
        onClose={() => {
          if (!foundSubmitting) setFoundModalOpen(false)
        }}
        title={foundResult ? 'Drop-off Confirmation' : `I found "${item.title}"`}
        size="lg"
      >
        <PhoneRequiredGate userId={user?.id}>
          {foundResult ? (
            <div className="space-y-4">
              <DropoffGuidanceCard item={foundResult} />
              <div className="flex justify-end">
                <Button onClick={() => setFoundModalOpen(false)}>Done</Button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmitFoundForLost} className="space-y-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 p-3 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                Please report honestly. False reports and fake claims waste volunteers&apos; time and can keep items from their real owners. All reports and claims are logged, and false ones can lead to account suspension and referral to campus authorities.
              </div>
              {foundError && (
                <p className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {foundError}
                </p>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    Where did you find it? *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    placeholder="e.g. Main Library 2nd floor"
                    value={foundForm.location}
                    onChange={(e) => setFoundForm((p) => ({ ...p, location: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    When did you find it? *
                  </label>
                  <input
                    type="date"
                    required
                    max={new Date().toISOString().slice(0, 10)}
                    value={foundForm.incident_date}
                    onChange={(e) => setFoundForm((p) => ({ ...p, incident_date: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                  Colour (optional)
                </label>
                <input
                  type="text"
                  maxLength={50}
                  placeholder="e.g. Black"
                  value={foundForm.color}
                  onChange={(e) => setFoundForm((p) => ({ ...p, color: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                  Description (colour, condition, anything distinctive) *
                </label>
                <textarea
                  required
                  minLength={10}
                  maxLength={2000}
                  rows={3}
                  placeholder="Describe condition, markings, stickers, etc. (at least 10 characters)"
                  value={foundForm.description}
                  onChange={(e) => setFoundForm((p) => ({ ...p, description: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                  Optional Photo
                </label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setFoundPhotoFile(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-slate-600 dark:text-slate-300"
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-800 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  required
                  checked={foundForm.confirmedGenuine}
                  onChange={(e) => setFoundForm((p) => ({ ...p, confirmedGenuine: e.target.checked }))}
                  className="h-4 w-4 rounded border-slate-300 text-primary-600"
                />
                <span>I confirm this is genuine</span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setFoundModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={foundSubmitting}>
                  {foundSubmitting ? 'Submitting...' : 'Submit Found Report'}
                </Button>
              </div>
            </form>
          )}
        </PhoneRequiredGate>
      </Modal>
    </div>
  )
}

export default ItemDetailPage
