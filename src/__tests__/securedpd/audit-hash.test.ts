// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'
import { createHash } from 'crypto'
import { buildSeed } from '@/securedpd/data/seed'
import { useStore, setRequestContext, db, recordAudit } from '@/securedpd/data/store'
import { hashRecord, canonical, legacyDigest, sha256Hex } from '@/securedpd/data/hash'
import type { AuditRecord } from '@/securedpd/data/types'

beforeEach(() => {
  const { db: d, personas } = buildSeed()
  useStore.setState({ db: d, personas })
  setRequestContext({ personaId: 'system:integration (test)', ip: '10.30.0.5', geo: { city: 'Local network', country: 'LAN' }, deviceLabel: 'API key', deviceId: 'key-test' })
})

describe('audit hash chain', () => {
  it('uses real SHA-256 (matches node:crypto)', () => {
    expect(sha256Hex('abc')).toBe(createHash('sha256').update('abc').digest('hex'))
  })
  it('new records are SHA-256 and chain to the previous record', () => {
    const before = db().audit[db().audit.length - 1]
    const r = recordAudit({ action: 'TEST', entity: { type: 'test', id: 't1', label: 'Test' } }) as AuditRecord
    expect(r.hashAlg).toBe('sha256')
    expect(r.prevHash).toBe(before.hash)
    expect(r.hash).toBe(createHash('sha256').update(r.prevHash + '|' + canonical(r)).digest('hex'))
  })
  it('the seeded chain verifies end to end', () => {
    let prev = 'GENESIS'
    for (const r of db().audit) {
      expect(r.prevHash).toBe(prev)
      expect(hashRecord(r)).toBe(r.hash)
      prev = r.hash
    }
  })
  it('legacy records (no hashAlg) still verify with the digest they were written with', () => {
    const r = { ...db().audit[0] }
    delete (r as Partial<AuditRecord>).hashAlg
    r.hash = legacyDigest(r.prevHash + '|' + canonical(r))
    expect(hashRecord(r)).toBe(r.hash)
  })
  it('editing any field breaks the hash', () => {
    const r = { ...db().audit[5], reason: 'changed' }
    expect(hashRecord(r)).not.toBe(db().audit[5].hash)
  })
})
