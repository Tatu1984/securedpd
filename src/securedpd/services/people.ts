import { action } from '../data/action'
import { regionInfo } from '../data/locale'
import { db, getActor, insert, notify, nowIso, patch, recordAudit, softDelete, uid, ValidationError, PermissionError, restoreRecord } from '../data/store'
import type { Department, Device, Employee, EmployeeStatus, Role } from '../data/types'

export interface EmployeeInput {
  name: string
  empId: string
  email: string
  phone: string
  departmentId: string
  designation: string
  managerId?: string | null
  role: Role
  clearance: Employee['clearance']
  joinedAt?: string
}

export const createEmployee = action('people.createEmployee', function createEmployee(v: EmployeeInput): Employee {
  const d = db()
  if (d.employees.some((e) => !e.deletedAt && e.empId.toLowerCase() === v.empId.trim().toLowerCase())) throw new ValidationError(`Employee ID ${v.empId} already exists`)
  if (d.employees.some((e) => !e.deletedAt && e.email.toLowerCase() === v.email.trim().toLowerCase())) throw new ValidationError(`${v.email} is already used by another person`)
  const now = nowIso()
  const e: Employee = {
    id: uid('emp'), createdAt: now, updatedAt: now, deletedAt: null, deletedBy: null, deleteReason: null,
    empId: v.empId.trim().toUpperCase(), name: v.name.trim(), email: v.email.trim().toLowerCase(), phone: v.phone.trim(), departmentId: v.departmentId, designation: v.designation.trim(), managerId: v.managerId || null,
    role: v.role, status: 'active', biometricStatus: 'pending', faceRefs: 0, livenessScore: 0, joinedAt: v.joinedAt || now, site: `HQ Campus, ${regionInfo().campusCity}`, clearance: v.clearance, avatarHue: Math.floor(Math.random() * 360), consentAt: null,
  }
  return insert('employees', e, { type: 'employee', label: e.name })
})

export const updateEmployee = action('people.updateEmployee', function updateEmployee(id: string, v: Partial<EmployeeInput>) {
  const d = db()
  if (v.empId && d.employees.some((e) => e.id !== id && !e.deletedAt && e.empId.toLowerCase() === v.empId!.toLowerCase())) throw new ValidationError(`Employee ID ${v.empId} already exists`)
  if (v.managerId && wouldCycle(id, v.managerId)) throw new ValidationError('That reporting line would create a loop (a person cannot report to someone who reports to them)')
  return patch('employees', id, v as Partial<Employee>, { type: 'employee' })
})

function wouldCycle(personId: string, managerId: string) {
  const d = db()
  let cur: string | null = managerId
  const seen = new Set<string>()
  while (cur) {
    if (cur === personId) return true
    if (seen.has(cur)) return true
    seen.add(cur)
    cur = d.employees.find((e) => e.id === cur)?.managerId ?? null
  }
  return false
}

export const setEmployeeStatus = action('people.setEmployeeStatus', function setEmployeeStatus(id: string, status: EmployeeStatus, reason: string) {
  if (!reason.trim() && status !== 'active') throw new ValidationError('A reason is required')
  const e = db().employees.find((x) => x.id === id)!
  const prev = e.status
  const out = patch('employees', id, { status, statusReason: reason || undefined }, { type: 'employee', action: status === 'active' ? 'REACTIVATE' : status === 'suspended' ? 'SUSPEND' : status === 'terminated' ? 'TERMINATE' : 'UPDATE', reason })
  if (status === 'suspended' || status === 'terminated') {
    revokeAllDevices(id, `Identity ${status}: ${reason}`)
    endAllSessions(id, `Identity ${status}`)
    notify({ title: `${e.name} ${status}`, body: `Credentials revoked and deny-list pushed to all gates · ${reason}`, kind: 'access', href: `/people/${id}`, forRoles: ['cso', 'security_supervisor', 'institution_admin'] })
  }
  if (status === 'active' && (prev === 'suspended' || prev === 'terminated')) {
    db().devices.filter((d) => d.userId === id && d.status === 'revoked').forEach((d) => patch('devices', d.id, { status: 'active' }, { type: 'device', label: `${d.model} (${e.name})`, action: 'REACTIVATE', reason: 'Identity reactivated' }))
  }
  return out
})

