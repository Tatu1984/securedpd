// Shared helpers for SecuredPD backups (see docs/securedpd/ADMIN_GUIDE.md → Backups and disaster recovery).
import { readFileSync, appendFileSync, existsSync } from 'fs'
import { randomBytes, createCipheriv, createDecipheriv } from 'crypto'
import path from 'path'
import { fileURLToPath } from 'url'
import { createRequire } from 'module'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const require = createRequire(path.join(ROOT, 'package.json'))
export const { Pool } = require('pg')

export const TABLES = ['spd_meta', 'spd_records', 'spd_audit', 'spd_anchors', 'spd_secrets', 'spd_biometrics', 'spd_outbox']
/** Short-lived secrets that are not worth restoring (rate-limit counters, one-time nonces, pending sign-ins). */
export const SKIP_SECRET_KINDS = ['ratelimit', 'nonce', 'login']
const MAGIC = Buffer.from('SPDBAK1\n')

export function envGet(name) {
  if (process.env[name]) return process.env[name]
  const f = path.join(ROOT, '.env')
  if (!existsSync(f)) return ''
  const line = readFileSync(f, 'utf8').split('\n').filter((l) => l.startsWith(name + '=')).pop()
  return line ? line.slice(name.length + 1).trim().replace(/^"|"$/g, '') : ''
}

/** SPD_BACKUP_KEY: 32 bytes, base64. Generated into .env on a development machine when missing. */
export function backupKey({ create = false } = {}) {
  let k = envGet('SPD_BACKUP_KEY')
  if (!k && create) {
    k = randomBytes(32).toString('base64')
    appendFileSync(path.join(ROOT, '.env'), `\nSPD_BACKUP_KEY=${k}\n`)
    console.log('  generated SPD_BACKUP_KEY in .env — store a copy in the key vault: without it backups cannot be read')
  }
  if (!k) throw new Error('SPD_BACKUP_KEY is not set')
  const buf = Buffer.from(k, 'base64')
  if (buf.length !== 32) throw new Error('SPD_BACKUP_KEY must be 32 bytes, base64')
  return buf
}

export function encrypt(plain, key) {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  c.setAAD(MAGIC)
  const body = Buffer.concat([c.update(plain), c.final()])
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), body])
}

export function decrypt(file, key) {
  if (!file.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Not a SecuredPD backup file')
  const iv = file.subarray(MAGIC.length, MAGIC.length + 12)
  const tag = file.subarray(MAGIC.length + 12, MAGIC.length + 28)
  const d = createDecipheriv('aes-256-gcm', key, iv)
  d.setAAD(MAGIC)
  d.setAuthTag(tag)
  return Buffer.concat([d.update(file.subarray(MAGIC.length + 28)), d.final()])
}

export function pool(url) {
  const u = new URL(url)
  const ssl = u.searchParams.get('sslmode') && u.searchParams.get('sslmode') !== 'disable'
  u.searchParams.delete('sslmode'); u.searchParams.delete('channel_binding')
  return new Pool({ connectionString: u.toString(), max: 2, ssl: ssl ? { rejectUnauthorized: true } : undefined })
}
