
import { cn } from '../../utils'

/**
 * Status badge with color coding
 */
export const StatusBadge = ({ status, className }) => {
  const statusStyles = {
    reported: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200',
    awaiting_dropoff: 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200',
    in_custody: 'bg-primary-100 text-primary-800 dark:bg-primary-900/50 dark:text-primary-300',
    in_stock: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-300',
    claimed: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
    returned: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
    disposed: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
    transferred: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300',
    pending: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
    approved: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
    admin_review: 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300',
    completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
    rejected: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
    expired: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-400',
  }

  const statusMap = {
    LOST: 'reported',
    FOUND: 'in_custody',
    CLAIMED: 'claimed',
    RETURNED: 'returned',
    DISPOSED: 'disposed',
  }

  const statusLabels = {
    reported: 'Reported',
    awaiting_dropoff: 'Awaiting drop-off',
    in_custody: 'In Custody',
    in_stock: 'In Stock',
    claimed: 'Claimed',
    returned: 'Returned',
    disposed: 'Disposed',
    transferred: 'Transferred',
    pending: 'Pending',
    approved: 'Approved',
    admin_review: 'Admin Review',
    completed: 'Completed',
    rejected: 'Rejected',
    expired: 'Expired',
  }

  const resolvedStatus = statusMap[status] || status
  const label = statusLabels[resolvedStatus] || String(resolvedStatus || 'Unknown').replace(/_/g, ' ')

  return (
    <span className={cn(
      'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize',
      statusStyles[resolvedStatus] || 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200',
      className
    )}>
      {label}
    </span>
  )
}

StatusBadge.displayName = 'StatusBadge'
