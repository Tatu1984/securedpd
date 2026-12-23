import { Pool, type PoolClient } from 'pg'
import type { AuditRecord, DBState, Persona } from '../data/types'

// Postgres (Neon) persistence for SecuredPD.
// spd_records holds every domain record as JSONB, keyed by (collection, id), with a version for deltas.
// spd_audit is the hash-chained audit trail; a trigger makes it append-only (no UPDATE / DELETE).

declare global {
  // eslint-disable-next-line no-var
  var __spdPool: Pool | undefined
}

export function pool() {
  if (!global.__spdPool) {
    const raw = process.env.DATABASE_URL
    if (!raw) throw new Error('DATABASE_URL is not set')
    const url = new URL(raw)
    const useSsl = url.searchParams.get('sslmode') !== 'disable'
    url.searchParams.delete('channel_binding')
    url.searchParams.delete('sslmode')
    // Verify the server certificate (Neon presents a publicly trusted certificate).
    global.__spdPool = new Pool({ connectionString: url.toString(), max: 5, ssl: useSsl ? { rejectUnauthorized: true } : undefined, keepAlive: true, idleTimeoutMillis: 5 * 60_000 })
  }
  return global.__spdPool
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS spd_records (
  collection text NOT NULL,
  id text NOT NULL,
  ord double precision NOT NULL,
  ver bigint NOT NULL,
  data jsonb NOT NULL,
  PRIMARY KEY (collection, id)
);
CREATE INDEX IF NOT EXISTS spd_records_ver ON spd_records (ver);
CREATE TABLE IF NOT EXISTS spd_audit (
  seq bigint PRIMARY KEY,
  id text UNIQUE NOT NULL,
  at timestamptz NOT NULL,
  actor_id text NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  ip text,
  ver bigint NOT NULL,
  prev_hash text NOT NULL,
  hash text NOT NULL,
  data jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS spd_audit_actor ON spd_audit (actor_id);
CREATE INDEX IF NOT EXISTS spd_audit_entity ON spd_audit (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS spd_audit_ver ON spd_audit (ver);
CREATE TABLE IF NOT EXISTS spd_meta (key text PRIMARY KEY, value jsonb NOT NULL);
-- Deleted records, so other SecuredPD servers on this database can drop them too (catch-up by version).
CREATE TABLE IF NOT EXISTS spd_tombstones (collection text NOT NULL, id text NOT NULL, ver bigint NOT NULL, PRIMARY KEY (collection, id, ver));
CREATE INDEX IF NOT EXISTS spd_tombstones_ver ON spd_tombstones (ver);
CREATE OR REPLACE FUNCTION spd_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'spd_audit is append-only: % is not allowed on audit records', TG_OP;
END $$;
DROP TRIGGER IF EXISTS spd_audit_no_change ON spd_audit;
CREATE TRIGGER spd_audit_no_change BEFORE UPDATE OR DELETE ON spd_audit FOR EACH ROW EXECUTE FUNCTION spd_audit_immutable();
`

/**
 * Applies schema DDL under a database-wide lock: several SecuredPD servers starting at once would otherwise
 * deadlock on CREATE OR REPLACE FUNCTION / DROP TRIGGER. One simple-protocol query, so BEGIN … COMMIT is atomic.
 */
export async function migrate(sql: string) {
  await pool().query(`BEGIN; SELECT pg_advisory_xact_lock(hashtext('securedpd-schema')); ${sql}; COMMIT;`)
}

let schemaReady = false
export async function ensureSchema() {
  if (schemaReady) return
  await migrate(SCHEMA)
  schemaReady = true
}

export const COLLECTIONS = [
  'employees', 'departments', 'devices', 'sessions', 'logins', 'vehicles', 'vehicleSessions', 'parkingAreas', 'zones', 'accessPoints', 'rules', 'schedules', 'holidays', 'accessRequests',
  'cameras', 'clips', 'incidents', 'visitors', 'visits', 'presence', 'emergencies', 'workstations', 'challenges', 'notifications', 'restoreRequests', 'risks', 'ipRules', 'breakGlass', 'reportRuns', 'reportSchedules', 'apiKeys', 'floorPlans',
] as const

export interface Loaded {
  db: DBState
  personas: Persona[]
  version: number
  ord: Map<string, { min: number; ids: Map<string, number> }>
  rowVer: Map<string, number> // `${collection}/${id}` -> ver
  auditVer: Map<number, number> // seq -> ver
}

/** Audit records kept in server memory (and sent to consoles); the full trail is always in spd_audit. */
export const AUDIT_WINDOW = Math.max(200, Number(process.env.SPD_AUDIT_WINDOW ?? 5000) || 5000)

/** Audit records from Postgres: after a sequence number (oldest first) or before one (newest first). */
export async function auditPage(opts: { after?: number; before?: number; limit: number }): Promise<AuditRecord[]> {
  const limit = Math.min(1000, Math.max(1, opts.limit))
  if (opts.before !== undefined) {
    const r = await pool().query(`SELECT data FROM spd_audit WHERE seq < $1 ORDER BY seq DESC LIMIT $2`, [opts.before, limit])
    return r.rows.map((x) => x.data as AuditRecord)
  }
  const r = await pool().query(`SELECT data FROM spd_audit WHERE seq > $1 ORDER BY seq LIMIT $2`, [opts.after ?? 0, limit])
  return r.rows.map((x) => x.data as AuditRecord)
}

/** Walks the whole hash chain in Postgres, in batches. */
export async function verifyArchive(hash: (r: AuditRecord) => string): Promise<{ ok: boolean; checked: number; brokenAtSeq: number | null; lastSeq: number }> {
  let prev = 'GENESIS', after = 0, checked = 0
  for (;;) {
    const batch = await auditPage({ after, limit: 1000 })
    if (!batch.length) return { ok: true, checked, brokenAtSeq: null, lastSeq: after }
    for (const r of batch) {
      if (r.prevHash !== prev || hash(r) !== r.hash) return { ok: false, checked, brokenAtSeq: r.seq, lastSeq: r.seq }
      prev = r.hash; after = r.seq; checked++
    }
  }
}

export async function loadAll(): Promise<Loaded | null> {
  const c = pool()
  const meta = await c.query(`SELECT key, value FROM spd_meta`)
  const m = Object.fromEntries(meta.rows.map((r) => [r.key, r.value]))
  if (m.version === undefined) return null
  const rows = await c.query(`SELECT collection, id, ord, ver, data FROM spd_records ORDER BY collection, ord`)
  // Only the most recent records are held in memory; older ones stay in Postgres (auditPage / verifyArchive).
  const audit = await c.query(`SELECT seq, ver, data FROM (SELECT seq, ver, data FROM spd_audit ORDER BY seq DESC LIMIT $1) w ORDER BY seq`, [AUDIT_WINDOW])
  const db = Object.fromEntries(COLLECTIONS.map((k) => [k, [] as unknown[]])) as unknown as DBState
  const ord: Loaded['ord'] = new Map()
  const rowVer: Loaded['rowVer'] = new Map()
  let settings: DBState['settings'] | null = null
  let personas: Persona[] = []
  for (const r of rows.rows) {
    if (r.collection === '__meta') {
      if (r.id === 'settings') settings = r.data
      if (r.id === 'personas') personas = r.data
    } else {
      ;(db as unknown as Record<string, unknown[]>)[r.collection]?.push(r.data)
      const o = ord.get(r.collection) ?? { min: 0, ids: new Map() }
      o.ids.set(r.id, Number(r.ord))
      o.min = Math.min(o.min, Number(r.ord))
      ord.set(r.collection, o)
    }
    rowVer.set(`${r.collection}/${r.id}`, Number(r.ver))
  }
  db.settings = settings!
  db.audit = audit.rows.map((r) => r.data as AuditRecord)
  db.version = 1
  const auditVer = new Map<number, number>(audit.rows.map((r) => [Number(r.seq), Number(r.ver)]))
  return { db, personas, version: Number(m.version), ord, rowVer, auditVer }
}

async function insertRows(client: PoolClient, rows: { collection: string; id: string; ord: number; data: unknown }[], ver: number) {
  for (let i = 0; i < rows.length; i += 250) {
    const chunk = rows.slice(i, i + 250)
    const vals: unknown[] = []
    const ph = chunk.map((r, k) => { vals.push(r.collection, r.id, r.ord, ver, JSON.stringify(r.data)); const b = k * 5; return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5}::jsonb)` })
    await client.query(`INSERT INTO spd_records (collection, id, ord, ver, data) VALUES ${ph.join(',')} ON CONFLICT (collection, id) DO UPDATE SET ord = EXCLUDED.ord, ver = EXCLUDED.ver, data = EXCLUDED.data`, vals)
  }
}
async function insertAudit(client: PoolClient, audit: AuditRecord[], ver: number) {
  for (let i = 0; i < audit.length; i += 200) {
    const chunk = audit.slice(i, i + 200)
    const vals: unknown[] = []
    const ph = chunk.map((a, k) => { vals.push(a.seq, a.id, a.at, a.actor.id, a.action, a.entity.type, a.entity.id, a.ip, ver, a.prevHash, a.hash, JSON.stringify(a)); const b = k * 12; const p = Array.from({ length: 12 }, (_, j) => `$${b + j + 1}`); p[11] += '::jsonb'; return `(${p.join(',')})` })
    await client.query(`INSERT INTO spd_audit (seq, id, at, actor_id, action, entity_type, entity_id, ip, ver, prev_hash, hash, data) VALUES ${ph.join(',')}`, vals)
  }
}

