import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils'
import type { AuditRecord } from './types'

// Audit records are chained with SHA-256 (synchronous, so the same code runs in the browser and on the server).
// Records written before 2026-12-23 used the legacy 4 × cyrb53 digest below; they stay verifiable with it because
// the audit table is append-only. The chain head is also signed on the server (audit anchors, see server/anchors.ts).
export const HASH_ALG = 'sha256' as const
function cyrb53(str: string, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')
}

/** Legacy demo digest (records without hashAlg). */
export function legacyDigest(s: string) {
  return cyrb53(s, 1) + cyrb53(s, 2) + cyrb53(s, 3) + cyrb53(s, 4)
}

export function sha256Hex(s: string) {
  return bytesToHex(sha256(utf8ToBytes(s)))
}

function stable(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null)
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']'
  const o = v as Record<string, unknown>
  return '{' + Object.keys(o).sort().map((k) => JSON.stringify(k) + ':' + stable(o[k])).join(',') + '}'
}

export function canonical(rec: Omit<AuditRecord, 'hash'> | AuditRecord) {
  const { hash: _h, ...rest } = rec as AuditRecord
  void _h
  return stable(rest)
}

export function hashRecord(rec: AuditRecord) {
  const input = rec.prevHash + '|' + canonical(rec)
  return rec.hashAlg === 'sha256' ? sha256Hex(input) : legacyDigest(input)
}
