import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import { pool, ensureSchema, migrate } from './db'

// Server-only secrets: binding-code hashes, device public keys, pending sign-in requests, API-key hashes.
// These never enter the application state that is sent to browsers.

const SCHEMA = `
CREATE TABLE IF NOT EXISTS spd_secrets (
  kind text NOT NULL,
  id text NOT NULL,
  data jsonb NOT NULL,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, id)
);
CREATE INDEX IF NOT EXISTS spd_secrets_exp ON spd_secrets (expires_at);
`
let ready = false
async function ensure() {
  if (ready) return
  await ensureSchema()
  await migrate(SCHEMA)
  ready = true
}

export type SecretKind = 'bind' | 'devkey' | 'nonce' | 'login' | 'apikey' | 'ratelimit' | 'facecap' | 'doorsign' | 'doorevent'

export async function putSecret<T>(kind: SecretKind, id: string, data: T, ttlSeconds?: number) {
  await ensure()
  await pool().query(
    `INSERT INTO spd_secrets (kind, id, data, expires_at) VALUES ($1, $2, $3::jsonb, $4)
     ON CONFLICT (kind, id) DO UPDATE SET data = EXCLUDED.data, expires_at = EXCLUDED.expires_at`,
    [kind, id, JSON.stringify(data), ttlSeconds ? new Date(Date.now() + ttlSeconds * 1000) : null],
  )
}

/** Claims (kind, id) once: true for the first caller only, even with several servers racing. */
export async function claimSecret<T>(kind: SecretKind, id: string, data: T, ttlSeconds?: number): Promise<boolean> {
  await ensure()
  const r = await pool().query(
    `INSERT INTO spd_secrets (kind, id, data, expires_at) VALUES ($1, $2, $3::jsonb, $4) ON CONFLICT (kind, id) DO NOTHING RETURNING 1`,
    [kind, id, JSON.stringify(data), ttlSeconds ? new Date(Date.now() + ttlSeconds * 1000) : null],
  )
  return (r.rowCount ?? 0) > 0
}

export async function getSecret<T>(kind: SecretKind, id: string): Promise<T | null> {
  await ensure()
  const r = await pool().query(`SELECT data FROM spd_secrets WHERE kind = $1 AND id = $2 AND (expires_at IS NULL OR expires_at > now())`, [kind, id])
  return r.rows[0]?.data ?? null
}

export async function listSecrets<T>(kind: SecretKind, where: Record<string, string>): Promise<{ id: string; data: T }[]> {
  await ensure()
  const keys = Object.keys(where)
  const cond = keys.map((k, i) => `data->>'${k.replace(/[^a-zA-Z0-9_]/g, '')}' = $${i + 2}`).join(' AND ')
  const r = await pool().query(`SELECT id, data FROM spd_secrets WHERE kind = $1 AND (expires_at IS NULL OR expires_at > now())${cond ? ` AND ${cond}` : ''} ORDER BY created_at DESC`, [kind, ...keys.map((k) => where[k])])
  return r.rows.map((x) => ({ id: x.id, data: x.data }))
}

/** Deletes and returns a secret in one step, so it can be used only once. */
export async function takeSecret<T>(kind: SecretKind, id: string): Promise<T | null> {
  await ensure()
  const r = await pool().query(`DELETE FROM spd_secrets WHERE kind = $1 AND id = $2 RETURNING data, expires_at`, [kind, id])
  const row = r.rows[0]
  if (!row) return null
  if (row.expires_at && new Date(row.expires_at) <= new Date()) return null
  return row.data
}

export async function deleteSecret(kind: SecretKind, id: string) {
  await ensure()
  await pool().query(`DELETE FROM spd_secrets WHERE kind = $1 AND id = $2`, [kind, id])
}

export async function purgeExpiredSecrets() {
  await ensure()
  const r = await pool().query(`DELETE FROM spd_secrets WHERE expires_at IS NOT NULL AND expires_at < now() - interval '1 hour'`)
  return r.rowCount ?? 0
}

/**
 * Fixed-window counter. Returns false once `limit` hits within `windowSeconds`.
 * Stored in Postgres so limits survive restarts and hold across server processes.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  await ensure()
  const r = await pool().query(
    `INSERT INTO spd_secrets (kind, id, data, expires_at) VALUES ('ratelimit', $1, '{"n":1}'::jsonb, now() + make_interval(secs => $2))
     ON CONFLICT (kind, id) DO UPDATE SET
       data = CASE WHEN spd_secrets.expires_at < now() THEN '{"n":1}'::jsonb ELSE jsonb_build_object('n', (spd_secrets.data->>'n')::int + 1) END,
       expires_at = CASE WHEN spd_secrets.expires_at < now() THEN now() + make_interval(secs => $2) ELSE spd_secrets.expires_at END
     RETURNING (data->>'n')::int AS n`,
    [key, windowSeconds],
  )
  return Number(r.rows[0].n) <= limit
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
export const randomToken = (bytes = 24) => randomBytes(bytes).toString('base64url')
export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}
