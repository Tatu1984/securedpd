// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'
import { buildSeed } from '@/securedpd/data/seed'
import { useStore } from '@/securedpd/data/store'
import { planMessages, eventFor } from '@/securedpd/server/notifier'
import type { DBState, Notification } from '@/securedpd/data/types'

const now = new Date().toISOString()
const ntf = (over: Partial<Notification>): Notification => ({ id: `ntf-${Math.random()}`, createdAt: now, updatedAt: now, read: false, title: 't', body: 'b', kind: 'system', href: '/', forRoles: ['cso'], ...over })

let before: DBState
beforeEach(() => {
  const { db, personas } = buildSeed()
  before = db
  useStore.setState({ db, personas }) // buildReport reads the store, as on the server
})

describe('notification planning', () => {
  it('maps alerts to the Settings → Notifications events', () => {
    expect(eventFor({ title: 'EVACUATE — Fire', kind: 'emergency' })).toBe('Evacuation started')
    expect(eventFor({ title: 'Critical incident #1201', kind: 'incident' })).toBe('Critical incident')
    expect(eventFor({ title: 'Escalated: incident #1201', kind: 'incident' })).toBe('High incident')
    expect(eventFor({ title: 'Vehicle held at gate · WB 02 AB 1234', kind: 'access' })).toBe('Vehicle held at gate')
    expect(eventFor({ title: 'Visitor overstayed', kind: 'visitor' })).toBeNull()
  })

  it('sends an evacuation to everyone on site on every channel the setting turns on', () => {
    const after = { ...before, notifications: [ntf({ title: 'EVACUATE — Drill', kind: 'emergency', forRoles: 'all', href: '/emergency/x' }), ...before.notifications] }
    const msgs = planMessages(before, after)
    const onSite = new Set(before.presence.filter((p) => p.personId && before.employees.find((e) => e.id === p.personId && e.status === 'active' && !e.deletedAt)).map((p) => p.personId))
    const cfg = before.settings.notifications.find((n) => n.event === 'Evacuation started')!
    const channels = (['push', 'email', 'sms'] as const).filter((c) => cfg[c]).length
    expect(msgs.length).toBe(onSite.size * channels)
    expect(new Set(msgs.map((m) => m.event))).toEqual(new Set(['Evacuation started']))
  })

  it('does not message anyone for alerts that are in-app only, or that were already there', () => {
    const old = ntf({ title: 'Critical incident #1', forRoles: ['cso'] })
    const b = { ...before, notifications: [old, ...before.notifications] }
    expect(planMessages(b, b)).toEqual([])
    expect(planMessages(b, { ...b, notifications: [ntf({ title: 'Visitor overstayed', kind: 'visitor' }), ...b.notifications] })).toEqual([])
  })

  it("sends a visitor their pass by SMS and email when the visit is approved", () => {
    const v = { ...before.visits.find((x) => x.status === 'pending') ?? before.visits[0], status: 'pending' as const }
    const b = { ...before, visits: [v, ...before.visits.filter((x) => x.id !== v.id)] }
    const a = { ...b, visits: [{ ...v, status: 'approved' as const }, ...b.visits.slice(1)] }
    const msgs = planMessages(b, a).filter((m) => m.event === 'Visitor pass')
    expect(msgs.map((m) => m.channel).sort()).toEqual(before.visitors.find((x) => x.id === v.visitorId)!.email ? ['email', 'sms'] : ['sms'])
    expect(msgs[0].body).toContain(v.passCode)
  })

  it('emails a scheduled report to its recipients with the CSV attached', () => {
    const sched = { id: 'rs-t', createdAt: now, updatedAt: now, type: 'patterns', name: 'Weekly patterns', frequency: 'weekly' as const, time: '08:00', recipients: ['a@example.com', 'b@example.com'], format: 'csv' as const, active: true }
    const b = { ...before, reportSchedules: [sched] }
    const a = { ...b, reportRuns: [{ id: 'rr-t', createdAt: now, updatedAt: now, type: 'patterns', name: 'Weekly patterns', filters: { scheduleId: 'rs-t' }, rows: 0, format: 'csv' as const, by: 'scheduler' }, ...b.reportRuns] }
    const msgs = planMessages(b, a).filter((m) => m.event === 'Scheduled report')
    expect(msgs.map((m) => m.person.email)).toEqual(['a@example.com', 'b@example.com'])
    expect(msgs[0].attachment?.filename).toMatch(/^weekly-patterns-\d{4}-\d{2}-\d{2}\.csv$/)
  })
})
