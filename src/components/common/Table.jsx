import React from 'react'
import { cn } from '../../utils'

/**
 * Table component for displaying data
 */
export const Table = ({ 
  headers, 
  rows, 
  className = '',
  striped = true,
  compact = false
}) => {
  const tableClass = cn(
    'min-w-full divide-y divide-slate-200 rounded-md overflow-hidden',
    className
  )

  const theadClass = cn(
    'bg-slate-50',
    striped && 'divide-y',
  )

  const tbodyClass = cn(
    compact && 'text-sm',
  )

  return (
    <div className="overflow-x-auto">
      <table className={tableClass}>
        <thead>
          <tr>
            {headers.map((header, i) => (
              <th key={i} className={cn(
                'px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase',
                striped && 'border-b border-slate-200'
              )}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className={cn(
              striped && i % 2 === 0 && 'bg-slate-50',
              tbodyClass
            )}>
              {headers.map((header, j) => (
                <td key={j} className="px-6 py-3 text-sm text-slate-700">
                  {row[header]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

Table.displayName = 'Table'