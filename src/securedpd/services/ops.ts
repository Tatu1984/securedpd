import { action } from '../data/action'
import { zonedInstant } from '../data/locale'
// Cameras, visitors, emergency, digital access, reports and settings services.
import { db, getActor, getRequestContext, insert, notify, nowIso, patch, recordAudit, softDelete, uid, useStore, ValidationError, PermissionError } from '../data/store'
import type { ApiKey, Camera, Challenge, DBState, Emergency, ReportRun, ReportSchedule, Settings, Visit, Visitor, Workstation } from '../data/types'
import { raiseIncident } from './incidents'
import { accessRows, detectPatterns, PATTERN_LABEL } from './analytics'

// ================= cameras =================
export const createCamera = action('ops.createCamera', function createCamera(v: Omit<Camera, 'id' | 'createdAt' | 'updatedAt' | 'status' | 'uptime' | 'lastFrameAt' | 'recording'>) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(v.ip)) throw new ValidationError('Enter a valid IPv4 address')
  if (db().cameras.some((c) => !c.deletedAt && c.ip === v.ip)) throw new ValidationError(`Another camera already uses ${v.ip}`)
  const now = nowIso()
  const c: Camera = { ...v, id: uid('cam'), createdAt: now, updatedAt: now, status: 'online', uptime: 100, lastFrameAt: now, recording: true }
  return insert('cameras', c, { type: 'camera', label: c.name })
})
export const updateCamera = action('ops.updateCamera', function updateCamera(id: string, v: Partial<Camera>) {
  return patch('cameras', id, v, { type: 'camera' })
})
export const setCameraEnabled = action('ops.setCameraEnabled', function setCameraEnabled(id: string, on: boolean, reason: string) {
  if (!on && !reason.trim()) throw new ValidationError('A reason is required to disable a camera')
  const c = db().cameras.find((x) => x.id === id)!
  const out = patch('cameras', id, { status: on ? 'online' : 'disabled', statusReason: on ? undefined : reason, recording: on }, { type: 'camera', action: on ? 'CAMERA_ENABLE' : 'CAMERA_DISABLE', reason })
  if (!on) notify({ title: `Camera disabled · ${c.name}`, body: `Coverage gap in ${c.location} · ${reason}`, kind: 'system', href: `/cameras/${id}`, forRoles: ['cso', 'security_supervisor'] })
  return out
})
export const rebootCamera = action('ops.rebootCamera', function rebootCamera(id: string) {
  const c = db().cameras.find((x) => x.id === id)!
  recordAudit({ action: 'CAMERA_REBOOT', entity: { type: 'camera', id, label: c.name } })
  return patch('cameras', id, { status: 'online', statusReason: undefined, lastFrameAt: nowIso() }, { type: 'camera', silent: true })
})
export const setRecording = action('ops.setRecording', function setRecording(id: string, on: boolean) {
  return patch('cameras', id, { recording: on }, { type: 'camera', action: on ? 'RECORDING_ON' : 'RECORDING_OFF' })
})
export const deleteCamera = action('ops.deleteCamera', function deleteCamera(id: string, reason: string) {
  return softDelete('cameras', id, reason, 'camera')
})
export const setLegalHold = action('ops.setLegalHold', function setLegalHold(clipId: string, on: boolean, reason: string) {
  return patch('clips', clipId, { legalHold: on }, { type: 'clip', action: on ? 'LEGAL_HOLD_ON' : 'LEGAL_HOLD_OFF', reason })
})
export const deleteClip = action('ops.deleteClip', function deleteClip(id: string, reason: string) {
  const c = db().clips.find((x) => x.id === id)!
  if (c.legalHold) throw new ValidationError('This clip is under legal hold. Release the hold first.')
  return softDelete('clips', id, reason, 'clip')
})

// ================= visitors =================
export function passStatus(v: Visit, now = new Date()): { valid: boolean; label: string } {
  if (v.status === 'pending') return { valid: false, label: 'Awaiting host approval' }
  if (['rejected', 'revoked', 'cancelled', 'expired', 'checked_out'].includes(v.status)) return { valid: false, label: v.status === 'checked_out' ? 'Visit completed' : `Pass ${v.status}` }
  // Visit times are wall-clock times at the campus (the region's time zone).
  const start = zonedInstant(v.date, v.start)
  const end = zonedInstant(v.date, v.end)
  if (now > end) return { valid: false, label: 'Pass expired' }
  if (now < new Date(start.getTime() - 60 * 60_000)) return { valid: false, label: `Valid from ${v.start} on ${v.date}` }
  return { valid: true, label: `Valid until ${v.end}` }
}

