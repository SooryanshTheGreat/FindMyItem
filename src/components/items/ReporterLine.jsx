import { maskStudentId } from '../../utils/maskStudentId.js'

/**
 * Formats a safe "Reported by ..." summary for an item.
 * - Non-staff: "Reported by <name> (1262••56)"
 * - Staff: "Reported by <name> (12622756)" + optional " · logged by <custodian>"
 */
export function formatReporterText(item, { isStaff = false } = {}) {
  if (!item) return ''
  const name = item.reported_by_name || item.reporter?.full_name || 'Campus Member'
  const sid = isStaff
    ? (item.reported_by_student_id || item.reporter_student_id || item.reported_by_student_id_masked || '')
    : (item.reported_by_student_id_masked || (item.reporter_student_id ? maskStudentId(item.reporter_student_id) : ''))
  const idPart = sid ? ` (${sid})` : ''
  const staffPart = isStaff && item.logged_by_staff_name ? ` · logged by ${item.logged_by_staff_name}` : ''
  return `Reported by ${name}${idPart}${staffPart}`
}

export function ReporterLine({ item, isStaff = false, className = '' }) {
  const text = formatReporterText(item, { isStaff })
  if (!text) return null
  return (
    <p className={`text-xs text-[var(--text-muted)] ${className}`}>
      {text}
    </p>
  )
}
