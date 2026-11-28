import Redis from 'ioredis'

let redisClient = null
let warnedUnconfigured = false

/**
 * Returns a shared `ioredis` client configured from `REDIS_URL` or `REDIS_HOST`/`REDIS_PORT`.
 * Uses short `connectTimeout` / `commandTimeout`, `maxRetriesPerRequest: 1`, and
 * `enableOfflineQueue: false` so fail-open adds minimal latency when Redis is down.
 * Returns `null` when Redis is not configured.
 *
 * @returns {import('ioredis').default|null}
 */
export function getRedisClient() {
  if (redisClient) return redisClient

  const redisUrl = process.env.REDIS_URL
  const redisHost = process.env.REDIS_HOST

  if (!redisUrl && !redisHost) {
    if (!warnedUnconfigured) {
      console.warn('[Redis] REDIS_URL/REDIS_HOST not configured; rate limiting will fail open.')
      warnedUnconfigured = true
    }
    return null
  }

  const options = {
    connectTimeout: Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 500,
    commandTimeout: Number(process.env.REDIS_COMMAND_TIMEOUT_MS) || 500,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    lazyConnect: true,
    retryStrategy: (times) => (times > 1 ? null : 100),
  }

  redisClient = redisUrl
    ? new Redis(redisUrl, options)
    : new Redis({
        host: redisHost,
        port: Number(process.env.REDIS_PORT) || 6379,
        password: process.env.REDIS_PASSWORD || undefined,
        ...options,
      })

  redisClient.on('error', (err) => {
    console.warn('[Redis] Connection error (failing open):', err?.message || err)
  })

  return redisClient
}

/**
 * Closes the shared Redis connection and resets cached state (for shutdown/tests).
 * @returns {Promise<void>}
 */
export async function closeRedisClient() {
  warnedUnconfigured = false
  if (redisClient) {
    try {
      await redisClient.quit()
    } catch {
      redisClient.disconnect()
    } finally {
      redisClient = null
    }
  }
}

export default { getRedisClient, closeRedisClient }