export const registerVisit = action('ops.registerVisit', function registerVisit(v: { visitorId?: string; name?: string; phone?: string; email?: string; company?: string; idType?: Visitor['idType']; idLast4?: string; hostId: string; purpose: string; date: string; start: string; end: string; zoneIds: string[]; vehiclePlate?: string; escortId?: string | null; autoApprove?: boolean }) {
  if (v.end <= v.start) throw new ValidationError('End time must be after start time')
  const d = db()
  let visitor = v.visitorId ? d.visitors.find((x) => x.id === v.visitorId) : undefined
  if (!visitor) {
    if (!v.name?.trim() || !v.phone?.trim()) throw new ValidationError('Visitor name and phone are required')
    const existing = d.visitors.find((x) => !x.deletedAt && x.phone.replace(/\s/g, '') === v.phone!.replace(/\s/g, ''))
    if (existing) visitor = existing
    else {
      const now = nowIso()
      visitor = { id: uid('vis'), createdAt: now, updatedAt: now, name: v.name.trim(), phone: v.phone.trim(), email: v.email?.trim() ?? '', company: v.company?.trim() ?? '', idType: v.idType ?? 'Aadhaar', idLast4: v.idLast4 ?? '', watchlist: false, visits: 0 }
      insert('visitors', visitor, { type: 'visitor', label: visitor.name })
    }
  }
  const now = nowIso()
  const watch = visitor.watchlist
  const host = d.employees.find((e) => e.id === v.hostId)!
  const me = getActor()
  const status: Visit['status'] = watch ? 'pending' : v.autoApprove || me.employeeId === v.hostId ? 'approved' : 'pending'
  const visit: Visit = { id: uid('vt'), createdAt: now, updatedAt: now, visitorId: visitor.id, hostId: v.hostId, purpose: v.purpose, date: v.date, start: v.start, end: v.end, zoneIds: v.zoneIds, status, escortId: v.escortId ?? null, passCode: `SPD-${Math.floor(100000 + Math.random() * 899999)}`, passSentVia: [], checkInAt: null, checkOutAt: null, vehiclePlate: v.vehiclePlate?.trim() || null }
  insert('visits', visit, { type: 'visit', label: `${visitor.name} → ${host.name}`, action: 'VISIT_REGISTERED' })
  patch('visitors', visitor.id, { visits: visitor.visits + 1 }, { type: 'visitor', silent: true })
  if (watch) notify({ title: 'Watchlist match', body: `${visitor.name} is on the watchlist: ${visitor.watchlistNote ?? ''}. Visit held for security approval.`, kind: 'security', href: `/visitors/${visit.id}`, forRoles: ['cso', 'security_supervisor', 'receptionist'] })
  else if (status === 'pending') notify({ title: 'Visitor waiting for your approval', body: `${visitor.name} (${visitor.company}) · ${v.date} ${v.start}`, kind: 'visitor', href: `/visitors/${visit.id}`, forRoles: ['employee', 'reporting_manager', 'department_head', 'institution_admin'] })
  return visit
})
function vlabel(v: Visit) {
  const d = db()
  return `${d.visitors.find((x) => x.id === v.visitorId)?.name ?? 'Visitor'} → ${d.employees.find((x) => x.id === v.hostId)?.name ?? ''}`
}
export const approveVisit = action('ops.approveVisit', function approveVisit(id: string) {
  const v = db().visits.find((x) => x.id === id)!
  const visitor = db().visitors.find((x) => x.id === v.visitorId)!
  if (visitor.watchlist && !['cso', 'security_supervisor'].includes(getActor().role)) throw new PermissionError('Watchlisted visitors can only be approved by Security (CSO or Security Supervisor)')
  return patch('visits', id, { status: 'approved' }, { type: 'visit', label: vlabel(v), action: 'VISIT_APPROVED' })
})
export const rejectVisit = action('ops.rejectVisit', function rejectVisit(id: string, reason: string) {
  if (!reason.trim()) throw new ValidationError('A reason is required')
  const v = db().visits.find((x) => x.id === id)!
  return patch('visits', id, { status: 'rejected' }, { type: 'visit', label: vlabel(v), action: 'VISIT_REJECTED', reason })
})
export const checkIn = action('ops.checkIn', function checkIn(id: string) {
  const v = db().visits.find((x) => x.id === id)!
  const ps = passStatus(v)
  if (v.status !== 'approved') throw new ValidationError(ps.label)
  if (!ps.valid) throw new ValidationError(ps.label)
  const host = db().employees.find((e) => e.id === v.hostId)!
  notify({ title: 'Your visitor has arrived', body: `${vlabel(v).split(' →')[0]} is at reception`, kind: 'visitor', href: `/visitors/${id}`, forRoles: 'all' })
  void host
  return patch('visits', id, { status: 'checked_in', checkInAt: nowIso() }, { type: 'visit', label: vlabel(v), action: 'VISIT_CHECK_IN' })
})
export const checkOut = action('ops.checkOut', function checkOut(id: string) {
  const v = db().visits.find((x) => x.id === id)!
  if (v.status !== 'checked_in') throw new ValidationError('Only checked-in visitors can be checked out')
  return patch('visits', id, { status: 'checked_out', checkOutAt: nowIso() }, { type: 'visit', label: vlabel(v), action: 'VISIT_CHECK_OUT' })
})
export const revokePass = action('ops.revokePass', function revokePass(id: string, reason: string) {
  if (!reason.trim()) throw new ValidationError('A reason is required')
  const v = db().visits.find((x) => x.id === id)!
  return patch('visits', id, { status: 'revoked' }, { type: 'visit', label: vlabel(v), action: 'VISIT_PASS_REVOKED', reason })
})
export const cancelVisit = action('ops.cancelVisit', function cancelVisit(id: string, reason: string) {
  const v = db().visits.find((x) => x.id === id)!
  return patch('visits', id, { status: 'cancelled' }, { type: 'visit', label: vlabel(v), action: 'VISIT_CANCELLED', reason })
})
export const sendPass = action('ops.sendPass', function sendPass(id: string, channels: ('sms' | 'email' | 'whatsapp')[]) {
  if (!channels.length) throw new ValidationError('Choose at least one channel')
  const v = db().visits.find((x) => x.id === id)!
  if (v.status !== 'approved' && v.status !== 'checked_in') throw new ValidationError('Approve the visit before sending the pass')
  return patch('visits', id, { passSentVia: [...new Set([...v.passSentVia, ...channels])] }, { type: 'visit', label: vlabel(v), action: 'VISIT_PASS_SENT' })
})
export const extendVisit = action('ops.extendVisit', function extendVisit(id: string, end: string) {
  const v = db().visits.find((x) => x.id === id)!
  if (end <= v.start) throw new ValidationError('New end time must be after the start')
  return patch('visits', id, { end }, { type: 'visit', label: vlabel(v), action: 'VISIT_EXTENDED' })
})
export const updateVisit = action('ops.updateVisit', function updateVisit(id: string, changes: Partial<Visit>) {
  const v = db().visits.find((x) => x.id === id)!
  return patch('visits', id, changes, { type: 'visit', label: vlabel(v) })
})
export const setWatchlist = action('ops.setWatchlist', function setWatchlist(visitorId: string, on: boolean, note: string) {
  if (on && !note.trim()) throw new ValidationError('Record why this visitor is on the watchlist')
  const out = patch('visitors', visitorId, { watchlist: on, watchlistNote: on ? note : undefined }, { type: 'visitor', action: on ? 'WATCHLIST_ADD' : 'WATCHLIST_REMOVE', reason: note })
  if (on) {
    db().visits.filter((v) => v.visitorId === visitorId && ['approved', 'pending'].includes(v.status)).forEach((v) => patch('visits', v.id, { status: 'pending' }, { type: 'visit', label: vlabel(v), action: 'VISIT_HELD_WATCHLIST' }))
  }
  return out
})
export const updateVisitor = action('ops.updateVisitor', function updateVisitor(id: string, v: Partial<Visitor>) {
  return patch('visitors', id, v, { type: 'visitor' })
})
export const deleteVisitor = action('ops.deleteVisitor', function deleteVisitor(id: string, reason: string) {
  return softDelete('visitors', id, reason, 'visitor')
})
export const reportVisitorViolation = action('ops.reportVisitorViolation', function reportVisitorViolation(visitId: string, zoneName: string) {
  const v = db().visits.find((x) => x.id === visitId)!
  return raiseIncident({ title: `Visitor outside approved area · ${zoneName}`, description: `${vlabel(v)} detected in ${zoneName}, which is not on the pass.`, type: 'visitor_violation', severity: 'medium', zoneId: null, cameraId: null, personIds: [v.hostId], source: 'Face camera' })
})

