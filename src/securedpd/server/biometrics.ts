import { createCipheriv, createDecipheriv, randomBytes } from 'crypto'
import { pool, ensureSchema } from './db'
import type { Occupant } from '../data/types'

// Face templates and review crops. Encrypted with AES-256-GCM (SPD_BIOMETRIC_KEY) in a server-only table:
// never in the shared state, browser payloads, the audit trail or logs. Matching happens only here.

export class BiometricError extends Error {
  kind = 'validation' as const
}

function key(): Buffer {
  const raw = process.env.SPD_BIOMETRIC_KEY ?? ''
  const k = Buffer.from(raw, 'base64')
  if (k.length !== 32) throw new BiometricError('Biometrics are not configured on this server (SPD_BIOMETRIC_KEY must be 32 bytes, base64)')
  return k
}

/** iv (12) | tag (16) | ciphertext */
export function seal(plain: Buffer): Buffer {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key(), iv)
  const body = Buffer.concat([c.update(plain), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body])
}
export function open(sealed: Buffer): Buffer {
  const d = createDecipheriv('aes-256-gcm', key(), sealed.subarray(0, 12))
  d.setAuthTag(sealed.subarray(12, 28))
  return Buffer.concat([d.update(sealed.subarray(28)), d.final()])
}

/** SFace cosine similarity → confidence: ≤0.20 → 0, 0.363 (SFace's threshold) → 0.80, ≥0.60 → 1, linear between. */
export function matchConfidence(cosine: number): number {
  if (!(cosine > 0.2)) return 0
  if (cosine >= 0.6) return 1
  if (cosine <= 0.363) return ((cosine - 0.2) / (0.363 - 0.2)) * 0.8
  return 0.8 + ((cosine - 0.363) / (0.6 - 0.363)) * 0.2
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

export interface Template { employeeId: string; embedding: number[] }

/** The best score per person, highest first. */
export function bestMatches(probe: number[], templates: Template[]): { employeeId: string; confidence: number; cosine: number }[] {
  const best = new Map<string, number>()
  for (const t of templates) {
    const c = cosine(probe, t.embedding)
    if (c > (best.get(t.employeeId) ?? -1)) best.set(t.employeeId, c)
  }
  return [...best.entries()].map(([employeeId, c]) => ({ employeeId, cosine: c, confidence: matchConfidence(c) })).sort((x, y) => y.cosine - x.cosine)
}

export function validEmbedding(e: unknown): e is number[] {
  return Array.isArray(e) && e.length === 128 && e.every((v) => typeof v === 'number' && Number.isFinite(v))
}

// ---------- storage ----------
let ready = false
async function ensure() {
  if (ready) return
  await ensureSchema()
  await pool().query(`CREATE TABLE IF NOT EXISTS spd_biometrics (
    id text PRIMARY KEY, employee_id text, kind text NOT NULL, data bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`)
  await pool().query(`CREATE INDEX IF NOT EXISTS spd_biometrics_kind ON spd_biometrics (kind, employee_id)`)
  ready = true
}

const toBuf = (e: number[]) => Buffer.from(new Float32Array(e).buffer)
const fromBuf = (b: Buffer) => Array.from(new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)))

let cache: Template[] | null = null // decrypted templates, in this process's memory only

/** Replaces a person's templates. */
export async function saveTemplates(employeeId: string, embeddings: number[][]) {
  await ensure()
  const c = await pool().connect()
  try {
    await c.query('BEGIN')
    await c.query(`DELETE FROM spd_biometrics WHERE kind = 'template' AND employee_id = $1`, [employeeId])
    for (const [i, e] of embeddings.entries()) await c.query(`INSERT INTO spd_biometrics (id, employee_id, kind, data) VALUES ($1, $2, 'template', $3)`, [`tpl-${employeeId}-${i}-${randomBytes(4).toString('hex')}`, employeeId, seal(toBuf(e))])
    await c.query('COMMIT')
  } catch (err) {
    await c.query('ROLLBACK')
    throw err
  } finally {
    c.release()
  }
  cache = null
}

export async function deleteTemplates(employeeId: string) {
  await ensure()
  await pool().query(`DELETE FROM spd_biometrics WHERE kind = 'template' AND employee_id = $1`, [employeeId])
  cache = null
}

/** Housekeeping: removes a person's templates unless they were just written (enrolment saves them a moment
 * before the employee record says "enrolled"). */
export async function deleteStaleTemplates(employeeId: string) {
  await ensure()
  const r = await pool().query(`DELETE FROM spd_biometrics WHERE kind = 'template' AND employee_id = $1 AND created_at < now() - interval '2 minutes'`, [employeeId])
  if (r.rowCount) cache = null
}

export async function allTemplates(): Promise<Template[]> {
  if (cache) return cache
  await ensure()
  const r = await pool().query(`SELECT employee_id, data FROM spd_biometrics WHERE kind = 'template'`)
  cache = r.rows.map((x) => ({ employeeId: x.employee_id, embedding: fromBuf(open(x.data)) }))
  return cache
}

export async function templateCount(employeeId: string) {
  return (await allTemplates()).filter((t) => t.employeeId === employeeId).length
}

/** A face crop kept for an officer's review (JPEG). */
export async function saveCapture(id: string, jpeg: Buffer, employeeId: string | null = null) {
  await ensure()
  await pool().query(`INSERT INTO spd_biometrics (id, employee_id, kind, data) VALUES ($1, $2, 'capture', $3) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`, [id, employeeId, seal(jpeg)])
}
export async function getCapture(id: string): Promise<Buffer | null> {
  await ensure()
  const r = await pool().query(`SELECT data FROM spd_biometrics WHERE kind = 'capture' AND id = $1`, [id])
  return r.rows[0] ? open(r.rows[0].data) : null
}
export async function deleteCaptures(ids: string[]) {
  if (!ids.length) return
  await ensure()
  await pool().query(`DELETE FROM spd_biometrics WHERE kind = 'capture' AND id = ANY($1)`, [ids])
}
export async function purgeCaptures(olderThanDays: number) {
  await ensure()
  const r = await pool().query(`DELETE FROM spd_biometrics WHERE kind = 'capture' AND created_at < now() - make_interval(days => $1)`, [olderThanDays])
  return r.rowCount ?? 0
}

/**
 * How one face at the gate counts: verified only if it matches above the threshold AND passes quality and
 * liveness; a match that fails either is low confidence (the note says why); a resemblance is a weak match;
 * otherwise unknown. The gate decision sends anything but "verified" to manual review.
 */
export function classifyFace(seat: Occupant['seat'], quality: number, liveness: number, top: { employeeId: string; confidence: number } | undefined, t: { faceMatch: number; quality: number; liveness: number }): Occupant {
  const conf = top?.confidence ?? 0
  const live = liveness >= t.liveness
  const base = { seat, visitId: null, confidence: conf, quality }
  if (top && conf >= t.faceMatch) {
    if (!live) return { ...base, personId: top.employeeId, status: 'low_confidence', note: `Liveness failed (${Math.round(liveness * 100)}%): possible photo or screen` }
    if (quality < t.quality) return { ...base, personId: top.employeeId, status: 'low_confidence', note: 'Partial or poorly lit face' }
    return { ...base, personId: top.employeeId, status: 'verified' }
  }
  if (top && conf >= 0.5) return { ...base, personId: top.employeeId, status: 'low_confidence', note: `Weak match${live ? '' : ' · liveness failed'}` }
  return { ...base, personId: null, status: 'unknown', ...(live ? {} : { note: 'Liveness failed: possible photo or screen' }) }
}