export async function seedAll(db: DBState, personas: Persona[]) {
  const client = await pool().connect()
  try {
    await client.query('BEGIN')
    await client.query('TRUNCATE spd_records, spd_audit, spd_meta')
    const rows: { collection: string; id: string; ord: number; data: unknown }[] = []
    for (const k of COLLECTIONS) (db[k] as { id: string }[]).forEach((r, i) => rows.push({ collection: k, id: r.id, ord: i, data: r }))
    rows.push({ collection: '__meta', id: 'settings', ord: 0, data: db.settings }, { collection: '__meta', id: 'personas', ord: 1, data: personas })
    await insertRows(client, rows, 1)
    await insertAudit(client, db.audit, 1)
    await client.query(`INSERT INTO spd_meta (key, value) VALUES ('version', '1'::jsonb), ('seededAt', to_jsonb(now()::text))`)
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}

type Row = { collection: string; id: string; ord: number; data: unknown }

/**
 * Writes one state change, only if the database is still at `expectedVer` (optimistic concurrency: several
 * SecuredPD servers may share one database). Returns false when another server wrote first; nothing is written
 * then, and the caller catches up and runs its action again. A successful write notifies the other servers
 * (NOTIFY spd_version) when it commits.
 */
export async function persist(rows: Row[], removed: { collection: string; id: string }[], audit: AuditRecord[], ver: number, expectedVer: number = ver - 1): Promise<boolean> {
  // The usual change (an action touches a few records) is ONE statement: data-modifying CTEs run atomically, so it
  // needs one round trip instead of five. Big changes (bulk imports) take the chunked transaction below.
  if (rows.length <= 250 && audit.length <= 200 && removed.length <= 100) return persistOne(rows, removed, audit, ver, expectedVer)
  const client = await pool().connect()
  try {
    await client.query('BEGIN')
    const cur = await client.query(`SELECT value FROM spd_meta WHERE key = 'version' FOR UPDATE`)
    if (Number(cur.rows[0]?.value) !== expectedVer) { await client.query('ROLLBACK'); return false }
    if (rows.length) await insertRows(client, rows, ver)
    for (const r of removed) {
      await client.query('DELETE FROM spd_records WHERE collection = $1 AND id = $2', [r.collection, r.id])
      await client.query('INSERT INTO spd_tombstones (collection, id, ver) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [r.collection, r.id, ver])
    }
    if (audit.length) await insertAudit(client, audit, ver)
    await client.query(`UPDATE spd_meta SET value = $1::jsonb WHERE key = 'version'`, [JSON.stringify(ver)])
    await client.query(`SELECT pg_notify('spd_version', $1)`, [String(ver)])
    await client.query('COMMIT')
    return true
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}

async function persistOne(rows: Row[], removed: { collection: string; id: string }[], audit: AuditRecord[], ver: number, expectedVer: number): Promise<boolean> {
  const vals: unknown[] = []
  const p = (v: unknown, cast = '') => { vals.push(v); return `$${vals.length}${cast}` }
  // v claims the new version only if the database is still at the expected one. A concurrent writer waits on the
  // row lock, re-checks the condition after the other commits, finds a different version and claims nothing; every
  // other part of the statement writes only when v claimed the version.
  const ctes = [`v AS (UPDATE spd_meta SET value = ${p(JSON.stringify(ver), '::jsonb')} WHERE key = 'version' AND value = ${p(JSON.stringify(expectedVer), '::jsonb')} RETURNING 1)`]
  const go = 'WHERE EXISTS (SELECT 1 FROM v)'
  if (rows.length) {
    const vv = rows.map((r) => `(${p(r.collection)},${p(r.id)},${p(r.ord, '::float8')},${p(ver, '::bigint')},${p(JSON.stringify(r.data), '::jsonb')})`)
    ctes.push(`r AS (INSERT INTO spd_records (collection, id, ord, ver, data) SELECT * FROM (VALUES ${vv.join(',')}) x(collection, id, ord, ver, data) ${go} ON CONFLICT (collection, id) DO UPDATE SET ord = EXCLUDED.ord, ver = EXCLUDED.ver, data = EXCLUDED.data RETURNING 1)`)
  }
  if (removed.length) {
    const vv = removed.map((r) => `(${p(r.collection)},${p(r.id)})`)
    ctes.push(`d AS (DELETE FROM spd_records WHERE (collection, id) IN (VALUES ${vv.join(',')}) AND EXISTS (SELECT 1 FROM v) RETURNING collection, id)`)
    ctes.push(`t AS (INSERT INTO spd_tombstones (collection, id, ver) SELECT x.collection, x.id, ${p(ver, '::bigint')} FROM (VALUES ${vv.join(',')}) x(collection, id) ${go} ON CONFLICT DO NOTHING RETURNING 1)`)
  }
  if (audit.length) {
    const vv = audit.map((a) => `(${p(a.seq, '::bigint')},${p(a.id)},${p(a.at, '::timestamptz')},${p(a.actor.id)},${p(a.action)},${p(a.entity.type)},${p(a.entity.id)},${p(a.ip)},${p(ver, '::bigint')},${p(a.prevHash)},${p(a.hash)},${p(JSON.stringify(a), '::jsonb')})`)
    ctes.push(`a AS (INSERT INTO spd_audit (seq, id, at, actor_id, action, entity_type, entity_id, ip, ver, prev_hash, hash, data) SELECT * FROM (VALUES ${vv.join(',')}) x(seq, id, at, actor_id, action, entity_type, entity_id, ip, ver, prev_hash, hash, data) ${go} RETURNING 1)`)
  }
  const r = await pool().query(`WITH ${ctes.join(', ')} SELECT (SELECT count(*) FROM v)::int AS ok, (SELECT count(*) FROM (SELECT pg_notify('spd_version', ${p(String(ver))}) FROM v) n)::int AS notified`, vals)
  return r.rows[0].ok === 1
}

export interface Changes {
  version: number
  rows: { collection: string; id: string; ord: number; ver: number; data: unknown }[]
  tombstones: { collection: string; id: string; ver: number }[]
  audit: { seq: number; ver: number; data: AuditRecord }[]
}

/** Everything another server wrote after version `since` (and audit records after `afterSeq`). */
export async function loadSince(since: number, afterSeq: number): Promise<Changes> {
  const c = pool()
  const [m, rows, tomb, audit] = await Promise.all([
    c.query(`SELECT value FROM spd_meta WHERE key = 'version'`),
    c.query(`SELECT collection, id, ord, ver, data FROM spd_records WHERE ver > $1 ORDER BY ver`, [since]),
    c.query(`SELECT collection, id, ver FROM spd_tombstones WHERE ver > $1 ORDER BY ver`, [since]),
    c.query(`SELECT seq, ver, data FROM spd_audit WHERE seq > $1 ORDER BY seq LIMIT 5000`, [afterSeq]),
  ])
  return {
    version: Number(m.rows[0]?.value ?? since),
    rows: rows.rows.map((r) => ({ collection: r.collection, id: r.id, ord: Number(r.ord), ver: Number(r.ver), data: r.data })),
    tombstones: tomb.rows.map((r) => ({ collection: r.collection, id: r.id, ver: Number(r.ver) })),
    audit: audit.rows.map((r) => ({ seq: Number(r.seq), ver: Number(r.ver), data: r.data as AuditRecord })),
  }
}

/** The database's current state version (cheap; used when change notifications are unavailable). */
export async function dbVersion(): Promise<number> {
  const r = await pool().query(`SELECT value FROM spd_meta WHERE key = 'version'`)
  return Number(r.rows[0]?.value ?? 0)
}

/** A direct (unpooled) connection string for LISTEN and the scheduler lock: poolers in transaction mode drop
 *  both. SPD_LISTEN_URL overrides; for Neon the "-pooler" host is swapped for the direct one. */
export function directUrl(): string {
  if (process.env.SPD_LISTEN_URL) return process.env.SPD_LISTEN_URL
  const u = new URL(process.env.DATABASE_URL ?? '')
  u.hostname = u.hostname.replace('-pooler.', '.')
  return u.toString()
}

/** Demonstrates the append-only guarantee: tries to edit an audit row directly in the database. */
export async function attemptAuditTamper(): Promise<{ blocked: boolean; message: string; seq: number }> {
  const c = pool()
  const r = await c.query('SELECT max(seq) AS m FROM spd_audit')
  const seq = Math.max(1, Math.floor(Number(r.rows[0].m) / 2))
  try {
    await c.query(`UPDATE spd_audit SET data = jsonb_set(data, '{reason}', '"edited directly in the database"') WHERE seq = $1`, [seq])
    return { blocked: false, message: 'The update went through — the trigger is missing!', seq }
  } catch (e) {
    return { blocked: true, message: (e as Error).message, seq }
  }
}