// ================= emergency =================
export const startEmergency = action('ops.startEmergency', function startEmergency(v: { kind: Emergency['kind']; title: string; scope: string; musterPoints: string[] }, typed: string) {
  if (typed !== 'EVACUATE') throw new ValidationError('Type EVACUATE to confirm')
  const d = db()
  if (d.emergencies.some((e) => e.status === 'active' && !e.deletedAt)) throw new ValidationError('An emergency is already active. Close it before starting another.')
  const me = getActor()
  const now = nowIso()
  const onSite = d.presence.filter((p) => !p.deletedAt).length
  const e: Emergency = { id: uid('emg'), createdAt: now, updatedAt: now, kind: v.kind, title: v.title, status: 'active', scope: v.scope, startedAt: now, startedBy: me.name, closedAt: null, closeNote: null, safe: {}, overrides: [], notified: onSite, musterPoints: v.musterPoints }
  insert('emergencies', e, { type: 'emergency', label: e.title, action: 'EVACUATION_STARTED' })
  // life safety first: unlock egress doors (BR-010)
  const egress = d.accessPoints.filter((a) => !a.deletedAt && (a.kind === 'door' || a.kind === 'turnstile') && (v.scope === 'All buildings' || d.zones.find((z) => z.id === a.zoneId)?.building === v.scope))
  const overrides = egress.map((a) => ({ accessPointId: a.id, mode: 'unlocked' as const, at: now, by: 'Emergency policy' }))
  egress.forEach((a) => patch('accessPoints', a.id, { mode: 'unlocked' }, { type: 'access_point', silent: true }))
  patch('emergencies', e.id, { overrides }, { type: 'emergency', label: e.title, action: 'EGRESS_UNLOCKED', reason: `${overrides.length} egress doors unlocked by emergency policy` })
  notify({ title: `EVACUATE — ${v.title}`, body: `Proceed to ${v.musterPoints.join(' or ')}. ${onSite} people notified.`, kind: 'emergency', href: `/emergency/${e.id}`, forRoles: 'all' })
  return e
})
export const markSafe = action('ops.markSafe', function markSafe(emergencyId: string, ids: string[], point: string) {
  const e = db().emergencies.find((x) => x.id === emergencyId)!
  const me = getActor()
  const safe = { ...e.safe }
  ids.forEach((id) => { safe[id] = { at: nowIso(), point, by: me.name } })
  return patch('emergencies', emergencyId, { safe }, { type: 'emergency', label: e.title, action: 'MUSTER_CHECK_IN', reason: `${ids.length} marked safe at ${point}` })
})
export const unmarkSafe = action('ops.unmarkSafe', function unmarkSafe(emergencyId: string, id: string) {
  const e = db().emergencies.find((x) => x.id === emergencyId)!
  const safe = { ...e.safe }
  delete safe[id]
  return patch('emergencies', emergencyId, { safe }, { type: 'emergency', label: e.title, action: 'MUSTER_UNDO' })
})
export const overrideDoor = action('ops.overrideDoor', function overrideDoor(emergencyId: string, accessPointId: string, mode: 'unlocked' | 'locked') {
  const e = db().emergencies.find((x) => x.id === emergencyId)!
  patch('accessPoints', accessPointId, { mode }, { type: 'access_point', action: mode === 'unlocked' ? 'DOOR_UNLOCK_OVERRIDE' : 'DOOR_LOCK_OVERRIDE', reason: `Emergency: ${e.title}` })
  return patch('emergencies', emergencyId, { overrides: [...e.overrides.filter((o) => o.accessPointId !== accessPointId), { accessPointId, mode, at: nowIso(), by: getActor().name }] }, { type: 'emergency', silent: true })
})
export const resendAlert = action('ops.resendAlert', function resendAlert(emergencyId: string, message: string) {
  const e = db().emergencies.find((x) => x.id === emergencyId)!
  notify({ title: `Emergency update — ${e.title}`, body: message, kind: 'emergency', href: `/emergency/${e.id}`, forRoles: 'all' })
  recordAudit({ action: 'EMERGENCY_BROADCAST', entity: { type: 'emergency', id: e.id, label: e.title }, reason: message })
})
export const closeEmergency = action('ops.closeEmergency', function closeEmergency(id: string, note: string) {
  if (!note.trim()) throw new ValidationError('Add a closing summary')
  const e = db().emergencies.find((x) => x.id === id)!
  e.overrides.forEach((o) => patch('accessPoints', o.accessPointId, { mode: 'normal' }, { type: 'access_point', silent: true }))
  return patch('emergencies', id, { status: 'closed', closedAt: nowIso(), closeNote: note }, { type: 'emergency', label: e.title, action: 'EVACUATION_CLOSED', reason: note })
})

