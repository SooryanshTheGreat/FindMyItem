import { Link } from 'react-router-dom'
import { SITE_CONFIG } from '../../config/site.js'
import { SceneBackground } from '../common/SceneBackground'

export function Footer() {
  return (
    <footer className="relative isolate overflow-hidden border-t border-[var(--border)] bg-[var(--muted)]/85 mt-12">
      <SceneBackground scene="quad" intensity="faint" position="absolute" />
      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6 text-xs text-[var(--text-muted)]">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1 max-w-md">
            <p className="font-display text-sm font-semibold text-[var(--text)]">
              Find <span className="text-[var(--accent)]">MY</span> Item
            </p>
            <p>
              Please report honestly. False lost reports and fake claims waste volunteers&apos; time and are logged for campus desk review.
            </p>
          </div>
          <nav aria-label="Footer navigation" className="flex flex-wrap gap-x-5 gap-y-2 font-medium text-[var(--text)]">
            <Link to="/browse" className="hover:text-primary-700 dark:hover:text-primary-400">Browse</Link>
            <Link to="/returned" className="hover:text-primary-700 dark:hover:text-primary-400">Returned</Link>
            <Link to="/report-lost" className="hover:text-primary-700 dark:hover:text-primary-400">Report Lost</Link>
            <Link to="/report-found" className="hover:text-primary-700 dark:hover:text-primary-400">Report Found</Link>
            <Link to="/my-claims" className="hover:text-primary-700 dark:hover:text-primary-400">My Claims</Link>
            <Link to="/leaderboard" className="hover:text-primary-700 dark:hover:text-primary-400">Leaderboard</Link>
          </nav>
        </div>

        <div className="pt-4 border-t border-[var(--border)] flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-[var(--text)] font-medium">{SITE_CONFIG.getCopyrightText()}</p>
            <p>{SITE_CONFIG.madeByText}</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <a
              href={SITE_CONFIG.linkedinUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Follow SooryanshTheGreat on LinkedIn (opens in a new tab)"
              className="font-medium text-primary-700 dark:text-primary-400 hover:underline"
            >
              {SITE_CONFIG.linkedinLabel}
            </a>
            <a
              href={SITE_CONFIG.githubUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Visit SooryanshTheGreat on GitHub (opens in a new tab)"
              className="font-medium text-primary-700 dark:text-primary-400 hover:underline"
            >
              {SITE_CONFIG.githubLabel}
            </a>
            <a
              href={`mailto:${SITE_CONFIG.supportEmail}`}
              className="font-medium text-primary-700 dark:text-primary-400 hover:underline"
            >
              Support: {SITE_CONFIG.supportEmail}
            </a>
          </div>
        </div>
      </div>
    </footer>
  )
}

export default Footer
