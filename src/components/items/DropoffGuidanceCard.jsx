import { Building2, Calendar, CheckSquare, Printer, ShieldCheck } from 'lucide-react'
import { OFFICE_INFO } from '../../config/site'
import { formatDate } from '../../utils'
import { Button } from '../common/Button'

export function DropoffGuidanceCard({ item, className = '' }) {
  if (!item) return null
  const refCode = item.dropoff_ref || 'Pending'
  const deadlineText = item.dropoff_deadline ? formatDate(item.dropoff_deadline) : 'Within 3 days'

  return (
    <div
      className={`rounded-2xl border-2 border-primary-300 dark:border-primary-700 bg-primary-50/90 dark:bg-primary-950/50 p-6 space-y-4 text-[#132A2E] dark:text-[#F3EFEA] print:border-slate-400 print:bg-white print:text-black ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-primary-600 p-2.5 text-white shrink-0 print:hidden">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-primary-700 dark:text-primary-300">
              Drop-Off Guidance
            </p>
            <h3 className="text-lg font-bold">
              Thank you. Please take the item to the Security Office
            </h3>
            {item.title && (
              <p className="text-sm text-[#516266] dark:text-[#9BA4AC] mt-0.5">
                Item: <span className="font-semibold text-[#132A2E] dark:text-[#F3EFEA]">{item.title}</span>
              </p>
            )}
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => window.print()}
          className="gap-1.5 print:hidden"
        >
          <Printer className="h-4 w-4" />
          Print Guidance
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-xl border border-primary-200 dark:border-primary-800 bg-white dark:bg-[#132A2E]/60 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#516266] dark:text-[#9BA4AC]">
            Drop-Off Reference Code
          </p>
          <p className="mt-1 font-mono text-xl font-bold tracking-wider text-primary-700 dark:text-primary-300">
            {refCode}
          </p>
        </div>
        <div className="rounded-xl border border-primary-200 dark:border-primary-800 bg-white dark:bg-[#132A2E]/60 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#516266] dark:text-[#9BA4AC] flex items-center gap-1">
            <Calendar className="h-3.5 w-3.5" />
            Delivery Deadline
          </p>
          <p className="mt-1 text-base font-semibold">Please deliver by {deadlineText}</p>
        </div>
      </div>

      <div className="rounded-xl border border-primary-200 dark:border-primary-800 bg-white/80 dark:bg-[#132A2E]/40 p-4 space-y-2 text-sm">
        <p className="font-semibold">{OFFICE_INFO.name}</p>
        <p className="text-[#516266] dark:text-[#9BA4AC]">
          <span className="font-medium text-[#132A2E] dark:text-[#F3EFEA]">Location:</span> {OFFICE_INFO.location}
        </p>
        <p className="text-[#516266] dark:text-[#9BA4AC]">
          <span className="font-medium text-[#132A2E] dark:text-[#F3EFEA]">Hours:</span> {OFFICE_INFO.hours}
        </p>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <div className="flex items-start gap-2">
          <CheckSquare className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">What to bring: </span>
            <span>{OFFICE_INFO.bringList.join(' and ')}</span>
          </div>
        </div>
        <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span>{OFFICE_INFO.safetyNote}</span>
        </div>
      </div>
    </div>
  )
}
