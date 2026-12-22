// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { buildSeed } from '@/securedpd/data/seed'
import { checkAction, filterPayload, ipInRules, consoleAllowedFrom, ACTION_POLICY } from '@/securedpd/server/policy'
import type { Persona, Role } from '@/securedpd/data/types'
import fs from 'fs'
import path from 'path'

const { db, personas } = buildSeed()
const as = (role: Role, employeeId?: string): Persona => {
  const p = personas.find((x) => x.role === role)
  const e = employeeId ? db.employees.find((x) => x.id === employeeId)! : db.employees.find((x) => x.id === p?.employeeId) ?? db.employees.find((x) => x.role === role)!
  return { id: `emp:${e.id}`, employeeId: e.id, name: e.name, role, title: '', ip: '', geo: { city: '', country: '' }, device: { id: '', label: '' }, site: '' }
}

describe('action policy', () => {
  it('maps every action the app defines (fail closed for anything new)', () => {
    const root = path.resolve(__dirname, '../../securedpd')
    const names = new Set<string>()
    const walk = (dir: string) => fs.readdirSync(dir, { withFileTypes: true }).forEach((f) => {
      const p = path.join(dir, f.name)
      if (f.isDirectory()) walk(p)
      else if (/\.tsx?$/.test(f.name)) for (const m of fs.readFileSync(p, 'utf8').matchAll(/action\('([a-zA-Z]+\.[a-zA-Z]+)'/g)) names.add(m[1])
    })
    walk(root)
    const missing = [...names].filter((n) => !ACTION_POLICY[n])
    expect(missing).toEqual([])
  })
  it('lets an institution admin create a zone and refuses a receptionist', () => {
    expect(checkAction('access.createZone', [{}], db, as('institution_admin'))).toBeNull()
    expect(checkAction('access.createZone', [{}], db, as('receptionist'))).toMatch(/not allowed/)
  })
  it('refuses unknown actions', () => {
    expect(checkAction('people.dropTable', [], db, as('super_admin'))).toMatch(/not permitted/)
  })
  it('keeps server-only actions server-only', () => {
    expect(checkAction('vehicles.recordGateRead', [{}], db, as('cso'))).toMatch(/server/)
    expect(checkAction('vehicles.recordGateRead', [{}], db, { ...as('cso'), role: 'system' })).toBeNull()
  })
  it('lets a department head change people in their own department only', () => {
    const head = as('department_head')
    const dept = db.employees.find((e) => e.id === head.employeeId)!.departmentId
    const mine = db.employees.find((e) => e.departmentId === dept && e.id !== head.employeeId)!
    const other = db.employees.find((e) => e.departmentId !== dept)!
    expect(checkAction('people.updateEmployee', [mine.id, {}], db, head)).toBeNull()
    expect(checkAction('people.updateEmployee', [other.id, {}], db, head)).toMatch(/own department/)
  })
  it('lets anyone end their own session, but not someone else’s', () => {
    const r = as('receptionist')
    const own = { ...db, sessions: [{ ...db.sessions[0], id: 'ses-own', userId: r.employeeId }, ...db.sessions] }
    expect(checkAction('people.endSession', ['ses-own', 'x'], own, r)).toBeNull()
    const theirs = own.sessions.find((s) => s.userId !== r.employeeId)!
    expect(checkAction('people.endSession', [theirs.id, 'x'], own, r)).not.toBeNull()
  })
  it('governs settings sections by their own module', () => {
    expect(checkAction('ops.updateSettings', ['retention', [], 'x'], db, as('dpo'))).toBeNull()
    expect(checkAction('ops.updateSettings', ['security', {}, 'x'], db, as('dpo'))).not.toBeNull()
    expect(checkAction('ops.updateSettings', ['security', {}, 'x'], db, as('institution_admin'))).toBeNull()
  })
  it('follows edits to the role matrix', () => {
    const edited = { ...db, settings: { ...db.settings, roleMatrix: { ...db.settings.roleMatrix, 'Zones & rules': { ...db.settings.roleMatrix['Zones & rules'], receptionist: 'full' as const } } } }
    expect(checkAction('access.createZone', [{}], edited, as('receptionist'))).toBeNull()
  })
})

describe('what each caller sees', () => {
  const full = { version: 1, full: true, db, personas }
  it('gives a receptionist the directory, not biometrics, phone numbers or the audit trail', () => {
    const r = as('receptionist')
    const out = filterPayload(full, db, { role: 'receptionist', employeeId: r.employeeId, device: false })
    expect(out.db!.employees.length).toBe(db.employees.length)
    expect(out.db!.employees.every((e) => e.phone === '' && e.faceRefs === 0)).toBe(true)
    expect(out.db!.apiKeys).toEqual([])
    expect(out.db!.audit.every((a) => a.actor.id === r.employeeId)).toBe(true)
    expect(out.db!.visits.length).toBe(db.visits.length)
  })
  it('gives an auditor the whole audit trail', () => {
    const a = as('auditor')
    const out = filterPayload(full, db, { role: 'auditor', employeeId: a.employeeId, device: false })
    expect(out.db!.audit.length).toBe(db.audit.length)
  })
  it('gives a phone only its owner’s records', () => {
    const e = db.employees.find((x) => x.role === 'employee')!
    const out = filterPayload(full, db, { role: 'employee', employeeId: e.id, device: true })
    expect(out.db!.devices.every((d) => d.userId === e.id)).toBe(true)
    expect(out.db!.accessRequests.every((r) => r.personId === e.id)).toBe(true)
    expect(out.db!.visits.every((v) => v.hostId === e.id)).toBe(true)
    expect(out.db!.logins.every((l) => l.userId === e.id)).toBe(true)
    expect(out.db!.incidents).toEqual([])
    expect(out.db!.audit).toEqual([])
    expect(out.personas).toEqual([])
  })
  it('filters deltas the same way', () => {
    const r = as('receptionist')
    const out = filterPayload({ version: 2, rows: [{ collection: 'apiKeys', id: 'k', data: db.apiKeys[0] }, { collection: 'visits', id: db.visits[0].id, data: db.visits[0] }], audit: db.audit.slice(0, 5) }, db, { role: 'receptionist', employeeId: r.employeeId, device: false })
    expect(out.rows!.map((x) => x.collection)).toEqual(['visits'])
  })
})

describe('IP allowlist', () => {
  it('matches CIDR ranges and refuses everything else', () => {
    expect(ipInRules('10.20.4.9', db)).toBe(true)
    expect(ipInRules('127.0.0.1', db)).toBe(true)
    expect(ipInRules('203.0.113.7', db)).toBe(false)
    expect(ipInRules('2001:db8::1', db)).toBe(false)
  })
  it('opens the console from outside only with an approved, unexpired break-glass for that person and IP', () => {
    const me = as('institution_admin')
    const bg = (over: object) => ({ ...db, breakGlass: [{ id: 'bg', createdAt: '', updatedAt: '', requesterId: me.employeeId, reason: 'x', minutes: 60, ip: '203.0.113.7', status: 'approved' as const, decidedBy: 'CSO', expiresAt: new Date(Date.now() + 60_000).toISOString(), ...over }] })
    expect(consoleAllowedFrom('203.0.113.7', me.employeeId, db)).toBe(false)
    expect(consoleAllowedFrom('203.0.113.7', me.employeeId, bg({}))).toBe(true)
    expect(consoleAllowedFrom('203.0.113.8', me.employeeId, bg({}))).toBe(false)
    expect(consoleAllowedFrom('203.0.113.7', me.employeeId, bg({ expiresAt: new Date(Date.now() - 1000).toISOString() }))).toBe(false)
    expect(consoleAllowedFrom('203.0.113.7', 'someone-else', bg({}))).toBe(false)
  })
})
