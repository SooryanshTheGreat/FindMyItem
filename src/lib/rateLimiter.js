import { getRedisClient } from './redis.js'

/**
 * Lua script for atomic fixed-window counter increment + expiry.
 * Returns [currentCount, ttlSeconds].
 */
const ATOMIC_INCR_EXPIRE_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
local ttl = redis.call('TTL', KEYS[1])
return { current, ttl }
`

function readPositiveIntEnv(name, fallback) {
  const parsed = parseInt(process.env[name] ?? '', 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

/**
 * Resolves configurable rate-limit thresholds from environment variables.
 */
export function getRateLimitConfig() {
  return {
    claimPerUserMax: readPositiveIntEnv('RATE_LIMIT_CLAIM_USER_MAX', 5),
    claimPerUserWindowSec: readPositiveIntEnv('RATE_LIMIT_CLAIM_USER_WINDOW_SEC', 3600),
    claimPerItemMax: readPositiveIntEnv('RATE_LIMIT_CLAIM_ITEM_MAX', 10),
    claimPerItemWindowSec: readPositiveIntEnv('RATE_LIMIT_CLAIM_ITEM_WINDOW_SEC', 3600),
    otpPerCustodianClaimMax: readPositiveIntEnv('RATE_LIMIT_OTP_CUSTODIAN_CLAIM_MAX', 5),
    otpPerCustodianClaimWindowSec: readPositiveIntEnv('RATE_LIMIT_OTP_CUSTODIAN_CLAIM_WINDOW_SEC', 900),
    otpPerIpMax: readPositiveIntEnv('RATE_LIMIT_OTP_IP_MAX', 15),
    otpPerIpWindowSec: readPositiveIntEnv('RATE_LIMIT_OTP_IP_WINDOW_SEC', 900),
  }
}

/**
 * Evaluates a single rate-limit bucket in Redis.
 * Fails open with a warning log if Redis is unavailable or errors out.
 *
 * @param {object} params
 * @param {string} params.key - Redis key identifying the rate-limit bucket.
 * @param {number} params.max - Maximum allowed requests within `windowSec`.
 * @param {number} params.windowSec - Window duration in seconds.
 * @returns {Promise<{ allowed: boolean, remaining: number, retryAfterSec: number, bypassed?: boolean }>}
 */
export async function checkRateLimit({ key, max, windowSec }) {
  const client = getRedisClient()
  if (!client) {
    return { allowed: true, remaining: max, retryAfterSec: 0, bypassed: true }
  }

  try {
    if (client.status === 'wait') {
      await client.connect()
    }

    const result = await client.eval(ATOMIC_INCR_EXPIRE_LUA, 1, key, String(windowSec))
    const current = Number(result?.[0] ?? 0)
    const ttl = Math.max(Number(result?.[1] ?? windowSec), 0)

    if (current > max) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: ttl || windowSec,
      }
    }

    return {
      allowed: true,
      remaining: Math.max(max - current, 0),
      retryAfterSec: ttl,
    }
  } catch (err) {
    console.warn(`[RateLimiter] Redis unavailable for key "${key}"; failing open:`, err?.message || err)
    return { allowed: true, remaining: max, retryAfterSec: 0, bypassed: true }
  }
}

/**
 * Enforces per-user and per-item submission rate limits for `submitClaim`.
 *
 * @param {string} claimantId
 * @param {string} itemId
 * @returns {Promise<{ allowed: boolean, reason?: string, retryAfterSec?: number }>}
 */
export async function enforceClaimRateLimit(claimantId, itemId) {
  const cfg = getRateLimitConfig()

  const userCheck = await checkRateLimit({
    key: `rl:claim:user:${claimantId}`,
    max: cfg.claimPerUserMax,
    windowSec: cfg.claimPerUserWindowSec,
  })
  if (!userCheck.allowed) {
    return {
      allowed: false,
      reason: `Too many claim submissions. Please try again in ${userCheck.retryAfterSec}s.`,
      retryAfterSec: userCheck.retryAfterSec,
    }
  }

  const itemCheck = await checkRateLimit({
    key: `rl:claim:item:${itemId}`,
    max: cfg.claimPerItemMax,
    windowSec: cfg.claimPerItemWindowSec,
  })
  if (!itemCheck.allowed) {
    return {
      allowed: false,
      reason: `This item has reached the temporary claim submission rate limit. Try again in ${itemCheck.retryAfterSec}s.`,
      retryAfterSec: itemCheck.retryAfterSec,
    }
  }

  return { allowed: true }
}

/**
 * Enforces per-(custodian+claim) and optional per-IP rate limits for OTP verification.
 * DB lockout remains the source of truth; Redis acts as an early throttle.
 *
 * @param {string} custodianId
 * @param {string} claimId
 * @param {string|null} [ipAddress=null]
 * @returns {Promise<{ allowed: boolean, reason?: string, retryAfterSec?: number }>}
 */
export async function enforceOtpVerifyRateLimit(custodianId, claimId, ipAddress = null) {
  const cfg = getRateLimitConfig()

  const custodianClaimCheck = await checkRateLimit({
    key: `rl:otp:custodian_claim:${custodianId}:${claimId}`,
    max: cfg.otpPerCustodianClaimMax,
    windowSec: cfg.otpPerCustodianClaimWindowSec,
  })
  if (!custodianClaimCheck.allowed) {
    return {
      allowed: false,
      reason: `Too many OTP verification attempts for this claim. Try again in ${custodianClaimCheck.retryAfterSec}s.`,
      retryAfterSec: custodianClaimCheck.retryAfterSec,
    }
  }

  if (ipAddress && String(ipAddress).trim()) {
    const cleanIp = String(ipAddress).trim()
    const ipCheck = await checkRateLimit({
      key: `rl:otp:ip:${cleanIp}`,
      max: cfg.otpPerIpMax,
      windowSec: cfg.otpPerIpWindowSec,
    })
    if (!ipCheck.allowed) {
      return {
        allowed: false,
        reason: `Too many OTP verification requests from this IP. Try again in ${ipCheck.retryAfterSec}s.`,
        retryAfterSec: ipCheck.retryAfterSec,
      }
    }
  }

  return { allowed: true }
}

export default {
  getRateLimitConfig,
  checkRateLimit,
  enforceClaimRateLimit,
  enforceOtpVerifyRateLimit,
}
