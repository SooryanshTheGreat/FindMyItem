import { supabaseAdmin } from '../lib/supabaseAdmin.js'
import { maskStudentId } from '../utils/maskStudentId.js'

/**
 * Enriches an array of item rows with safe reporter display fields.
 * - Everyone sees `reported_by_name` and `reported_by_student_id_masked` (e.g. 1262••56).
 * - Only staff (`isStaff: true`) see full `reported_by_student_id` and `logged_by_staff_name`.
 */
export async function enrichItemsWithReporter(items, { isStaff = false } = {}) {
  const rows = Array.isArray(items) ? items : []
  if (rows.length === 0) return []

  const profileIds = new Set()
  const proxyIds = new Set()

  for (const item of rows) {
    if (item?.created_by) profileIds.add(item.created_by)
    if (item?.logged_by_staff_id) profileIds.add(item.logged_by_staff_id)
    if (item?.proxy_reporter_id) proxyIds.add(item.proxy_reporter_id)
  }

  const proxyMap = new Map()
  if (proxyIds.size > 0) {
    const { data: proxies } = await supabaseAdmin
      .from('proxy_reporters')
      .select('id, full_name, student_id, linked_profile_id')
      .in('id', [...proxyIds])
    for (const p of proxies || []) {
      proxyMap.set(p.id, p)
      if (p.linked_profile_id) profileIds.add(p.linked_profile_id)
    }
  }

  const profileMap = new Map()
  if (profileIds.size > 0) {
    const { data: profiles } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, student_id')
      .in('id', [...profileIds])
    for (const prof of profiles || []) {
      profileMap.set(prof.id, prof)
    }
  }

  return rows.map((item) => {
    const proxy = item?.proxy_reporter_id ? proxyMap.get(item.proxy_reporter_id) : null
    const isUnlinkedProxy = Boolean(proxy && !proxy.linked_profile_id)
    const ownerProfile = isUnlinkedProxy
      ? null
      : profileMap.get(proxy?.linked_profile_id || item?.created_by)
    const staffProfile = item?.logged_by_staff_id
      ? profileMap.get(item.logged_by_staff_id)
      : null

    const rawSid = isUnlinkedProxy
      ? proxy.student_id
      : (item?.reporter_student_id || ownerProfile?.student_id || '')

    const reportedByName = isUnlinkedProxy
      ? proxy.full_name
      : (ownerProfile?.full_name || 'Campus Member')

    return {
      ...item,
      reported_by_name: reportedByName,
      reported_by_student_id_masked: rawSid ? maskStudentId(rawSid) : null,
      reported_by_student_id: isStaff && rawSid ? rawSid : null,
      logged_by_staff_name:
        isStaff && item?.logged_by_staff_id ? (staffProfile?.full_name || 'Staff') : null,
      is_proxy_unlinked: isUnlinkedProxy,
    }
  })
}
