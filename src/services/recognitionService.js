import { supabase } from '../lib/supabase.js'

export function computeBadges(returnsCount) {
  const count = Number(returnsCount) || 0
  const badges = []
  if (count >= 1) badges.push('First Return')
  if (count >= 5) badges.push('5 Returns')
  if (count >= 10) badges.push('Campus Hero')
  return badges
}

export async function getLeaderboard(period = 'all') {
  const { data, error } = await supabase.rpc('get_finder_leaderboard', {
    p_period: period === 'month' ? 'month' : 'all',
  })
  return { data: data || [], error }
}

export async function setLeaderboardOptIn(optIn) {
  const { data, error } = await supabase.rpc('set_leaderboard_opt_in', {
    p_opt_in: Boolean(optIn),
  })
  return { data, error }
}

export async function getMyPointsEvents(userId) {
  if (!userId) return { data: [], error: null }
  const { data, error } = await supabase
    .from('points_events')
    .select('id, user_id, item_id, handover_id, points, reason, note, revoked_at, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
  return { data: data || [], error }
}

export async function revokePointsEvent(eventId, reason = 'Revoked by administrator') {
  const { data, error } = await supabase.rpc('revoke_points_event', {
    p_event_id: eventId,
    p_reason: reason,
  })
  return { data, error }
}

export async function updateRewardStatus(itemId, action) {
  const { data, error } = await supabase.rpc('update_reward_handover_status', {
    p_item_id: itemId,
    p_action: action,
  })
  return { data, error }
}