export const deleteEmployee = action('people.deleteEmployee', function deleteEmployee(id: string, reason: string) {
  const e = db().employees.find((x) => x.id === id)!
  const r = softDelete('employees', id, reason, 'employee')
  revokeAllDevices(id, 'Person deleted')
  endAllSessions(id, 'Person deleted')
  void e
  return r
})
export const restoreEmployee = action('people.restoreEmployee', function restoreEmployee(id: string) {
  return restoreRecord('employees', id, 'employee', 'Undo delete')
})

export interface Capture { quality: number; liveness: number; match?: number }
export const enrolBiometrics = action('people.enrolBiometrics', function enrolBiometrics(id: string, captures: Capture[], consent: boolean) {
  const t = db().settings.thresholds
  if (!consent) throw new ValidationError('Biometric consent must be recorded before enrolment (DPDP Act 2023)')
  const good = captures.filter((c) => c.quality >= t.quality && c.liveness >= t.liveness)
  if (good.length < 3) throw new ValidationError(`At least 3 captures must pass quality (≥ ${Math.round(t.quality * 100)}%) and liveness (≥ ${Math.round(t.liveness * 100)}%). ${good.length} passed.`)
  const dup = captures.find((c) => (c.match ?? 0) > t.faceMatch)
  if (dup) throw new ValidationError('Possible duplicate identity: this face matches another enrolled person above threshold. Send to biometric review.')
  const live = good.reduce((a, c) => a + c.liveness, 0) / good.length
  return patch('employees', id, { biometricStatus: 'enrolled', faceRefs: good.length, livenessScore: live, consentAt: nowIso() }, { type: 'employee', action: 'BIOMETRIC_ENROL', sensitive: true })
})

export const requestReEnrol = action('people.requestReEnrol', function requestReEnrol(id: string, reason: string) {
  return patch('employees', id, { biometricStatus: 're_enrol' }, { type: 'employee', action: 'BIOMETRIC_RE_ENROL_REQUESTED', reason })
})
/** Server-only: an enrolment refused as a possible duplicate identity (audited, sensitive). */
export const biometricRefused = action('people.biometricRefused', function biometricRefused(id: string, reason: string) {
  const e = db().employees.find((x) => x.id === id)
  recordAudit({ action: 'BIOMETRIC_ENROL_REFUSED', entity: { type: 'employee', id, label: e?.name ?? id }, reason, result: 'denied', sensitive: true })
  return true
})

export const deleteBiometrics = action('people.deleteBiometrics', function deleteBiometrics(id: string, reason: string) {
  if (!reason.trim()) throw new ValidationError('A reason is required')
  return patch('employees', id, { biometricStatus: 'pending', faceRefs: 0, livenessScore: 0, consentAt: null }, { type: 'employee', action: 'BIOMETRIC_DELETE', reason, sensitive: true })
})

export const resolveException = action('people.resolveException', function resolveException(id: string, outcome: 'approve' | 'reject' | 're_enrol', note: string) {
  if (!note.trim()) throw new ValidationError('Add a note explaining the decision')
  const e = db().employees.find((x) => x.id === id)!
  if (outcome === 'approve') return patch('employees', id, { biometricStatus: 'enrolled', faceRefs: Math.max(3, e.faceRefs) }, { type: 'employee', action: 'BIOMETRIC_EXCEPTION_APPROVED', reason: note, sensitive: true })
  if (outcome === 're_enrol') return patch('employees', id, { biometricStatus: 're_enrol' }, { type: 'employee', action: 'BIOMETRIC_RE_ENROL_REQUESTED', reason: note })
  return patch('employees', id, { biometricStatus: 'failed' }, { type: 'employee', action: 'BIOMETRIC_EXCEPTION_REJECTED', reason: note, sensitive: true })
})