// ================= digital access =================
export const createChallenge = action('ops.createChallenge', function createChallenge(workstationId: string, targetId: string | null = null): Challenge {
  const now = nowIso()
  const w = db().workstations.find((x) => x.id === workstationId)
  if (!w) throw new ValidationError('Unknown workstation')
  if (targetId && !db().employees.some((e) => e.id === targetId && !e.deletedAt)) throw new ValidationError('No such user')
  const c: Challenge = { id: uid('chl'), createdAt: now, updatedAt: now, workstationId, targetId, personId: null, status: 'pending', approvedAt: null, deviceId: null }
  return insert('challenges', c, { type: 'challenge', label: `Sign-in challenge · ${w.name}`, action: 'WORKSTATION_CHALLENGE' })
})
export const approveChallenge = action('ops.approveChallenge', function approveChallenge(id: string, personId: string) {
  const d = db()
  const c = d.challenges.find((x) => x.id === id)
  if (!c) throw new ValidationError('This sign-in request no longer exists')
  if (c.status !== 'pending') throw new ValidationError(`This challenge is ${c.status}`)
  if (Date.now() - new Date(c.createdAt).getTime() > 3 * 60_000) { patch('challenges', id, { status: 'expired' }, { type: 'challenge', silent: true }); throw new ValidationError('This sign-in request expired') }
  if (c.targetId && c.targetId !== personId) throw new PermissionError('This sign-in was requested for someone else')
  const e = d.employees.find((x) => x.id === personId)
  if (!e) throw new ValidationError('Unknown user')
  if (e.status !== 'active') throw new ValidationError(`${e.name} is ${e.status}`)
  const ctxDev = getRequestContext()?.appDeviceId
  const dev = d.devices.find((x) => x.userId === personId && x.kind === 'phone' && x.status === 'active' && (!ctxDev || x.id === ctxDev))
  if (!dev) throw new ValidationError('No active bound phone for this person')
  const w = d.workstations.find((x) => x.id === c.workstationId)!
  patch('challenges', id, { status: 'approved', personId, approvedAt: nowIso(), deviceId: dev.id }, { type: 'challenge', label: `Sign-in · ${w.name}`, action: 'WORKSTATION_CHALLENGE_APPROVED' })
  patch('workstations', w.id, { status: 'in_use', currentUserId: personId, sessionStartedAt: nowIso() }, { type: 'workstation', label: w.name, action: 'WORKSTATION_SIGN_IN' })
  const now = nowIso()
  insert('sessions', { id: uid('ses'), createdAt: now, updatedAt: now, userId: personId, channel: 'workstation', deviceId: dev.id, ip: `10.20.${Math.floor(Math.random() * 9)}.${Math.floor(Math.random() * 240) + 10}`, geo: { city: 'Kolkata', region: 'HQ Campus LAN', country: 'IN', asn: 'Private network', lat: 22.5, lng: 88.4 }, userAgent: `SecuredPD Agent/1.8.2 (${w.os})`, startedAt: now, lastActivity: now, endedAt: null, endReason: null, endedBy: null }, { type: 'session', label: `${e.name} · ${w.name}`, action: 'SESSION_START' })
  return w
})
export const denyChallenge = action('ops.denyChallenge', function denyChallenge(id: string) {
  return patch('challenges', id, { status: 'denied' }, { type: 'challenge', label: 'Sign-in challenge', action: 'WORKSTATION_CHALLENGE_DENIED' })
})
export const passwordSignIn = action('ops.passwordSignIn', function passwordSignIn(workstationId: string) {
  const w = db().workstations.find((x) => x.id === workstationId)!
  if (w.policy === 'mobile_required' || db().settings.security.mobileRequiredForWorkstations) {
    recordAudit({ action: 'PASSWORD_ONLY_SIGN_IN_BLOCKED', entity: { type: 'workstation', id: w.id, label: w.name }, result: 'denied' })
    throw new PermissionError('Password-only sign-in is blocked on this workstation (BR-002). Approve the sign-in on your bound phone.')
  }
  return w
})
export const lockWorkstation = action('ops.lockWorkstation', function lockWorkstation(id: string, reason: string) {
  const w = db().workstations.find((x) => x.id === id)!
  db().sessions.filter((s) => s.userId === w.currentUserId && s.channel === 'workstation' && !s.endedAt).forEach((s) => patch('sessions', s.id, { endedAt: nowIso(), endReason: reason, endedBy: getActor().name }, { type: 'session', silent: true }))
  return patch('workstations', id, { status: 'locked', currentUserId: null, sessionStartedAt: null }, { type: 'workstation', label: w.name, action: 'WORKSTATION_LOCK', reason })
})
export const setWorkstationPolicy = action('ops.setWorkstationPolicy', function setWorkstationPolicy(id: string, policy: Workstation['policy'], reason: string) {
  return patch('workstations', id, { policy }, { type: 'workstation', action: 'WORKSTATION_POLICY', reason })
})
export const createWorkstation = action('ops.createWorkstation', function createWorkstation(v: Omit<Workstation, 'id' | 'createdAt' | 'updatedAt' | 'status' | 'currentUserId' | 'sessionStartedAt'>) {
  if (db().workstations.some((w) => !w.deletedAt && w.hostname === v.hostname)) throw new ValidationError('That hostname is already registered')
  const now = nowIso()
  const w: Workstation = { ...v, id: uid('ws'), createdAt: now, updatedAt: now, status: 'locked', currentUserId: null, sessionStartedAt: null }
  return insert('workstations', w, { type: 'workstation', label: w.name })
})
export const deleteWorkstation = action('ops.deleteWorkstation', function deleteWorkstation(id: string, reason: string) {
  return softDelete('workstations', id, reason, 'workstation')
})

