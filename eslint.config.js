import js from '@eslint/js'
import globals from 'globals'

/**
 * Single ESLint configuration for the whole repository.
 *
 * This used to contain a non-strict default that switched off `no-undef` and
 * `no-unused-vars` for src/components, src/contexts and src/utils to keep the
 * merged tree green. Those errors are fixed now, so the suppression is gone
 * and `npm run lint` / `npm run lint:strict` enforce the same rules.
 */
const config = [
  {
    ignores: ['dist/**', 'node_modules/**', 'supabase/**', 'scratch/**', 'coverage/**'],
  },
  js.configs.recommended,
  {
    files: ['src/**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  // Block ALL client-facing React code from importing server-only supabaseAdmin
  // or Member 3's server-side services.
  {
    files: [
      'src/App.jsx',
      'src/main.jsx',
      'src/components/**/*.{js,jsx}',
      'src/contexts/**/*.{js,jsx}',
      'src/hooks/**/*.{js,jsx}',
      'src/pages/**/*.{js,jsx}',
      'src/lib/supabase.js',
      'src/services/itemService.js',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/supabaseAdmin*',
                '**/redis*',
                '**/rateLimiter*',
                '**/claimService*',
                '**/handoverService*',
                '**/inventoryService*',
                '**/auditService*',
                '**/serviceUtils*',
                '**/jobs/**',
              ],
              message:
                'Server-only modules (supabaseAdmin, Redis, Member 3 services) cannot be imported into client-facing code.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['server/**/*.js', 'tests/**/*.js', 'scripts/**/*.mjs', '*.config.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
]

export default config
