import { cn } from '../../utils'

/**
 * Responsive data table: sticky header on desktop (`md+`) with quick row fade,
 * and stacked mobile cards (`< md`) so narrow viewports never overflow.
 */
export const Table = ({
  headers,
  rows,
  className = '',
  striped = true,
  compact = false,
}) => {
  const tableClass = cn(
    'min-w-full divide-y divide-[var(--border)] rounded-lg',
    className
  )

  return (
    <div>
      {/* Mobile card layout (< md) */}
      <div className="space-y-3 md:hidden">
        {rows.map((row, i) => (
          <div
            key={i}
            className="animate-fade-up rounded-xl border border-[var(--border)] bg-[var(--surface-raised)] p-4 space-y-2 shadow-sm"
          >
            {headers.map((header, j) => (
              <div key={j} className="flex items-start justify-between gap-3 text-sm">
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)] shrink-0">
                  {header}
                </span>
                <div className="text-right text-[var(--text)] break-words min-w-0">
                  {row[header]}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>

      {/* Desktop table with sticky header (md+) */}
      <div className="hidden md:block max-h-[34rem] overflow-auto">
        <table className={tableClass}>
          <thead className="sticky top-0 z-10 bg-[var(--muted)] border-b border-[var(--border)]">
            <tr>
              {headers.map((header, i) => (
                <th
                  key={i}
                  className="px-4 py-3 text-left text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap"
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={cn('divide-y divide-[var(--border)]', compact && 'text-sm')}>
            {rows.map((row, i) => (
              <tr
                key={i}
                className={cn(
                  'animate-fade-up transition-colors hover:bg-[var(--muted)]/60',
                  striped && i % 2 === 0 && 'bg-[var(--muted)]/25'
                )}
              >
                {headers.map((header, j) => (
                  <td key={j} className="px-4 py-3 text-sm text-[var(--text)]">
                    {row[header]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

Table.displayName = 'Table'
