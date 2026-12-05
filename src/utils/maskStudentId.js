/**
 * Masks a Student / Staff Registration ID for non-staff display (e.g. 12622756 -> 1262••56).
 */
export function maskStudentId(studentId) {
  const v = String(studentId || '').trim()
  if (!v) return '••••'
  if (v.length >= 6) return `${v.slice(0, 4)}••${v.slice(-2)}`
  if (v.length >= 3) return `${v.slice(0, 1)}••${v.slice(-1)}`
  return '••••'
}