// ================= reports =================
export const REPORT_TYPES = [
  { type: 'access', name: 'Access decisions', description: 'Gate and door decisions with reasons, by zone and time' },
  { type: 'vehicles', name: 'Vehicle entries', description: 'ALPR reads, occupants, manual decisions and parking' },
  { type: 'incidents', name: 'Incident summary', description: 'Incidents by type, severity, status and response time' },
  { type: 'visitors', name: 'Visitor register', description: 'Visits, hosts, check-in/out times and passes' },
  { type: 'logins', name: 'Login activity', description: 'Sign-ins with IP, location, device, method and result' },
  { type: 'devices', name: 'Device inventory', description: 'Phones and workstations per user with attestation and MDM' },
  { type: 'audit', name: 'Audit trail', description: 'Who did what, where and when, including deletions' },
  { type: 'presence', name: 'Occupancy', description: 'People present by zone and department' },
  { type: 'emergency', name: 'Evacuation report', description: 'Muster results and timings for each emergency' },
  { type: 'patterns', name: 'Repeated violations & patterns', description: 'Repeat tailgating and restricted-zone entries, refused taps, off-hours access, held vehicles, returning unknown people' },
] as const

export function buildReport(type: string, filters: { from?: string; to?: string; q?: string }): Record<string, unknown>[] {
  const d = db() as DBState
  const inRange = (iso: string) => (!filters.from || iso >= filters.from) && (!filters.to || iso <= filters.to + 'T23:59:59')
  const name = (id: string | null) => d.employees.find((e) => e.id === id)?.name ?? ''
  const match = (s: string) => !filters.q || s.toLowerCase().includes(filters.q.toLowerCase())
  switch (type) {
    case 'vehicles': return d.vehicleSessions.filter((s) => inRange(s.at) && match(s.plate)).map((s) => ({ time: s.at, plate: s.plate, plateConfidence: s.plateConfidence.toFixed(2), occupants: s.occupants.length, status: s.status, reasons: s.reasons.join('; '), decidedBy: s.decidedBy, bay: s.bayId }))
    case 'incidents': return d.incidents.filter((i) => !i.deletedAt && inRange(i.createdAt) && match(i.title)).map((i) => ({ number: i.number, title: i.title, type: i.type, severity: i.severity, status: i.status, raised: i.createdAt, assignee: name(i.assigneeId), escalationLevel: i.escalationLevel }))
    case 'visitors': return d.visits.filter((v) => !v.deletedAt && match(d.visitors.find((x) => x.id === v.visitorId)?.name ?? '')).map((v) => ({ date: v.date, visitor: d.visitors.find((x) => x.id === v.visitorId)?.name, company: d.visitors.find((x) => x.id === v.visitorId)?.company, host: name(v.hostId), purpose: v.purpose, window: `${v.start}-${v.end}`, status: v.status, checkIn: v.checkInAt, checkOut: v.checkOutAt }))
    case 'logins': return d.logins.filter((l) => inRange(l.at) && match(l.username)).map((l) => ({ time: l.at, user: l.username, result: l.result, method: l.method, channel: l.channel, ip: l.ip, city: l.geo.city, country: l.geo.country, device: l.deviceLabel, risk: l.risk.join(';') }))
    case 'devices': return d.devices.filter((x) => !x.deletedAt && match(name(x.userId))).map((x) => ({ user: name(x.userId), kind: x.kind, model: x.model, os: x.os, app: x.appVersion, mdmSerial: x.mdmSerial, imei: x.imei, attestation: x.attestation, rooted: x.rooted, status: x.status, lastSeen: x.lastSeen, lastIp: x.lastIp }))
    case 'audit': return d.audit.filter((a) => inRange(a.at) && match(`${a.actor.name} ${a.entity.label} ${a.action}`)).map((a) => ({ seq: a.seq, time: a.at, actor: a.actor.name, role: a.actor.role, action: a.action, entity: `${a.entity.type}:${a.entity.label}`, reason: a.reason, ip: a.ip, device: a.deviceLabel, site: a.site, hash: a.hash.slice(0, 16) }))
    case 'presence': return d.zones.filter((z) => !z.deletedAt).map((z) => ({ zone: z.name, building: z.building, floor: z.floor, classification: z.classification, present: d.presence.filter((p) => p.zoneId === z.id).length, capacity: z.capacity }))
    case 'emergency': return d.emergencies.filter((e) => inRange(e.startedAt) && match(e.title)).map((e) => ({ title: e.title, kind: e.kind, scope: e.scope, started: e.startedAt, closed: e.closedAt, minutesOpen: e.closedAt ? Math.round((Date.parse(e.closedAt) - Date.parse(e.startedAt)) / 60000) : null, notified: e.notified, markedSafe: Object.keys(e.safe).length, notAccounted: Math.max(0, e.notified - Object.keys(e.safe).length), doorsOverridden: e.overrides.length, summary: e.closeNote }))
    case 'patterns': return detectPatterns(d).filter((f) => inRange(f.lastAt) && match(`${f.title} ${f.subject.label}`)).map((f) => ({ severity: f.severity, pattern: PATTERN_LABEL[f.kind], subject: f.subject.label, count: f.count, first: f.firstAt, last: f.lastAt, finding: f.title, detail: f.detail, evidence: f.evidence.slice(0, 5).map((e) => e.label).join(' | ') }))
    default: return accessRows(d).filter((r) => inRange(r.time) && match(`${r.person} ${r.point}`))
  }
}
export const saveReportRun = action('ops.saveReportRun', function saveReportRun(type: string, name: string, filters: Record<string, string>, rows: number, format: 'csv' | 'pdf') {
  const now = nowIso()
  const r: ReportRun = { id: uid('rr'), createdAt: now, updatedAt: now, type, name, filters, rows, format, by: getActor().name }
  return insert('reportRuns', r, { type: 'report', label: name, action: 'REPORT_GENERATED' })
})
export const createSchedule = action('ops.createSchedule', function createSchedule(v: Omit<ReportSchedule, 'id' | 'createdAt' | 'updatedAt' | 'active'>) {
  if (!v.recipients.length) throw new ValidationError('Add at least one recipient email')
  const bad = v.recipients.find((r) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r))
  if (bad) throw new ValidationError(`${bad} is not a valid email`)
  const now = nowIso()
  const s: ReportSchedule = { ...v, id: uid('rs'), createdAt: now, updatedAt: now, active: true }
  return insert('reportSchedules', s, { type: 'report_schedule', label: s.name })
})
export const updateReportSchedule = action('ops.updateReportSchedule', function updateReportSchedule(id: string, v: Partial<ReportSchedule>) {
  return patch('reportSchedules', id, v, { type: 'report_schedule' })
})
export const deleteReportSchedule = action('ops.deleteReportSchedule', function deleteReportSchedule(id: string, reason: string) {
  return softDelete('reportSchedules', id, reason, 'report_schedule')
})

