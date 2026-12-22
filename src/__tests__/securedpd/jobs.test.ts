// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'
import { buildSeed } from '@/securedpd/data/seed'
import { useStore, setRequestContext, db } from '@/securedpd/data/store'
import { runJobs } from '@/securedpd/services/jobs'
import type { DBState } from '@/securedpd/data/types'

const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const MIN = 60_000

function load(edit: (d: DBState) => DBState = (d) => d) {
  const { db: d, personas } = buildSeed()
  useStore.setState({ db: edit(d), personas })
  setRequestContext({ personaId: 'system:scheduler', ip: '127.0.0.1', geo: { city: 'Server', country: '—' }, deviceLabel: 'server', deviceId: 'server' })
}

describe('scheduled jobs', () => {
  beforeEach(() => load())

  it('expires a temporary access grant when its period ends', () => {
    load((d) => ({ ...d, accessRequests: [{ ...d.accessRequests[0], id: 'arq-t', status: 'approved', to: ago(MIN) }, ...d.accessRequests] }))
    runJobs()
    expect(db().accessRequests.find((r) => r.id === 'arq-t')!.status).toBe('expired')
    expect(db().audit.some((a) => a.action === 'ACCESS_REQUEST_EXPIRED' && a.entity.id === 'arq-t' && a.actor.role === 'system')).toBe(true)
  })

  it('disables a rule after its validity and expires a visitor pass after the visit', () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
    load((d) => ({ ...d, rules: [{ ...d.rules[0], id: 'rule-t', status: 'active', validTo: ago(MIN) }, ...d.rules], visits: [{ ...d.visits[0], id: 'vis-t', status: 'approved', date: yesterday, end: '17:00' }, ...d.visits] }))
    runJobs()
    expect(db().rules.find((r) => r.id === 'rule-t')!.status).toBe('disabled')
    expect(db().visits.find((v) => v.id === 'vis-t')!.status).toBe('expired')
  })

  it('ends idle web sessions but not active ones', () => {
    load((d) => ({ ...d, sessions: [{ ...d.sessions[0], id: 'ses-idle', channel: 'web', endedAt: null, lastActivity: ago(60 * MIN) }, { ...d.sessions[0], id: 'ses-live', channel: 'web', endedAt: null, lastActivity: ago(MIN) }, ...d.sessions] }))
    runJobs()
    expect(db().sessions.find((s) => s.id === 'ses-idle')!.endReason).toBe('Idle timeout')
    expect(db().sessions.find((s) => s.id === 'ses-live')!.endedAt).toBeNull()
  })

  it('escalates an unacknowledged incident once per step, not again on the next run', () => {
    load((d) => ({ ...d, incidents: [{ ...d.incidents[0], id: 'inc-t', severity: 'critical', status: 'open', escalationLevel: 0, createdAt: ago(7 * MIN) }, ...d.incidents] }))
    runJobs()
    const i = db().incidents.find((x) => x.id === 'inc-t')!
    expect(i.escalationLevel).toBe(1)
    const n = i.timeline.length
    runJobs()
    expect(db().incidents.find((x) => x.id === 'inc-t')!.timeline.length).toBe(n)
  })

  it('purges login history past retention, unless on legal hold', () => {
    load((d) => ({ ...d, logins: [{ ...d.logins[0], id: 'lg-old', at: ago(800 * 86_400_000) }, ...d.logins] }))
    runJobs(true)
    expect(db().logins.some((l) => l.id === 'lg-old')).toBe(false)
    load((d) => ({ ...d, logins: [{ ...d.logins[0], id: 'lg-old', at: ago(800 * 86_400_000) }, ...d.logins], settings: { ...d.settings, retention: d.settings.retention.map((r) => (r.category === 'Login history' ? { ...r, legalHold: true } : r)) } }))
    runJobs(true)
    expect(db().logins.some((l) => l.id === 'lg-old')).toBe(true)
    load((d) => ({ ...d, logins: [{ ...d.logins[0], id: 'lg-old', at: ago(800 * 86_400_000) }, ...d.logins] }))
    runJobs(true)
    expect(db().logins.some((l) => l.id === 'lg-old')).toBe(false)
    expect(db().audit.some((a) => a.action === 'RETENTION_PURGE')).toBe(true)
  })

  it('runs a due scheduled report once per slot', () => {
    load((d) => ({ ...d, reportSchedules: [{ id: 'rs-t', createdAt: ago(10 * 86_400_000), updatedAt: ago(MIN), type: 'vehicles', name: 'Daily gate log', frequency: 'daily', time: '00:00', recipients: ['cso@hqcampus.in'], format: 'csv', active: true }], reportRuns: [] }))
    runJobs()
    runJobs()
    expect(db().reportRuns.filter((r) => r.filters.scheduleId === 'rs-t').length).toBe(1)
  })
})
