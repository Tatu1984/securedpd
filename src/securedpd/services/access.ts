import { action } from '../data/action'
import { db, getActor, insert, notify, nowIso, patch, recordAudit, softDelete, uid, ValidationError, PermissionError } from '../data/store'
import type { AccessPoint, AccessRequest, AccessRule, Employee, Holiday, Schedule, Zone } from '../data/types'
import { zonedNow, regionToday, regionInfo } from '../data/locale'

export type Decision = { allow: boolean; reason: string; code: string; rule?: AccessRule }

function inSchedule(s: Schedule, at: Date) {
  // Schedules are wall-clock times at the campus (the region's time zone).
  const ist = zonedNow(at)
  const day = ist.getDay()
  const hm = `${String(ist.getHours()).padStart(2, '0')}:${String(ist.getMinutes()).padStart(2, '0')}`
  if (s.excludeHolidays && db().holidays.some((h) => !h.deletedAt && h.date === regionToday(at).date)) return false
  if (s.start <= s.end) return s.days.includes(day) && hm >= s.start && hm <= s.end
  // overnight window
  return (s.days.includes(day) && hm >= s.start) || (s.days.includes((day + 6) % 7) && hm <= s.end)
}

function ruleMatches(r: AccessRule, e: Employee) {
  switch (r.targetType) {
    case 'role': return r.targetValues.includes(e.role)
    case 'department': return r.targetValues.includes(e.departmentId)
    case 'designation': return r.targetValues.includes(e.designation)
    case 'person': return r.targetValues.includes(e.id)
  }
}

/** BR-001 / BR-011: identity × zone × time × device status. */
export function evaluateAccess(personId: string, zoneId: string, at = new Date()): Decision {
  const d = db()
  const e = d.employees.find((x) => x.id === personId)
  const z = d.zones.find((x) => x.id === zoneId)
  if (!e || e.deletedAt) return { allow: false, code: 'UNKNOWN_IDENTITY', reason: 'Identity not found' }
  if (!z) return { allow: false, code: 'UNKNOWN_ZONE', reason: 'Zone not found' }
  if (e.status !== 'active') return { allow: false, code: 'IDENTITY_REVOKED', reason: `Identity is ${e.status.replace('_', ' ')}` }
  if (z.status === 'locked_down') return { allow: false, code: 'ZONE_LOCKED_DOWN', reason: 'Zone is locked down' }
  const phone = d.devices.find((x) => x.userId === e.id && x.kind === 'phone' && x.status === 'active')
  if (!phone) return { allow: false, code: 'NO_ACTIVE_DEVICE', reason: 'No active bound device (revoked or lost)' }
  const grants = d.accessRequests.filter((r) => r.personId === e.id && r.zoneId === zoneId && r.status === 'approved')
  for (const g of grants) {
    if (new Date(g.from) <= at && at <= new Date(g.to)) return { allow: true, code: 'TEMPORARY_GRANT', reason: `Temporary access until ${new Date(g.to).toLocaleString(regionInfo().locale, { timeZone: regionInfo().tz })}` }
  }
  const rules = d.rules.filter((r) => !r.deletedAt && r.status === 'active' && r.zoneIds.includes(zoneId) && ruleMatches(r, e))
  if (!rules.length) {
    if (grants.length) return { allow: false, code: 'TEMPORARY_GRANT_EXPIRED', reason: 'Temporary access has expired' }
    return { allow: false, code: 'NO_PERMISSION', reason: 'No rule grants this person access to this zone' }
  }
  for (const r of rules) {
    if (r.validTo && new Date(r.validTo) < at) continue
    const s = d.schedules.find((x) => x.id === r.scheduleId)
    if (!s || inSchedule(s, at)) return { allow: true, code: 'OK', reason: `Allowed by “${r.name}”`, rule: r }
  }
  return { allow: false, code: 'SCHEDULE_OUTSIDE_WINDOW', reason: 'Outside the permitted schedule' }
}

export function effectivePermissions(personId: string, at = new Date()) {
  return db().zones.filter((z) => !z.deletedAt && z.classification !== 'private').map((z) => ({ zone: z, decision: evaluateAccess(personId, z.id, at) }))
}

export function whoHasAccess(zoneId: string) {
  return db().employees.filter((e) => !e.deletedAt).map((e) => ({ e, d: evaluateAccess(e.id, zoneId) })).filter((x) => x.d.allow)
}

