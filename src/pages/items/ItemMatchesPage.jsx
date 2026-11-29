import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  RefreshCw,
  ShieldAlert,
  AlertCircle,
  PackageX,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../demo/demoAuth.js'
import { getItemById } from '../../services/itemService.js'
import {
  ITEM_OWNER_COLUMN,
  ROLES,
  normalizeEnum,
} from '../../utils/dbContract.js'
import {
  findMatchesForItem,
  generateMatchesForItem,
} from '../../services/matchingService.js'
import { SuggestedMatchesList } from '../../components/items/SuggestedMatchesList'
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
 * Matches review page for a specific lost/found item.
 * Guarded so only the item's reporter, a Custodian, or an Admin can view matches.
 */
export function ItemMatchesPage() {
  const { itemId } = useParams()
  const navigate = useNavigate()
  const { user, loading: authLoading, role } = useAuth()

  const [item, setItem] = useState(null)
  const [matches, setMatches] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [notFound, setNotFound] = useState(false)
  const [unauthorized, setUnauthorized] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  // `AuthContext` exposes `role` as a *new* Promise on every provider render;
  // resolve it once so the load callback does not change identity each time.
  const [resolvedRole, setResolvedRole] = useState(ROLES.MEMBER)
  const [roleResolved, setRoleResolved] = useState(false)
  const requestIdRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    resolveUserRole(role).then((value) => {
      if (cancelled) return
      setResolvedRole(value)
      setRoleResolved(true)
    })
    return () => {
      cancelled = true
    }
  }, [role])

  // Invalidate any in-flight request on unmount so late responses do not write state.
  useEffect(() => () => {
    requestIdRef.current += 1
  }, [])

  const loadItemAndMatches = useCallback(async (persistOnRefresh = false) => {
    // Wait for the role before deciding authorised vs denied, so staff never see
    // a flash of Access Denied while the Promise is still pending.
    if (authLoading || !roleResolved) return

    const reqId = ++requestIdRef.current
    if (persistOnRefresh) {
      setRefreshing(true)
    } else {
      setLoading(true)
    }
    setNotFound(false)
    setUnauthorized(false)
    setErrorMessage('')

    const { data: targetItem, error: itemError } = await getItemById(itemId)
    if (reqId !== requestIdRef.current) return

    if (itemError) {
      const isMissing = itemError.code === 'PGRST116' || /not found|0 rows/i.test(itemError.message || '')
      if (isMissing) {
        setNotFound(true)
      } else {
        setErrorMessage(itemError.message || 'Failed to load item.')
      }
      setLoading(false)
      setRefreshing(false)
      return
    }

    if (!targetItem) {
      setNotFound(true)
      setLoading(false)
      setRefreshing(false)
      return
    }

    const isReporter = Boolean(
      user?.id && targetItem[ITEM_OWNER_COLUMN] && user.id === targetItem[ITEM_OWNER_COLUMN]
    )
    const isStaff = resolvedRole === ROLES.ADMIN || resolvedRole === ROLES.CUSTODIAN

    if (!user?.id || (!isReporter && !isStaff)) {
      setItem(targetItem)
      setUnauthorized(true)
      setLoading(false)
      setRefreshing(false)
      return
    }

    setItem(targetItem)

    const matchFn = persistOnRefresh ? generateMatchesForItem : findMatchesForItem
    const { data: matchResults, error: matchError } = await matchFn(targetItem, {
      threshold: 40,
      limit: 20,
    })
    if (reqId !== requestIdRef.current) return

    if (matchError) {
      setErrorMessage(matchError.message || 'Failed to evaluate matches.')
    } else {
      setMatches(matchResults || [])
      if (persistOnRefresh) {
        toast.success(`Found ${(matchResults || []).length} potential match(es).`)
      }
    }

    setLoading(false)
    setRefreshing(false)
  }, [itemId, user?.id, authLoading, roleResolved, resolvedRole])

  useEffect(() => {
    loadItemAndMatches(false)
  }, [loadItemAndMatches])

  if (authLoading || loading) {
    return (
      <div className="mx-auto max-w-4xl space-y-4 px-4 py-8">
        <Card className="h-24 animate-pulse bg-slate-100 dark:bg-slate-800/60" />
        <Card className="h-32 animate-pulse bg-slate-100 dark:bg-slate-800/60" />
        <Card className="h-32 animate-pulse bg-slate-100 dark:bg-slate-800/60" />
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
            Could not locate item "{itemId}".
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

  if (unauthorized) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <Card className="border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-8 text-center">
          <ShieldAlert className="mx-auto mb-3 h-10 w-10 text-amber-600 dark:text-amber-400" />
          <h2 className="text-xl font-semibold text-amber-950 dark:text-amber-200">Access Denied</h2>
          <p className="mt-1 text-sm text-amber-800 dark:text-amber-300">
            Only the item reporter, Custodians, or Administrators can view suggested matches for this report.
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Button variant="outline" onClick={() => navigate(`/item/${itemId}`)}>
              View Item
            </Button>
            <Button variant="secondary" onClick={() => navigate('/browse')}>
              Browse Items
            </Button>
          </div>
        </Card>
      </div>
    )
  }

  if (errorMessage && !item) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <Card className="border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-8 text-center">
          <AlertCircle className="mx-auto mb-3 h-8 w-8 text-red-600 dark:text-red-400" />
          <p className="text-sm font-medium text-red-800 dark:text-red-200">{errorMessage}</p>
          <div className="mt-4 flex justify-center">
            <Button variant="outline" onClick={() => loadItemAndMatches(false)}>
              Retry
            </Button>
          </div>
        </Card>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" size="sm" onClick={() => navigate(`/item/${itemId}`)} className="gap-1.5">
          <ArrowLeft className="h-4 w-4" />
          Back to Item
        </Button>

        <Button
          variant="outline"
          size="sm"
          disabled={refreshing}
          onClick={() => loadItemAndMatches(true)}
          className="gap-1.5"
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Refreshing...' : 'Refresh & Save Matches'}
        </Button>
      </div>

      {item && (
        <Card className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-xs font-semibold uppercase tracking-wide text-primary-600 dark:text-primary-400">
                Matches for {item.type} · {item.category}
              </span>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">{item.title}</h1>
            </div>
            <StatusBadge status={(item.status || 'reported').toLowerCase()} />
          </div>
        </Card>
      )}

      <SuggestedMatchesList
        matches={matches}
        loading={refreshing}
        error={errorMessage}
        sourceItem={item}
      />
    </div>
  )
}

export default ItemMatchesPage
