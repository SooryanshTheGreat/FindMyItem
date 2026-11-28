import fs from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

if (
  process.env.DISABLE_DOTENV_LOCAL !== '1' &&
  fs.existsSync('.env.local') &&
  typeof process.loadEnvFile === 'function'
) {
  process.loadEnvFile('.env.local')
}

export default defineConfig({
  // Same JSX transform as the app build, so component tests do not need a
  // global `React` binding (the automatic runtime is used everywhere).
  plugins: [react()],
  test: {
    // Node is the default for the server/service suites; component tests opt
    // into jsdom with a `// @vitest-environment jsdom` docblock.
    environment: 'node',
    // Both contributors' suites: Member 2's co-located src tests and Member 3's
    // tests/ tree. `npm test` narrows this further by excluding e2e/integration.
    include: ['src/**/*.test.{js,jsx}', 'tests/**/*.test.js'],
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