// ---------- devices & sessions ----------
export const revokeAllDevices = action('people.revokeAllDevices', function revokeAllDevices(userId: string, reason: string) {
  db().devices.filter((d) => d.userId === userId && d.status === 'active').forEach((d) => revokeDevice(d.id, reason))
})
export const revokeDevice = action('people.revokeDevice', function revokeDevice(id: string, reason: string) {
  const d = db().devices.find((x) => x.id === id)!
  const owner = db().employees.find((e) => e.id === d.userId)
  return patch('devices', id, { status: 'revoked' }, { type: 'device', label: `${d.model} (${owner?.name ?? 'unknown'})`, action: 'DEVICE_REVOKE', reason })
})
export const markDeviceLost = action('people.markDeviceLost', function markDeviceLost(id: string, note: string) {
  const d = db().devices.find((x) => x.id === id)!
  const owner = db().employees.find((e) => e.id === d.userId)
  db().sessions.filter((s) => s.deviceId === id && !s.endedAt).forEach((s) => endSession(s.id, 'Device reported lost'))
  return patch('devices', id, { status: 'lost' }, { type: 'device', label: `${d.model} (${owner?.name ?? ''})`, action: 'DEVICE_LOST', reason: note })
})
export const reactivateDevice = action('people.reactivateDevice', function reactivateDevice(id: string, reason: string) {
  const d = db().devices.find((x) => x.id === id)!
  if (d.rooted) throw new ValidationError('This device failed integrity checks (rooted / jailbroken) and cannot be reactivated')
  return patch('devices', id, { status: 'active', attestation: 'passed' }, { type: 'device', label: d.model, action: 'DEVICE_REACTIVATE', reason })
})
export const approveDevice = action('people.approveDevice', function approveDevice(id: string) {
  const d = db().devices.find((x) => x.id === id)!
  return patch('devices', id, { status: 'active', attestation: 'passed' }, { type: 'device', label: d.model, action: 'DEVICE_APPROVE' })
})
export const issueBindingCode = action('people.issueBindingCode', function issueBindingCode(userId: string) {
  const code = String(Math.floor(100000 + Math.random() * 900000))
  const e = db().employees.find((x) => x.id === userId)!
  recordAudit({ action: 'DEVICE_BINDING_CODE_ISSUED', entity: { type: 'employee', id: userId, label: e.name }, changes: [{ field: 'bindingCode', before: null, after: '••••••' }] })
  return { code, expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() }
})
/** Binds a phone after its one-time code was checked by the server (POST /api/v1/device/bind). One active phone per person. */
export const bindDevice = action('people.bindDevice', function bindDevice(userId: string, model: string, os: string, appVersion = '2.5.0'): Device {
  const now = nowIso()
  const a = getActor()
  const e = db().employees.find((x) => x.id === userId)
  if (!e) throw new ValidationError('Unknown employee')
  if (e.status !== 'active') throw new ValidationError(`${e.name} is ${e.status}; a phone cannot be bound`)
  for (const old of db().devices.filter((x) => x.userId === userId && x.kind === 'phone' && x.status === 'active')) {
    patch('devices', old.id, { status: 'revoked' }, { type: 'device', label: `${old.model} (${e.name})`, action: 'DEVICE_REPLACED', reason: `Replaced by a newly bound ${model}` })
  }
  const dev: Device = { id: uid('dev'), createdAt: now, updatedAt: now, userId, kind: 'phone', model: model.slice(0, 60), os: os.slice(0, 60), appVersion, mdmSerial: null, imei: null, attestation: 'passed', rooted: false, mdmEnrolled: false, status: 'active', firstSeen: now, lastSeen: now, lastIp: a.ip }
  return insert('devices', dev, { type: 'device', label: `${dev.model} (${e.name})`, action: 'DEVICE_BIND', reason: 'One-time binding code verified; device key registered' })
})

