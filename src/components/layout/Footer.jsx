import { Link } from 'react-router-dom'
import { SceneBackground } from '../common/SceneBackground'

export function Footer() {
  return (
    <footer className="relative overflow-hidden border-t border-[var(--border)] bg-[var(--muted)]/60 mt-12">
      <SceneBackground scene="quad" intensity="faint" position="absolute" />
      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[var(--text-muted)]">
        <div className="space-y-1 max-w-md">
          <p className="font-display text-sm font-semibold text-[var(--text)]">
            Find <span className="text-accent-500">MY</span> Item
          </p>
          <p>
            Please report honestly. False lost reports and fake claims waste volunteers&apos; time and are logged for campus desk review.
          </p>
        </div>
        <nav aria-label="Footer navigation" className="flex flex-wrap gap-x-5 gap-y-2 font-medium text-[var(--text)]">
          <Link to="/browse" className="hover:text-primary-600 dark:hover:text-primary-400">Browse</Link>
          <Link to="/returned" className="hover:text-primary-600 dark:hover:text-primary-400">Returned</Link>
          <Link to="/report-lost" className="hover:text-primary-600 dark:hover:text-primary-400">Report Lost</Link>
          <Link to="/report-found" className="hover:text-primary-600 dark:hover:text-primary-400">Report Found</Link>
          <Link to="/my-claims" className="hover:text-primary-600 dark:hover:text-primary-400">My Claims</Link>
          <Link to="/leaderboard" className="hover:text-primary-600 dark:hover:text-primary-400">Leaderboard</Link>
        </nav>
      </div>
    </footer>
  )
}

export default Footer
