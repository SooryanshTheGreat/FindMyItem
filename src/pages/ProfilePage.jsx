import { Moon, Sun } from 'lucide-react'
import { Button } from '../components/common/Button'
import { Card } from '../components/common/Card'
import { useAuth } from '../contexts/AuthContext'
import { useTheme } from '../contexts/ThemeContext'

export default function ProfilePage() {
  const { user, profile, role, signOut } = useAuth()
  const { isDark, toggleTheme } = useTheme()

  return (
    <div className="max-w-2xl mx-auto p-6 space-y-6">
      <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Profile &amp; Preferences</h1>
      <Card title="Account Details">
        <div className="space-y-3 text-sm">
          <div>
            <span className="text-slate-500 dark:text-slate-400">Full Name: </span>
            <span className="font-medium text-slate-900 dark:text-white">
              {profile?.full_name || user?.user_metadata?.full_name || '-'}
            </span>
          </div>
          <div>
            <span className="text-slate-500 dark:text-slate-400">Email: </span>
            <span className="font-medium text-slate-900 dark:text-white">{user?.email || '-'}</span>
          </div>
          <div>
            <span className="text-slate-500 dark:text-slate-400">Student / Staff ID: </span>
            <span className="font-medium text-slate-900 dark:text-white">
              {profile?.student_id || user?.user_metadata?.student_id || '-'}
            </span>
          </div>
          <div>
            <span className="text-slate-500 dark:text-slate-400">Role: </span>
            <span className="inline-block rounded bg-primary-100 dark:bg-primary-900/50 px-2 py-0.5 text-xs font-semibold uppercase text-primary-700 dark:text-primary-300">
              {role || 'member'}
            </span>
          </div>
        </div>
      </Card>

      <Card title="Appearance">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-white">Theme Mode</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Currently using {isDark ? 'Dark' : 'Light'} mode (saved in localStorage).
            </p>
          </div>
          <Button variant="outline" onClick={toggleTheme}>
            {isDark ? <Sun className="h-4 w-4 mr-2" /> : <Moon className="h-4 w-4 mr-2" />}
            Switch to {isDark ? 'Light' : 'Dark'}
          </Button>
        </div>
      </Card>

      <div>
        <Button variant="danger" onClick={() => signOut()}>
          Sign Out
        </Button>
      </div>
    </div>
  )
}
