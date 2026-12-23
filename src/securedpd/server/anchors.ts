// Signed audit anchors (AUD-009, Phase 6).
//
// The audit chain proves that records were not edited in place, but anyone with write access to the database
// could recompute a whole new chain. Anchors close that gap: every few minutes the server signs the chain head
// (seq + hash) with an ECDSA P-256 key that is NOT stored in the database (SPD_AUDIT_SIGNING_KEY, in production
// a Key Vault / HSM key). Verification checks every anchor's signature and that the record at that seq still has
// the anchored hash, so a rewritten chain no longer matches the signed anchors.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'crypto'
import { promises as fs } from 'fs'
import path from 'path'
import { pool, migrate } from './db'

declare global {
  var __spdAnchorKey: { priv: KeyObject; pub: KeyObject; keyId: string } | undefined
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS spd_anchors (
  seq bigint PRIMARY KEY,
  hash text NOT NULL,
  at timestamptz NOT NULL,
  key_id text NOT NULL,
  signature text NOT NULL
);
CREATE OR REPLACE FUNCTION spd_anchor_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'spd_anchors is append-only: % is not allowed', TG_OP;
END $$;
DROP TRIGGER IF EXISTS spd_anchor_no_change ON spd_anchors;
CREATE TRIGGER spd_anchor_no_change BEFORE UPDATE OR DELETE ON spd_anchors FOR EACH ROW EXECUTE FUNCTION spd_anchor_immutable();
`
let ready = false
async function ensure() {
  if (ready) return
  await migrate(SCHEMA)
  ready = true
}

const message = (seq: number, hash: string, at: string) => Buffer.from(`securedpd-audit-anchor|${seq}|${hash}|${at}`)

/** The signing key from SPD_AUDIT_SIGNING_KEY (PKCS#8 PEM, \n-escaped allowed). Generated into .env on a dev
 *  machine when missing; in production it must be provided (Key Vault), never generated. */
export async function anchorKey() {
  if (global.__spdAnchorKey) return global.__spdAnchorKey
  let pem = (process.env.SPD_AUDIT_SIGNING_KEY ?? '').replace(/\\n/g, '\n').trim()
  if (!pem) {
    if (process.env.NODE_ENV === 'production') throw new Error('SPD_AUDIT_SIGNING_KEY is not set')
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    pem = (privateKey.export({ type: 'pkcs8', format: 'pem' }) as string).trim()
    await fs.appendFile(path.join(process.cwd(), '.env'), `\nSPD_AUDIT_SIGNING_KEY="${pem.replace(/\n/g, '\\n')}"\n`)
    process.env.SPD_AUDIT_SIGNING_KEY = pem
    console.log('[securedpd] generated SPD_AUDIT_SIGNING_KEY in .env (development only)')
  }
  const priv = createPrivateKey(pem)
  const pub = createPublicKey(priv)
  const der = pub.export({ type: 'spki', format: 'der' }) as Buffer
  const keyId = (await import('crypto')).createHash('sha256').update(der).digest('hex').slice(0, 16)
  global.__spdAnchorKey = { priv, pub, keyId }
  return global.__spdAnchorKey
}

/** Signs the newest audit record in Postgres if it is not anchored yet. Returns the new anchor or null. */
export async function anchorHead(): Promise<{ seq: number; hash: string } | null> {
  await ensure()
  const head = await pool().query('SELECT seq, hash FROM spd_audit ORDER BY seq DESC LIMIT 1')
  if (!head.rows.length) return null
  const seq = Number(head.rows[0].seq), hash = String(head.rows[0].hash)
  const last = await pool().query('SELECT max(seq) AS m FROM spd_anchors')
  if (Number(last.rows[0].m ?? 0) >= seq) return null
  const k = await anchorKey()
  const at = new Date().toISOString()
  const signature = sign('sha256', message(seq, hash, at), { key: k.priv, dsaEncoding: 'ieee-p1363' }).toString('base64')
  await pool().query('INSERT INTO spd_anchors (seq, hash, at, key_id, signature) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (seq) DO NOTHING', [seq, hash, at, k.keyId, signature])
  return { seq, hash }
}

export interface AnchorCheck { ok: boolean; anchors: number; lastAnchoredSeq: number | null; problem: string | null }

/** Checks every anchor: signed by this server's key, and the record at its seq still has the anchored hash. */
export async function verifyAnchors(): Promise<AnchorCheck> {
  await ensure()
  const k = await anchorKey()
  const rows = (await pool().query(`SELECT a.seq, a.hash, a.at, a.key_id, a.signature, r.hash AS record_hash
    FROM spd_anchors a LEFT JOIN spd_audit r ON r.seq = a.seq ORDER BY a.seq`)).rows
  for (const r of rows) {
    const seq = Number(r.seq)
    const at = new Date(r.at).toISOString()
    if (r.key_id !== k.keyId) return { ok: false, anchors: rows.length, lastAnchoredSeq: seq, problem: `Anchor #${seq} was signed by an unknown key (${r.key_id})` }
    if (!verify('sha256', message(seq, r.hash, at), { key: k.pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(r.signature, 'base64'))) return { ok: false, anchors: rows.length, lastAnchoredSeq: seq, problem: `Anchor #${seq} has an invalid signature` }
    if (r.record_hash !== r.hash) return { ok: false, anchors: rows.length, lastAnchoredSeq: seq, problem: r.record_hash ? `Audit record #${seq} no longer matches its signed anchor` : `Audit record #${seq} is missing` }
  }
  return { ok: true, anchors: rows.length, lastAnchoredSeq: rows.length ? Number(rows[rows.length - 1].seq) : null, problem: null }
}

/** Public key and anchors for an external verifier (SIEM, auditor). */
export async function exportAnchors() {
  await ensure()
  const k = await anchorKey()
  const rows = (await pool().query('SELECT seq, hash, at, key_id, signature FROM spd_anchors ORDER BY seq')).rows
  return {
    algorithm: 'ECDSA P-256, SHA-256, IEEE P1363 signature over "securedpd-audit-anchor|<seq>|<hash>|<at ISO>"',
    keyId: k.keyId,
    publicKey: k.pub.export({ type: 'spki', format: 'pem' }),
    anchors: rows.map((r) => ({ seq: Number(r.seq), hash: r.hash, at: new Date(r.at).toISOString(), keyId: r.key_id, signature: r.signature })),
  }
}
