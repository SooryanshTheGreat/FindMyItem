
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
    'min-w-full divide-y divide-slate-200 dark:divide-slate-800 rounded-lg overflow-hidden',
    className
  )

  const theadClass = cn(
    'bg-slate-50 dark:bg-slate-900/60',
    striped && 'divide-y dark:divide-slate-800',
  )

  const tbodyClass = cn(
    compact && 'text-sm',
  )

  return (
    <div className="overflow-x-auto">
      <table className={tableClass}>
        <thead className={theadClass}>
          <tr>
            {headers.map((header, i) => (
              <th key={i} className={cn(
                'px-6 py-3 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider',
                striped && 'border-b border-slate-200 dark:border-slate-800'
              )}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
          {rows.map((row, i) => (
            <tr key={i} className={cn(
              'transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40',
              striped && i % 2 === 0 && 'bg-slate-50/50 dark:bg-slate-900/25',
              tbodyClass
            )}>
              {headers.map((header, j) => (
                <td key={j} className="px-6 py-3 text-sm text-slate-700 dark:text-slate-300">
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