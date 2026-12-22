import type { AuditRecord } from './types'

// Deterministic 256-bit style hex digest (4 × cyrb53 lanes). Demo-grade tamper evidence for the UI stage;
// the backend stage replaces this with SHA-256 + HSM-signed anchors.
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

export function digest(s: string) {
  return cyrb53(s, 1) + cyrb53(s, 2) + cyrb53(s, 3) + cyrb53(s, 4)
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
  return digest(rec.prevHash + '|' + canonical(rec))
}