// ================= settings =================
export const updateSettings = action('ops.updateSettings', function updateSettings<K extends keyof Settings>(section: K, value: Settings[K], label: string) {
  const s = useStore.getState()
  const before = s.db!.settings[section]
  useStore.setState({ db: { ...s.db!, settings: { ...s.db!.settings, [section]: value } } })
  recordAudit({ action: 'SETTINGS_UPDATE', entity: { type: 'settings', id: String(section), label }, changes: [{ field: String(section), before, after: value }] })
})
export const testIntegration = action('ops.testIntegration', async function testIntegration(kind: string): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  await new Promise((r) => setTimeout(r, 900))
  const integ = db().settings.integrations.find((i) => i.kind === kind)!
  const ok = integ.enabled && kind !== 'vms'
  const res = { ok, latencyMs: Math.floor(40 + Math.random() * 180), message: !integ.enabled ? 'Integration is disabled' : ok ? `Connected to ${integ.name}` : 'TLS handshake failed: certificate expired on vms01.hq.local (renew the VMS certificate)' }
  recordAudit({ action: 'INTEGRATION_TEST', entity: { type: 'integration', id: kind, label: integ.name }, result: ok ? 'success' : 'failed', reason: res.message })
  const list = db().settings.integrations.map((i) => (i.kind === kind ? { ...i, status: (ok ? 'connected' : !i.enabled ? 'disabled' : 'error') as typeof i.status, lastSync: ok ? nowIso() : i.lastSync } : i))
  const s = useStore.getState()
  useStore.setState({ db: { ...s.db!, settings: { ...s.db!.settings, integrations: list } } })
  return res
})
export const syncIntegration = action('ops.syncIntegration', async function syncIntegration(kind: string) {
  await new Promise((r) => setTimeout(r, 1200))
  const integ = db().settings.integrations.find((i) => i.kind === kind)!
  if (!integ.enabled) throw new ValidationError('Enable the integration first')
  if (integ.status === 'error') throw new ValidationError('Fix the connection error before syncing')
  const counts: Record<string, string> = { hrms: '120 employees checked · 2 updated · 0 leavers', entra: '14 groups · 120 users matched', mdm: '121 devices · 4 non-compliant', siem: 'Event stream healthy · lag 0.8 s', ldap: 'Directory synced' }
  const list = db().settings.integrations.map((i) => (i.kind === kind ? { ...i, lastSync: nowIso() } : i))
  const s = useStore.getState()
  useStore.setState({ db: { ...s.db!, settings: { ...s.db!.settings, integrations: list } } })
  recordAudit({ action: 'INTEGRATION_SYNC', entity: { type: 'integration', id: kind, label: integ.name }, reason: counts[kind] ?? 'Synced' })
  return counts[kind] ?? 'Synced'
})
export const createApiKey = action('ops.createApiKey', function createApiKey(name: string, scopes: string[], accessPointId?: string) {
  if (!scopes.length) throw new ValidationError('Choose at least one scope')
  const now = nowIso()
  const secret = `spd_live_${Array.from(crypto.getRandomValues(new Uint8Array(18))).map((b) => b.toString(16).padStart(2, '0')).join('')}`
  const k: ApiKey = { id: uid('key'), createdAt: now, updatedAt: now, name, prefix: secret.slice(0, 13), scopes, lastUsed: null, status: 'active', ...(accessPointId ? { accessPointId: String(accessPointId) } : {}) }
  insert('apiKeys', k, { type: 'api_key', label: name, action: 'API_KEY_CREATED' })
  return { key: k, secret }
})
export const revokeApiKey = action('ops.revokeApiKey', function revokeApiKey(id: string, reason: string) {
  return patch('apiKeys', id, { status: 'revoked' }, { type: 'api_key', action: 'API_KEY_REVOKED', reason })
})