// ---------- zones ----------
export const createZone = action('access.createZone', function createZone(v: Omit<Zone, 'id' | 'createdAt' | 'updatedAt' | 'status'>) {
  if (db().zones.some((z) => !z.deletedAt && z.code.toLowerCase() === v.code.toLowerCase())) throw new ValidationError(`Zone code ${v.code} is already used`)
  const now = nowIso()
  const z: Zone = { ...v, code: v.code.toUpperCase(), id: uid('zn'), createdAt: now, updatedAt: now, status: 'active' }
  return insert('zones', z, { type: 'zone', label: z.name })
})
export const updateZone = action('access.updateZone', function updateZone(id: string, v: Partial<Zone>) {
  return patch('zones', id, v, { type: 'zone' })
})
export const deleteZone = action('access.deleteZone', function deleteZone(id: string, reason: string) {
  const d = db()
  if (d.accessPoints.some((a) => !a.deletedAt && a.zoneId === id)) throw new ValidationError('Remove or move this zone’s access points first')
  return softDelete('zones', id, reason, 'zone')
})
export const lockdownZone = action('access.lockdownZone', function lockdownZone(id: string, on: boolean, reason: string) {
  if (!reason.trim()) throw new ValidationError('A reason is required')
  const z = db().zones.find((x) => x.id === id)!
  const out = patch('zones', id, { status: on ? 'locked_down' : 'active' }, { type: 'zone', action: on ? 'ZONE_LOCKDOWN' : 'ZONE_LOCKDOWN_LIFTED', reason })
  db().accessPoints.filter((a) => a.zoneId === id && !a.deletedAt).forEach((a) => patch('accessPoints', a.id, { mode: on ? 'locked' : 'normal' }, { type: 'access_point', silent: true }))
  if (on) notify({ title: `${z.name} locked down`, body: reason, kind: 'security', href: `/zones/${id}`, forRoles: ['cso', 'security_supervisor', 'security_officer'] })
  return out
})

// ---------- access points ----------
export const createAccessPoint = action('access.createAccessPoint', function createAccessPoint(v: Omit<AccessPoint, 'id' | 'createdAt' | 'updatedAt' | 'status' | 'mode'>) {
  const now = nowIso()
  const a: AccessPoint = { ...v, id: uid('ap'), createdAt: now, updatedAt: now, status: 'online', mode: 'normal' }
  return insert('accessPoints', a, { type: 'access_point', label: a.name })
})
export const setAccessPointMode = action('access.setAccessPointMode', function setAccessPointMode(id: string, mode: AccessPoint['mode'], reason: string) {
  if (!reason.trim()) throw new ValidationError('A reason is required')
  return patch('accessPoints', id, { mode }, { type: 'access_point', action: mode === 'unlocked' ? 'DOOR_UNLOCK_OVERRIDE' : mode === 'locked' ? 'DOOR_LOCK_OVERRIDE' : 'DOOR_NORMAL', reason })
})
export const pulseOpen = action('access.pulseOpen', function pulseOpen(id: string, reason: string) {
  if (!reason.trim()) throw new ValidationError('A reason is required')
  const a = db().accessPoints.find((x) => x.id === id)!
  recordAudit({ action: 'MANUAL_OPEN', entity: { type: 'access_point', id, label: a.name }, reason })
  return a
})
export const deleteAccessPoint = action('access.deleteAccessPoint', function deleteAccessPoint(id: string, reason: string) {
  return softDelete('accessPoints', id, reason, 'access_point')
})

// ---------- rules ----------
export const createRule = action('access.createRule', function createRule(v: Omit<AccessRule, 'id' | 'createdAt' | 'updatedAt' | 'approvals' | 'status'>) {
  if (!v.zoneIds.length) throw new ValidationError('Choose at least one zone')
  if (!v.targetValues.length) throw new ValidationError('Choose who the rule applies to')
  const zones = db().zones.filter((z) => v.zoneIds.includes(z.id))
  const needed = zones.some((z) => z.classification === 'high_security') ? 2 : 1
  const now = nowIso()
  const me = getActor()
  const r: AccessRule = { ...v, approvalsRequired: Math.max(needed, v.approvalsRequired), id: uid('rule'), createdAt: now, updatedAt: now, approvals: [me.name], status: Math.max(needed, v.approvalsRequired) > 1 ? 'pending_approval' : 'active' }
  insert('rules', r, { type: 'rule', label: r.name })
  if (r.status === 'pending_approval') notify({ title: 'Permission rule needs a second approval', body: `“${r.name}” covers a high-security zone`, kind: 'access', href: '/zones/rules', forRoles: ['cso', 'institution_admin'] })
  return r
})
export const updateRule = action('access.updateRule', function updateRule(id: string, v: Partial<AccessRule>) {
  return patch('rules', id, v, { type: 'rule' })
})
export const approveRule = action('access.approveRule', function approveRule(id: string) {
  const r = db().rules.find((x) => x.id === id)!
  const me = getActor()
  if (r.approvals.includes(me.name)) throw new PermissionError('You already approved this rule. A different approver is needed (two-person rule for high-security zones).')
  const approvals = [...r.approvals, me.name]
  return patch('rules', id, { approvals, status: approvals.length >= r.approvalsRequired ? 'active' : 'pending_approval' }, { type: 'rule', action: 'RULE_APPROVE' })
})
export const setRuleEnabled = action('access.setRuleEnabled', function setRuleEnabled(id: string, on: boolean, reason: string) {
  return patch('rules', id, { status: on ? 'active' : 'disabled' }, { type: 'rule', action: on ? 'RULE_ENABLE' : 'RULE_DISABLE', reason })
})
export const deleteRule = action('access.deleteRule', function deleteRule(id: string, reason: string) {
  return softDelete('rules', id, reason, 'rule')
})

