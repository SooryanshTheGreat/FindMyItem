import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  Calendar,
  MapPin,
  Sparkles,
  Tag,
  User as UserIcon,
  AlertCircle,
  PackageX,
  Lock,
} from 'lucide-react'
import { useAuth } from '../../demo/demoAuth.js'
import {
  getItemById,
  getItemPrivateDetails,
} from '../../services/itemService.js'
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
  const [privateDetails, setPrivateDetails] = useState(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  // `AuthContext` currently exposes `role` as a *new* Promise on every provider
  // render, so resolving it inside loadItem made every provider re-render a new
  // fetch. Resolve it once into a string and depend on that instead.
  const [resolvedRole, setResolvedRole] = useState(ROLES.MEMBER)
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
    setLoading(false)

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

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <Card className="h-80 animate-pulse bg-slate-100" />
      </div>
    )
  }

  if (notFound) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <Card className="p-8 text-center">
          <PackageX className="mx-auto mb-3 h-10 w-10 text-slate-400" />
          <h2 className="text-xl font-semibold text-slate-900">Item not found</h2>
          <p className="mt-1 text-sm text-slate-500">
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
        <Card className="border-red-200 bg-red-50 p-8 text-center">
          <AlertCircle className="mx-auto mb-3 h-8 w-8 text-red-600" />
          <h2 className="text-lg font-semibold text-red-900">Unable to load item</h2>
          <p className="mt-1 text-sm text-red-700">{errorMessage}</p>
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
  // Only a FOUND item still waiting for an owner can be claimed by someone else.
  const canClaim =
    item.type === ITEM_TYPES.FOUND &&
    !isReporter &&
    (item.status === ITEM_STATUSES.REPORTED || item.status === ITEM_STATUSES.IN_CUSTODY)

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
          <div className="flex items-center justify-center bg-slate-100 min-h-[16rem]">
            {item.image_url ? (
              <img
                src={item.image_url}
                alt={item.title}
                className="h-full max-h-96 w-full object-cover"
              />
            ) : (
              <span className="text-sm text-slate-400">No photo uploaded</span>
            )}
          </div>

          <div className="flex flex-col justify-between space-y-4 p-6">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-primary-600">
                  {item.type} · {item.category}
                </span>
                <StatusBadge status={(item.status || 'reported').toLowerCase()} />
              </div>

              <h1 className="text-2xl font-bold text-slate-900">{item.title}</h1>

              <p className="text-sm leading-relaxed text-slate-600">
                {item.description || 'No additional description provided.'}
              </p>

              <dl className="grid grid-cols-2 gap-3 pt-2 text-sm">
                <div>
                  <dt className="text-xs text-slate-400">Colour</dt>
                  <dd className="font-medium text-slate-800">{item.color || 'N/A'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-400">Brand</dt>
                  <dd className="font-medium text-slate-800">{item.brand || 'N/A'}</dd>
                </div>
                <div className="flex items-start gap-1.5">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                  <div>
                    <dt className="text-xs text-slate-400">Location</dt>
                    <dd className="font-medium text-slate-800">{item.location || 'N/A'}</dd>
                  </div>
                </div>
                <div className="flex items-start gap-1.5">
                  <Calendar className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                  <div>
                    <dt className="text-xs text-slate-400">Reported</dt>
                    <dd className="font-medium text-slate-800">
                      {formatDate(item[ITEM_COLUMNS.DATE_REPORTED] || item[ITEM_COLUMNS.CREATED_AT])}
                    </dd>
                  </div>
                </div>
                {item.profiles?.full_name && (
                  <div className="flex items-start gap-1.5 col-span-2">
                    <UserIcon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    <div>
                      <dt className="text-xs text-slate-400">Reported By</dt>
                      <dd className="font-medium text-slate-800">{item.profiles.full_name}</dd>
                    </div>
                  </div>
                )}
                {(item.tag_number || item.shelf_location) && (
                  <div className="flex items-start gap-1.5 col-span-2">
                    <Tag className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    <div>
                      <dt className="text-xs text-slate-400">Inventory</dt>
                      <dd className="font-medium text-slate-800">
                        {[item.tag_number && `Tag #${item.tag_number}`, item.shelf_location]
                          .filter(Boolean)
                          .join(' · ')}
                      </dd>
                    </div>
                  </div>
                )}
              </dl>

              {privateDetails && (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <Lock className="h-3.5 w-3.5" />
                    Private Verification Details
                  </div>
                  <p className="mt-1">{privateDetails}</p>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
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
              {canClaim && (
                <Button
                  variant="outline"
                  onClick={() => navigate(`/claim/${item.id}`)}
                >
                  Claim This Item
                </Button>
              )}
            </div>
          </div>
        </div>
      </Card>
    </div>
  )
}

export default ItemDetailPage
