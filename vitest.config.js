import fs from 'node:fs'
import { defineConfig } from 'vitest/config'

if (
  process.env.DISABLE_DOTENV_LOCAL !== '1' &&
  fs.existsSync('.env.local') &&
  typeof process.loadEnvFile === 'function'
) {
  process.loadEnvFile('.env.local')
}

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    env: {
      HANDOVER_OTP_PEPPER:
        process.env.HANDOVER_OTP_PEPPER ||
        'vitest-default-pepper-at-least-32-chars-long-0001',
      HANDOVER_OTP_TTL_HOURS: process.env.HANDOVER_OTP_TTL_HOURS || '48',
      HANDOVER_OTP_HASH_VERSION: process.env.HANDOVER_OTP_HASH_VERSION || '1',
      ALLOW_MANUAL_APPROVAL_FALLBACK: 'false',
    },
  },
})
