import { supabaseAdmin } from '../lib/supabaseAdmin.js'
import { ERROR_CODES, errorResponse, successResponse, validateUuid } from '../services/serviceUtils.js'

/**
 * Executes the PostgreSQL `expire_stale_handovers` RPC to mark expired unverified
 * handovers as `EXPIRED`, revert associated `APPROVED` claims to `PENDING`,
 * restore `CLAIMED` items to their pre-claim status (`IN_STOCK`), and record
 * system-attributed audit rows.
 *
 * Designed as a fallback/external job when `pg_cron` is unavailable.
 *
 * @param {string|null} [systemActorId=null] - Optional UUID of a dedicated system profile; NULL records `actor_type='SYSTEM'`.
 * @returns {Promise<{ success: boolean, data?: object, error?: string, code?: string }>}
 */
export async function runExpireStaleHandovers(systemActorId = null) {
  try {
    if (systemActorId !== null && systemActorId !== undefined) {
      const uuidCheck = validateUuid(systemActorId, 'systemActorId')
      if (!uuidCheck.valid) {
        return errorResponse(uuidCheck.error, uuidCheck.error, ERROR_CODES.VALIDATION_ERROR)
      }
    }

    const { data, error } = await supabaseAdmin.rpc('expire_stale_handovers', {
      p_system_actor_id: systemActorId,
    })

    if (error) {
      return errorResponse(error, 'Failed to expire stale handovers.', ERROR_CODES.DATABASE_ERROR)
    }

    const { data: dropoffData, error: dropoffErr } = await supabaseAdmin.rpc(
      'mark_expired_and_send_dropoff_reminders'
    )
    if (dropoffErr && dropoffErr.code !== 'PGRST202' && !/Unknown RPC/i.test(dropoffErr.message || '')) {
      return errorResponse(dropoffErr, 'Failed to process drop-off expirations/reminders.', ERROR_CODES.DATABASE_ERROR)
    }

    return successResponse(
      {
        ...(data || { expired_count: 0, handover_ids: [], claim_ids: [], item_ids: [] }),
        dropoff: dropoffData || { expired_count: 0, reminder_count: 0 },
      },
      'Stale handover and drop-off expiration job completed.'
    )
  } catch (err) {
    return errorResponse(err, 'Unexpected error running expireHandovers job.')
  }
}

// Allow direct CLI execution: `node src/jobs/expireHandovers.js`
const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('expireHandovers.js')

if (isDirectExecution) {
  const actorId = process.env.SYSTEM_ACTOR_USER_ID || null
  runExpireStaleHandovers(actorId)
    .then((result) => {
      if (!result.success) {
        console.error('[expireHandovers] Failed:', result)
        process.exitCode = 1
        return
      }
      console.log('[expireHandovers] Success:', result.data)
    })
    .catch((err) => {
      console.error('[expireHandovers] Unhandled error:', err)
      process.exitCode = 1
    })
}

export default { runExpireStaleHandovers }
