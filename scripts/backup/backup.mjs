#!/usr/bin/env node
// Encrypted logical backup of a SecuredPD database: every spd_* table in ONE consistent snapshot
// (REPEATABLE READ), gzip, AES-256-GCM with SPD_BACKUP_KEY. Works with any Postgres version.
//
//   node scripts/backup/backup.mjs [--out backups/]          (DATABASE_URL from the environment or .env)
//
// Writes securedpd-<UTC time>.spdbak and a .json manifest (row counts, audit head, SHA-256 of the file).
// Keys are NOT in the backup: SPD_BIOMETRIC_KEY, SPD_AUDIT_SIGNING_KEY and SPD_BACKUP_KEY live in the key vault.
import { mkdirSync, writeFileSync } from 'fs'
import { gzipSync } from 'zlib'
import { createHash } from 'crypto'
import path from 'path'
import { ROOT, TABLES, SKIP_SECRET_KINDS, envGet, backupKey, encrypt, pool } from './common.mjs'

const outDir = path.resolve(process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : path.join(ROOT, 'backups'))
const url = envGet('DATABASE_URL')
if (!url) { console.error('DATABASE_URL is not set'); process.exit(1) }
const key = backupKey({ create: process.env.NODE_ENV !== 'production' })
const started = Date.now()
const db = pool(url)
const client = await db.connect()
const dump = { format: 'securedpd-backup/1', createdAt: new Date().toISOString(), source: new URL(url).hostname, tables: {} }
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  for (const t of TABLES) {
    const exists = (await client.query('SELECT to_regclass($1) AS r', [`public.${t}`])).rows[0].r
    if (!exists) continue
    const cols = (await client.query(`SELECT column_name AS name, data_type AS type, is_nullable = 'NO' AS notnull, column_default AS def
      FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`, [t])).rows
    const pk = (await client.query(`SELECT a.attname AS name FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
      WHERE i.indrelid = $1::regclass AND i.indisprimary ORDER BY array_position(i.indkey, a.attnum)`, [t])).rows.map((r) => r.name)
    const where = t === 'spd_secrets' ? `WHERE kind <> ALL($1)` : ''
    const res = await client.query({ text: `SELECT * FROM ${t} ${where}${pk.length ? ` ORDER BY ${pk.join(', ')}` : ''}`, values: where ? [SKIP_SECRET_KINDS] : [] })
    const rows = res.rows.map((r) => cols.map((c) => {
      const v = r[c.name]
      if (v === null || v === undefined) return null
      if (c.type === 'bytea') return { $b64: Buffer.from(v).toString('base64') }
      if (v instanceof Date) return v.toISOString()
      return v
    }))
    dump.tables[t] = { columns: cols, primaryKey: pk, rows }
  }
  await client.query('COMMIT')
} finally {
  client.release()
  await db.end()
}
const audit = dump.tables.spd_audit?.rows ?? []
const hashIdx = dump.tables.spd_audit?.columns.findIndex((c) => c.name === 'hash')
const file = encrypt(gzipSync(Buffer.from(JSON.stringify(dump))), key)
mkdirSync(outDir, { recursive: true })
const name = `securedpd-${dump.createdAt.replace(/[:.]/g, '-')}`
writeFileSync(path.join(outDir, name + '.spdbak'), file, { mode: 0o600 })
const manifest = {
  file: name + '.spdbak', createdAt: dump.createdAt, source: dump.source, bytes: file.length,
  sha256: createHash('sha256').update(file).digest('hex'),
  counts: Object.fromEntries(Object.entries(dump.tables).map(([t, v]) => [t, v.rows.length])),
  auditHead: audit.length ? { seq: Number(audit[audit.length - 1][0]), hash: audit[audit.length - 1][hashIdx] } : null,
  seconds: (Date.now() - started) / 1000,
}
writeFileSync(path.join(outDir, name + '.json'), JSON.stringify(manifest, null, 2))
console.log(JSON.stringify(manifest))
