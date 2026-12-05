import { Link } from 'react-router-dom'
import { ART_SCENES } from '../../assets/art/manifest.js'
import { Button } from './Button'
import { CategoryIcon } from './CategoryIcon'

/**
 * Reusable illustrated empty state featuring the park-bench scene, category
 * badge, explanation copy, and optional primary/secondary CTAs.
 */
export function EmptyState({
  title = 'Nothing here yet',
  description = '',
  category = '',
  actionLabel = '',
  actionTo = '',
  onAction,
  secondaryLabel = '',
  secondaryTo = '',
  children,
}) {
  const bench = ART_SCENES.bench
  return (
    <div className="rounded-2xl border border-[#e2dacb] dark:border-[#273c47] bg-[var(--surface)] md:backdrop-blur-sm p-6 sm:p-8 text-center shadow-sm space-y-4">
      <div className="relative mx-auto max-w-sm overflow-hidden rounded-xl border border-[#e2dacb] dark:border-[#273c47] bg-[#faf4e8] dark:bg-[#132128]">
        <picture>
          {bench.widths[640]?.avif && (
            <source type="image/avif" srcSet={`${bench.widths[640].avif} 640w, ${bench.widths[1280].avif} 1280w`} sizes="384px" />
          )}
          <source type="image/webp" srcSet={`${bench.widths[640].webp} 640w, ${bench.widths[1280].webp} 1280w`} sizes="384px" />
          <img
            src={bench.widths[640].webp}
            alt="Campus bench with lost belongings"
            loading="lazy"
            decoding="async"
            className="h-40 w-full object-cover opacity-90 dark:opacity-80 dark:brightness-90"
          />
        </picture>
        {category && (
          <div className="absolute bottom-2 right-2 rounded-full bg-white/90 dark:bg-[#0d171c]/90 p-1 shadow">
            <CategoryIcon category={category} size={32} />
          </div>
        )}
      </div>

      <div className="space-y-1.5 max-w-md mx-auto">
        <h3 className="font-display text-lg font-semibold text-[#132a2e] dark:text-[#f3efea]">
          {title}
        </h3>
        {description && (
          <p className="text-sm text-[#4b5d61] dark:text-[#a6b7bf] leading-relaxed">
            {description}
          </p>
        )}
      </div>

      {children}

      {(actionLabel || secondaryLabel) && (
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          {actionLabel && actionTo ? (
            <Link
              to={actionTo}
              className="inline-flex items-center justify-center rounded-xl bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 transition-colors"
            >
              {actionLabel}
            </Link>
          ) : actionLabel && onAction ? (
            <Button variant="primary" size="sm" onClick={onAction}>
              {actionLabel}
            </Button>
          ) : null}

          {secondaryLabel && secondaryTo && (
            <Link
              to={secondaryTo}
              className="inline-flex items-center justify-center rounded-xl border border-[#d2c8b8] dark:border-[#344d5b] bg-white dark:bg-[#182932] px-4 py-2 text-sm font-semibold text-[#132a2e] dark:text-[#f3efea] hover:bg-[#f2ede4] dark:hover:bg-[#1f343f] transition-colors"
            >
              {secondaryLabel}
            </Link>
          )}
        </div>
      )}
    </div>
  )
}

export default EmptyState
