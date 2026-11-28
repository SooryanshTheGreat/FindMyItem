// Inspect pgsql-parser's result shape and verify parse success properly.
import { parse } from 'pgsql-parser'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const files = [
  path.resolve('supabase/schema.sql'),
  path.resolve('supabase/seed.sql'),
]

for (const file of files) {
  const sql = readFileSync(file, 'utf8')
  try {
    const out = parse(sql)
    const kind = out === null ? 'null' : Array.isArray(out) ? `array(${out.length})` : typeof out
    let count = 'n/a'
    if (out && Array.isArray(out)) count = out.length
    else if (out && Array.isArray(out.statements)) count = out.statements.length
    console.log(`OK   ${path.basename(file)}: result=${kind}, statements=${count}`)
  } catch (err) {
    console.log(`FAIL ${path.basename(file)}: ${err.message}`)
    process.exitCode = 1
  }
}