// ---------- schedules & holidays ----------
export const createSchedule = action('access.createSchedule', function createSchedule(v: Omit<Schedule, 'id' | 'createdAt' | 'updatedAt'>) {
  if (!v.days.length) throw new ValidationError('Pick at least one day')
  const now = nowIso()
  const s: Schedule = { ...v, id: uid('sch'), createdAt: now, updatedAt: now }
  return insert('schedules', s, { type: 'schedule', label: s.name })
})
export const updateSchedule = action('access.updateSchedule', function updateSchedule(id: string, v: Partial<Schedule>) {
  return patch('schedules', id, v, { type: 'schedule' })
})
export const deleteSchedule = action('access.deleteSchedule', function deleteSchedule(id: string, reason: string) {
  const used = db().rules.filter((r) => !r.deletedAt && r.scheduleId === id).length
  if (used) throw new ValidationError(`${used} permission rule(s) use this schedule. Change them first.`)
  return softDelete('schedules', id, reason, 'schedule')
})
export const createHoliday = action('access.createHoliday', function createHoliday(name: string, date: string) {
  const now = nowIso()
  const h: Holiday = { id: uid('hol'), createdAt: now, updatedAt: now, name, date }
  return insert('holidays', h, { type: 'holiday', label: `${name} (${date})` })
})
export const deleteHoliday = action('access.deleteHoliday', function deleteHoliday(id: string, reason: string) {
  return softDelete('holidays', id, reason, 'holiday')
})

// ---------- requests ----------
export const submitAccessRequest = action('access.submitAccessRequest', function submitAccessRequest(v: { personId: string; zoneId: string; from: string; to: string; justification: string }) {
  if (new Date(v.to) <= new Date(v.from)) throw new ValidationError('End must be after start')
  if (v.justification.trim().length < 10) throw new ValidationError('Give a short business justification (at least 10 characters)')
  const d = db()
  const z = d.zones.find((x) => x.id === v.zoneId)!
  const e = d.employees.find((x) => x.id === v.personId)!
  const owner = d.departments.find((x) => x.id === z.ownerDeptId)
  const now = nowIso()
  const r: AccessRequest = { id: uid('arq'), createdAt: now, updatedAt: now, personId: v.personId, zoneId: v.zoneId, from: new Date(v.from).toISOString(), to: new Date(v.to).toISOString(), justification: v.justification.trim(), status: 'pending', approverId: owner?.headId ?? null, decidedAt: null, decisionNote: null }
  insert('accessRequests', r, { type: 'access_request', label: `${e.name} → ${z.name}`, action: 'ACCESS_REQUESTED' })
  notify({ title: 'Access request awaiting approval', body: `${e.name} requests ${z.name}`, kind: 'access', href: '/zones/requests', forRoles: ['department_head', 'institution_admin', 'cso'] })
  return r
})
export const decideAccessRequest = action('access.decideAccessRequest', function decideAccessRequest(id: string, approve: boolean, note: string) {
  const d = db()
  const r = d.accessRequests.find((x) => x.id === id)!
  const me = getActor()
  if (r.personId === me.employeeId) throw new PermissionError('You cannot approve your own access request')
  if (!approve && !note.trim()) throw new ValidationError('Tell the requester why it was rejected')
  const e = d.employees.find((x) => x.id === r.personId)!
  const z = d.zones.find((x) => x.id === r.zoneId)!
  const out = patch('accessRequests', id, { status: approve ? 'approved' : 'rejected', decidedAt: nowIso(), decisionNote: note || null, approverId: me.employeeId }, { type: 'access_request', label: `${e.name} → ${z.name}`, action: approve ? 'ACCESS_APPROVED' : 'ACCESS_REJECTED', reason: note })
  notify({ title: `Access ${approve ? 'approved' : 'rejected'}`, body: `${z.name} for ${e.name}${note ? ` · ${note}` : ''}`, kind: 'access', href: '/zones/requests', forRoles: 'all' })
  return out
})
export const cancelAccessRequest = action('access.cancelAccessRequest', function cancelAccessRequest(id: string) {
  return patch('accessRequests', id, { status: 'cancelled' }, { type: 'access_request', label: 'Access request', action: 'ACCESS_REQUEST_CANCELLED' })
})
export const revokeGrant = action('access.revokeGrant', function revokeGrant(id: string, reason: string) {
  return patch('accessRequests', id, { status: 'expired', to: nowIso(), decisionNote: reason }, { type: 'access_request', label: 'Temporary access', action: 'ACCESS_REVOKED', reason })
})
