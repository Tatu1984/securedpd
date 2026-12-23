#!/usr/bin/env node
// Restores a SecuredPD backup into an EMPTY database.
//
//   node scripts/backup/restore.mjs <file.spdbak> --target <postgres url> [--force]
//
// Creates the tables (indexes and the append-only triggers are added by SecuredPD when it starts), checks the
// file's SHA-256 against its manifest when present, and refuses a database that already holds SecuredPD data
// unless --force (which still never deletes anything: it only adds rows that are missing).
import { readFileSync, existsSync } from 'fs'
import { gunzipSync } from 'zlib'
import { createHash } from 'crypto'
import { backupKey, decrypt, pool } from './common.mjs'

const args = process.argv.slice(2)
const fileArg = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--target')
const target = args.includes('--target') ? args[args.indexOf('--target') + 1] : ''
if (!fileArg || !target) { console.error('usage: restore.mjs <file.spdbak> --target <postgres url> [--force]'); process.exit(1) }
const started = Date.now()
const raw = readFileSync(fileArg)
const mf = fileArg.replace(/\.spdbak$/, '.json')
if (existsSync(mf)) {
  const m = JSON.parse(readFileSync(mf, 'utf8'))
  if (createHash('sha256').update(raw).digest('hex') !== m.sha256) { console.error('The backup file does not match its manifest (SHA-256)'); process.exit(2) }
}
const dump = JSON.parse(gunzipSync(decrypt(raw, backupKey())).toString('utf8'))
if (dump.format !== 'securedpd-backup/1') { console.error('Unknown backup format ' + dump.format); process.exit(2) }

const db = pool(target)
const client = await db.connect()
const counts = {}
try {
  if (!args.includes('--force')) {
    const has = (await client.query(`SELECT to_regclass('public.spd_meta') AS r`)).rows[0].r && (await client.query('SELECT count(*)::int AS n FROM spd_meta')).rows[0].n > 0
    if (has) { console.error('The target already holds SecuredPD data. Restore into an empty database (or pass --force to add only missing rows).'); process.exit(3) }
  }
  await client.query('BEGIN')
  for (const [t, v] of Object.entries(dump.tables)) {
    const ident = (s) => '"' + s.replace(/"/g, '""') + '"'
    const colDefs = v.columns.map((c) => `${ident(c.name)} ${c.type === 'USER-DEFINED' ? 'text' : c.type}${c.notnull ? ' NOT NULL' : ''}${c.def && !/nextval/.test(c.def) ? ` DEFAULT ${c.def}` : ''}`)
    if (v.primaryKey.length) colDefs.push(`PRIMARY KEY (${v.primaryKey.map(ident).join(', ')})`)
    await client.query(`CREATE TABLE IF NOT EXISTS ${t} (${colDefs.join(', ')})`)
    const cast = v.columns.map((c) => (c.type === 'jsonb' ? '::jsonb' : c.type === 'bytea' ? '::bytea' : ''))
    let n = 0
    for (let i = 0; i < v.rows.length; i += 200) {
      const chunk = v.rows.slice(i, i + 200)
      const vals = []
      const ph = chunk.map((row) => '(' + row.map((x, j) => {
        vals.push(x === null ? null : x && typeof x === 'object' && '$b64' in x ? Buffer.from(x.$b64, 'base64') : v.columns[j].type === 'jsonb' ? JSON.stringify(x) : x)
        return `$${vals.length}${cast[j]}`
      }).join(',') + ')')
      const r = await client.query(`INSERT INTO ${t} (${v.columns.map((c) => ident(c.name)).join(', ')}) VALUES ${ph.join(',')} ON CONFLICT DO NOTHING`, vals)
      n += r.rowCount
    }
    counts[t] = n
  }
  await client.query('COMMIT')
} catch (e) {
  await client.query('ROLLBACK').catch(() => {})
  throw e
} finally {
  client.release()
  await db.end()
}
console.log(JSON.stringify({ restored: counts, backupCreatedAt: dump.createdAt, seconds: (Date.now() - started) / 1000 }))