// ---------- Datasent vault (server/datasent.ts) ----------
/** Vault activity in the audit trail: encode, fingerprint checks, authorised restores. */
export const vaultEvent = action('ops.vaultEvent', function vaultEvent(v: { action: 'VAULT_ENCODE' | 'VAULT_VERIFY' | 'VAULT_RESTORE'; id: string; label: string; reason: string; ok?: boolean }) {
  recordAudit({ action: v.action, entity: { type: 'vault', id: v.id, label: v.label }, reason: v.reason, sensitive: v.action === 'VAULT_RESTORE', result: v.ok === false ? 'failed' : 'success' })
  return true
})
/** Datasent's anomaly signal flagged the newest window of access activity. */
export const vaultAnomaly = action('ops.vaultAnomaly', function vaultAnomaly(v: { z: number; vaultId: string; provider: string }) {
  raiseIncident({ title: 'Unusual access activity in the last 5 minutes', description: `Datasent Polygen anomaly signal (sigma_r) is ${v.z}σ above the last 24 hours for doors, face checks, gate and sign-ins${v.provider === 'stand-in' ? ' (local stand-in: no Datasent license yet)' : ''}. Vault entry ${v.vaultId}.`, type: 'other', severity: v.z >= 5 ? 'high' : 'medium', zoneId: null, cameraId: null, personIds: [], source: 'Datasent anomaly' })
  return true
})
