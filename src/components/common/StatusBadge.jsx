import React from 'react'
import { cn } from '../../utils'

/**
 * Status badge with color coding
 */
export const StatusBadge = ({ status, className }) => {
  const statusStyles = {
    reported: 'bg-slate-100 text-slate-800',
    in_custody: 'bg-primary-100 text-primary-800',
    claimed: 'bg-green-100 text-green-800',
    returned: 'bg-green-100 text-green-800',
    disposed: 'bg-red-100 text-red-800',
    pending: 'bg-yellow-100 text-yellow-800',
    approved: 'bg-green-100 text-green-800',
    rejected: 'bg-red-100 text-red-800',
  }

  const statusMap = {
    LOST: 'reported',
    FOUND: 'in_custody',
    CLAIMED: 'claimed',
    RETURNED: 'returned',
    DISPOSED: 'disposed',
  }

  const resolvedStatus = statusMap[status] || status

  return (
    <span className={cn(
      'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium',
      statusStyles[resolvedStatus] || 'bg-slate-100 text-slate-800',
      className
    )}>
      {resolvedStatus}
    </span>
  )
}

StatusBadge.displayName = 'StatusBadge'