export const endSession = action('people.endSession', function endSession(id: string, reason: string) {
  const s = db().sessions.find((x) => x.id === id)!
  const e = db().employees.find((x) => x.id === s.userId)
  return patch('sessions', id, { endedAt: nowIso(), endReason: reason, endedBy: getActor().name }, { type: 'session', label: `${e?.name ?? ''} · ${s.channel} · ${s.ip}`, action: 'SESSION_END', reason })
})
export const endAllSessions = action('people.endAllSessions', function endAllSessions(userId: string, reason: string) {
  const open = db().sessions.filter((s) => s.userId === userId && !s.endedAt)
  open.forEach((s) => endSession(s.id, reason))
  return open.length
})

// ---------- departments ----------
export const createDepartment = action('people.createDepartment', function createDepartment(v: { name: string; code: string; parentId?: string | null; headId?: string | null; floor: string; color?: string }) {
  const d = db()
  if (d.departments.some((x) => !x.deletedAt && x.code.toLowerCase() === v.code.toLowerCase())) throw new ValidationError(`Code ${v.code} is already used`)
  const now = nowIso()
  const dep: Department = { id: uid('dep'), createdAt: now, updatedAt: now, name: v.name.trim(), code: v.code.trim().toUpperCase(), parentId: v.parentId || null, headId: v.headId || null, color: v.color || '#f58232', floor: v.floor }
  return insert('departments', dep, { type: 'department', label: dep.name })
})
export const updateDepartment = action('people.updateDepartment', function updateDepartment(id: string, v: Partial<Department>) {
  if (v.parentId && departmentCycle(id, v.parentId)) throw new ValidationError('A department cannot sit under one of its own sub-departments')
  return patch('departments', id, v, { type: 'department' })
})
function departmentCycle(id: string, parentId: string) {
  let cur: string | null = parentId
  while (cur) {
    if (cur === id) return true
    cur = db().departments.find((d) => d.id === cur)?.parentId ?? null
  }
  return false
}
export const deleteDepartment = action('people.deleteDepartment', function deleteDepartment(id: string, reason: string) {
  const d = db()
  const members = d.employees.filter((e) => !e.deletedAt && e.departmentId === id).length
  if (members) throw new ValidationError(`Move the ${members} people in this department before deleting it`)
  if (d.departments.some((x) => !x.deletedAt && x.parentId === id)) throw new ValidationError('Move or delete its sub-departments first')
  return softDelete('departments', id, reason, 'department')
})
export const moveEmployees = action('people.moveEmployees', function moveEmployees(ids: string[], departmentId: string) {
  ids.forEach((id) => patch('employees', id, { departmentId }, { type: 'employee', action: 'MOVE_DEPARTMENT' }))
})

export function assertCan(roles: Role[], what: string) {
  const a = getActor()
  if (!roles.includes(a.role)) throw new PermissionError(`${what} is not allowed for ${a.title}`)
}

/** A live face check (door reader, phone app, gate): audited with its scores, approved or refused. */
export const faceCheck = action('people.faceCheck', function faceCheck(v: { where: string; personId: string | null; ok: boolean; confidence: number; liveness: number; reason: string }) {
  const e = v.personId ? db().employees.find((x) => x.id === v.personId) : undefined
  recordAudit({ action: v.ok ? 'FACE_VERIFIED' : 'FACE_REFUSED', entity: { type: 'employee', id: v.personId ?? 'unknown', label: e?.name ?? 'Unknown face' }, reason: `${v.where}: ${v.reason} (match ${Math.round(v.confidence * 100)}%, liveness ${Math.round(v.liveness * 100)}%)`, result: v.ok ? 'success' : 'denied' })
  return true
})
