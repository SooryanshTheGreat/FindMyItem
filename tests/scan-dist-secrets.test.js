import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const tempDirs = []

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'findmyitem-scan-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('dist secret scanner (positive & negative controls)', () => {
  it('fails when a fake SUPABASE_SERVICE_ROLE_KEY value is planted in a dist-like folder', () => {
    const tempDist = makeTempDir()
    const assetsDir = path.join(tempDist, 'assets')
    fs.mkdirSync(assetsDir, { recursive: true })

    const plantedKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.fake_planted_service_role_secret_987654'
    fs.writeFileSync(
      path.join(assetsDir, 'bundle.js'),
      `console.log("${plantedKey}");`,
      'utf8'
    )

    let failed = false
    let stderr = ''
    try {
      execFileSync(
        process.execPath,
        [path.resolve(process.cwd(), 'scripts/scan-dist-secrets.mjs'), '--dir', tempDist],
        {
          env: {
            ...process.env,
            SUPABASE_SERVICE_ROLE_KEY: plantedKey,
          },
          stdio: 'pipe',
        }
      )
    } catch (err) {
      failed = true
      stderr = err.stderr?.toString('utf8') || ''
    }

    expect(failed).toBe(true)
    expect(stderr).toContain('Live secret value for SUPABASE_SERVICE_ROLE_KEY found in bundle')
  })

  it('fails when the literal string "SERVICE_ROLE" appears in a dist-like folder', () => {
    const tempDist = makeTempDir()
    fs.writeFileSync(
      path.join(tempDist, 'index.js'),
      'const leaked = "VITE_SUPABASE_SERVICE_ROLE";',
      'utf8'
    )

    let failed = false
    let stderr = ''
    try {
      execFileSync(
        process.execPath,
        [path.resolve(process.cwd(), 'scripts/scan-dist-secrets.mjs'), '--dir', tempDist],
        { stdio: 'pipe' }
      )
    } catch (err) {
      failed = true
      stderr = err.stderr?.toString('utf8') || ''
    }

    expect(failed).toBe(true)
    expect(stderr).toContain('Forbidden literal "SERVICE_ROLE" found in bundle')
  })
})
