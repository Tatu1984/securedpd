// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'
import { buildSeed } from '@/securedpd/data/seed'
import { useStore, setRequestContext, db } from '@/securedpd/data/store'
import { offlineTaps } from '@/securedpd/services/misc'
import { evaluateAccess } from '@/securedpd/services/access'
import { requireBoundTo } from '@/securedpd/server/api-keys'
import type { ApiKey } from '@/securedpd/data/types'

beforeEach(() => {
  const { db: d, personas } = buildSeed()
  useStore.setState({ db: d, personas })
  setRequestContext({ personaId: 'system:integration (test)', ip: '10.30.0.5', geo: { city: 'Local network', country: 'LAN' }, deviceLabel: 'API key', deviceId: 'key-test' })
})

const door = () => db().accessPoints.find((a) => a.kind === 'door' && !a.deletedAt)!
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()

describe('offline door taps', () => {
  it('accepts taps the rules allow, without an incident', async () => {
    const ap = door()
    const ok = db().employees.find((e) => evaluateAccess(e.id, ap.zoneId).allow)!
    const before = db().incidents.length
    const r = (await offlineTaps(ap.id, [{ eventId: 'e1', personId: ok.id, at: ago(5), allow: true, reason: 'cache' }])) as { flagged: number }
    expect(r.flagged).toBe(0)
    expect(db().incidents.length).toBe(before)
  })
  it('flags an "allowed" tap the rules refuse, and does not place the person', async () => {
    const ap = door()
    const no = db().employees.find((e) => !evaluateAccess(e.id, ap.zoneId).allow)!
    const r = (await offlineTaps(ap.id, [{ eventId: 'e2', personId: no.id, at: ago(5), allow: true, reason: 'cache' }])) as { flagged: number; incident: string }
    expect(r.flagged).toBe(1)
    expect(db().incidents.find((i) => i.id === r.incident)?.title).toContain('Offline door decisions')
    expect(db().presence.find((p) => p.personId === no.id && p.source === 'Access point (offline)')).toBeUndefined()
  })
  it('flags impossible times and unknown credentials', async () => {
    const ap = door()
    const ok = db().employees.find((e) => evaluateAccess(e.id, ap.zoneId).allow)!
    const r = (await offlineTaps(ap.id, [
      { eventId: 'f', personId: ok.id, at: new Date(Date.now() + 3600_000).toISOString(), allow: true, reason: 'cache' },
      { eventId: 'o', personId: ok.id, at: ago(48 * 60), allow: true, reason: 'cache' },
      { eventId: 'u', personId: 'emp-nobody', at: ago(5), allow: true, reason: 'cache' },
    ])) as { flagged: number }
    expect(r.flagged).toBe(3)
  })
  it('records refused taps without flagging them', async () => {
    const ap = door()
    const r = (await offlineTaps(ap.id, [{ eventId: 'd', personId: 'emp-nobody', at: ago(5), allow: false, reason: 'not in cache' }])) as { flagged: number }
    expect(r.flagged).toBe(0)
  })
})

describe('station keys', () => {
  const key = (accessPointId?: string) => ({ id: 'k', name: 'Door station', prefix: 'spd_live_x', scopes: ['access:decide'], status: 'active', lastUsed: null, createdAt: '', updatedAt: '', accessPointId }) as ApiKey
  it('a paired key works only for its own door', () => {
    expect(() => requireBoundTo(key('ap-1'), 'ap-1')).not.toThrow()
    expect(() => requireBoundTo(key('ap-1'), 'ap-2')).toThrow(/different door/)
  })
  it('an integration key (not paired) is not restricted', () => {
    expect(() => requireBoundTo(key(), 'ap-2')).not.toThrow()
  })
})
