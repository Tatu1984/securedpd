import { action } from '../data/action'
import { db, getActor, getRequestContext, insert, nowIso, patch, recordAudit, uid, ValidationError, PermissionError, type AuditInput } from '../data/store'
import type { Geo, Workstation } from '../data/types'
import { evaluateAccess } from './access'
import { stepInside } from '../data/geometry'

// UI events the browser may log (exports, sensitive views, app events). Anything else is refused.
const CLIENT_LOGGABLE = /^(EXPORT|VIEW_SENSITIVE|IP_BLOCKED|SSO_APP_(CONNECTED|DISCONNECTED)|REPORT_SENT|APP_SIGN_OUT|FACE_VERIFY_(MATCH|NO_MATCH|MANUAL_REVIEW))$/
export const auditLog = action('audit.log', function auditLog(input: AuditInput) {
  if (!CLIENT_LOGGABLE.test(input.action)) throw new PermissionError(`“${input.action}” cannot be logged from the browser`)
  recordAudit({ ...input, result: input.result ?? 'success' })
  return true
})

export const markNotificationRead = action('notifications.markRead', function markNotificationRead(ids: string[]) {
  ids.forEach((id) => patch('notifications', id, { read: true }, { type: 'notification', silent: true }))
  return ids.length
})

export const updateWorkstation = action('digital.updateWorkstation', function updateWorkstation(id: string, v: Partial<Workstation>) {
  const allowed: (keyof Workstation)[] = ['name', 'hostname', 'os', 'departmentId', 'location', 'policy']
  const clean = Object.fromEntries(Object.entries(v).filter(([k]) => allowed.includes(k as keyof Workstation))) as Partial<Workstation>
  return patch('workstations', id, clean, { type: 'workstation' })
})

/** A phone tapped at a door: the server decides (BR-001/BR-011), records the decision and updates presence. */
export const tapAccess = action('access.tap', function tapAccess(personId: string, accessPointId: string) {
  const d = db()
  const ap = d.accessPoints.find((a) => a.id === accessPointId)
  if (!ap) throw new ValidationError('Unknown access point')
  const z = d.zones.find((x) => x.id === ap.zoneId)
  const dec = evaluateAccess(personId, ap.zoneId)
  const ap2 = ap.mode === 'locked' ? { allow: false, reason: 'Door is locked by Security' } : ap.mode === 'unlocked' ? { allow: true, reason: 'Door held unlocked' } : dec
  recordAudit({ action: ap2.allow ? 'ACCESS_GRANTED' : 'ACCESS_DENIED', entity: { type: 'access_point', id: ap.id, label: ap.name }, reason: ap2.reason, result: ap2.allow ? 'success' : 'denied' })
  if (ap2.allow) {
    const p = d.presence.find((x) => x.personId === personId)
    // Just inside the door that was tapped: the most exact position the system ever has.
    const spot = ap.pos && z?.shape?.length ? stepInside(ap.pos, z.shape, 1.2) : null
    const pos = spot ? { x: spot[0], y: spot[1], accuracy: 0.8 } : { x: undefined, y: undefined, accuracy: undefined }
    if (p) patch('presence', p.id, { zoneId: ap.zoneId, at: nowIso(), confidence: 'confirmed', source: 'Access point', ...pos }, { type: 'presence', silent: true })
    else {
      const now = nowIso()
      insert('presence', { id: uid('pr'), createdAt: now, updatedAt: now, personId, visitId: null, zoneId: ap.zoneId, at: now, confidence: 'confirmed', source: 'Access point', ...pos }, { type: 'presence', label: `Entered ${z?.name}`, action: 'PRESENCE' })
    }
  }
  return { allow: ap2.allow, reason: ap2.reason, zone: z?.name ?? '' }
})

function requestGeo(): Geo {
  const ctx = getRequestContext()
  const city = ctx?.geo.city ?? 'Unknown'
  return { city, region: city === 'Local network' ? 'Campus LAN / this computer' : 'Unknown', country: ctx?.geo.country ?? '—', asn: city === 'Local network' ? 'Private network' : 'Unknown', lat: 22.57, lng: 88.36 }
}

/** Creates a server session and a login record with the real client IP and device. */
export const authLogin = action('auth.login', function authLogin() {
  const a = getActor()
  const ctx = getRequestContext()
  const now = nowIso()
  const sid = uid('ses')
  const geo = requestGeo()
  insert('sessions', { id: sid, createdAt: now, updatedAt: now, userId: a.employeeId, channel: 'web', deviceId: a.device.id, ip: a.ip, geo, userAgent: ctx?.deviceLabel ?? 'Browser', startedAt: now, lastActivity: now, endedAt: null, endReason: null, endedBy: null }, { type: 'session', label: `${a.name} signed in`, action: 'LOGIN' })
  insert('logins', { id: uid('lg'), createdAt: now, updatedAt: now, userId: a.employeeId, username: `${a.name.toLowerCase().replace(' ', '.')}@hqcampus.in`, at: now, result: 'success', reason: null, method: 'passkey', channel: 'web', ip: a.ip, geo, userAgent: ctx?.deviceLabel ?? 'Browser', deviceId: a.device.id, deviceLabel: a.device.label, risk: [] }, { type: 'login', label: `${a.name} signed in from ${a.ip}`, action: 'LOGIN_RECORDED' })
  return sid
})

export const authLogout = action('auth.logout', function authLogout(sessionId: string) {
  const s = db().sessions.find((x) => x.id === sessionId)
  if (s && !s.endedAt) patch('sessions', sessionId, { endedAt: nowIso(), endReason: 'Signed out', endedBy: getActor().name }, { type: 'session', label: `${getActor().name} signed out`, action: 'LOGOUT' })
  return true
})
