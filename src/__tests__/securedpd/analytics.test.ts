// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { buildSeed } from '@/securedpd/data/seed'
import { detectPatterns, accessRows, isOffHours, subjectOf } from '@/securedpd/services/analytics'
import type { AuditRecord, DBState, Incident } from '@/securedpd/data/types'

const NOW = Date.parse('2026-12-23T12:00:00Z')
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const H = 3600_000, D = 24 * H

function base(): DBState {
  // Only the records each test adds, on top of the seed's people, zones, doors and settings.
  const { db } = buildSeed(NOW)
  return { ...db, incidents: [], vehicleSessions: [], audit: [{ ...db.audit[0], at: ago(30 * D) }] }
}
function inc(d: DBState, over: Partial<Incident>): Incident {
  return { ...d.incidents[0], id: `inc-${Math.random()}`, number: 1, title: 't', description: '', type: 'tailgating', severity: 'high', status: 'open', zoneId: d.zones[0].id, cameraId: 'cam-22', personIds: [], assigneeId: null, escalationLevel: 0, slaDue: ago(0), timeline: [], clipIds: [], source: 'Video analytics', createdAt: ago(D), updatedAt: ago(D), deletedAt: null, deletedBy: null, deleteReason: null, ...over } as Incident
}
function tap(d: DBState, apId: string, personId: string, allow: boolean, at: string, offline = false): AuditRecord {
  const ap = d.accessPoints.find((a) => a.id === apId)!
  const name = d.employees.find((e) => e.id === personId)!.name
  return { ...d.audit[0], id: `aud-${Math.random()}`, seq: 0, at, action: allow ? 'ACCESS_GRANTED' : 'ACCESS_DENIED', entity: { type: 'access_point', id: ap.id, label: ap.name }, actor: { id: '', name: 'SecuredPD · integration (Door station)', role: 'system' }, reason: `${name}: x`, result: allow ? 'success' : 'denied', subject: { id: personId, name }, ...(offline ? { occurredAt: at, at: ago(0) } : {}) }
}

describe('pattern analytics', () => {
  it('flags a person in two tailgating incidents within 30 days, not one', () => {
    const d = base()
    const p = d.employees[3].id
    d.incidents = [inc(d, { personIds: [p] }), inc(d, { personIds: [p], createdAt: ago(10 * D) }), inc(d, { personIds: [d.employees[4].id] })]
    const f = detectPatterns(d, NOW).filter((x) => x.kind === 'repeat_tailgating')
    expect(f).toHaveLength(1)
    expect(f[0].subject.id).toBe(p)
    expect(f[0].count).toBe(2)
    expect(f[0].severity).toBe('high')
  })

  it('ignores incidents marked false positive and older than 30 days', () => {
    const d = base()
    const p = d.employees[3].id
    d.incidents = [inc(d, { personIds: [p] }), inc(d, { personIds: [p], status: 'false_positive' }), inc(d, { personIds: [p], createdAt: ago(40 * D) })]
    expect(detectPatterns(d, NOW).some((x) => x.kind === 'repeat_tailgating')).toBe(false)
  })

  it('flags three refused taps in 24 hours, including offline ones synced later', () => {
    const d = base()
    const p = d.employees[5].id
    const ap = d.accessPoints.find((a) => a.kind === 'door')!.id
    d.audit = [...d.audit, tap(d, ap, p, false, ago(2 * H)), tap(d, ap, p, false, ago(3 * H), true), tap(d, ap, p, false, ago(5 * H)), tap(d, ap, p, false, ago(30 * H))]
    const f = detectPatterns(d, NOW).find((x) => x.kind === 'repeated_denials')!
    expect(f.count).toBe(3)
    expect(f.subject.id).toBe(p)
  })

  it('uses the off-hours window in India Standard Time across midnight', () => {
    expect(isOffHours('2026-12-23T16:30:00Z', '21:00', '07:00')).toBe(true) // 22:00 IST
    expect(isOffHours('2026-12-23T00:30:00Z', '21:00', '07:00')).toBe(true) // 06:00 IST
    expect(isOffHours('2026-12-23T06:30:00Z', '21:00', '07:00')).toBe(false) // 12:00 IST
  })

  it('flags a vehicle held three times, and as high when one was refused', () => {
    const d0 = buildSeed(NOW).db
    const s = d0.vehicleSessions[0]
    const d = base()
    d.vehicleSessions = [0, 1, 2].map((k) => ({ ...s, id: `vs-${k}`, plate: 'WB 02 AB 1234', at: ago((k + 1) * D), status: k === 2 ? 'denied' as const : 'manual_review' as const, reasons: ['Plate not in the authorised vehicle register'] }))
    const f = detectPatterns(d, NOW).find((x) => x.kind === 'vehicle_repeat')!
    expect(f.count).toBe(3)
    expect(f.severity).toBe('high')
  })

  it('flags unknown people returning to the same camera', () => {
    const d = base()
    d.incidents = [inc(d, { type: 'unknown_person', cameraId: 'cam-15' }), inc(d, { type: 'unknown_person', cameraId: 'cam-15', createdAt: ago(3 * D) }), inc(d, { type: 'unknown_person', cameraId: 'cam-10' })]
    const f = detectPatterns(d, NOW).filter((x) => x.kind === 'unknown_returning')
    expect(f.map((x) => x.subject.id)).toEqual(['cam-15'])
  })

  it('reads who tapped from the subject, the actor, or the reason of older records', () => {
    const d = base()
    const e = d.employees[2]
    const rec = tap(d, d.accessPoints[0].id, e.id, true, ago(H))
    expect(subjectOf(rec, d)?.id).toBe(e.id)
    const old = { ...rec, subject: undefined }
    expect(subjectOf(old, d)?.id).toBe(e.id)
    expect(subjectOf({ ...old, reason: 'x', actor: { id: e.id, name: e.name, role: 'employee' } }, d)?.id).toBe(e.id)
  })

  it('builds access report rows from doors (online and offline) and the vehicle gate', () => {
    const d = base()
    const ap = d.accessPoints.find((a) => a.kind === 'door')!.id
    d.audit = [...d.audit, tap(d, ap, d.employees[1].id, true, ago(H)), tap(d, ap, d.employees[1].id, false, ago(2 * H), true)]
    const vs = buildSeed(NOW).db.vehicleSessions[0]
    d.vehicleSessions = [{ ...vs, occupants: vs.occupants.slice(0, 1), at: ago(3 * H), status: 'allowed', reasons: [] }] // one row per occupant
    const rows = accessRows(d)
    expect(rows.map((r) => r.via)).toEqual(['Reader', 'Door controller (offline)', expect.stringContaining('Vehicle gate')])
    expect(rows[1].time).toBe(ago(2 * H))
  })
})
