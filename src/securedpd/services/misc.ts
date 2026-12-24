import { action } from '../data/action'
import { regionInfo } from '../data/locale'
import { db, getActor, getRequestContext, insert, nowIso, patch, recordAudit, uid, ValidationError, PermissionError, type AuditInput } from '../data/store'
import type { Geo, LoginEvent, Workstation } from '../data/types'
import { evaluateAccess } from './access'
import { raiseIncident } from './incidents'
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
  // At a reader (door station / controller) the actor is the device, so the record names who tapped.
  const who = getActor().employeeId === personId ? null : d.employees.find((x) => x.id === personId)?.name ?? 'Unknown credential'
  recordAudit({ action: ap2.allow ? 'ACCESS_GRANTED' : 'ACCESS_DENIED', entity: { type: 'access_point', id: ap.id, label: ap.name }, reason: who ? `${who}: ${ap2.reason}` : ap2.reason, result: ap2.allow ? 'success' : 'denied', subject: { id: personId, name: d.employees.find((x) => x.id === personId)?.name ?? 'Unknown credential' } })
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

/**
 * Taps a door controller decided on its own while the network was down (PLT-005), sent when it reconnects, in
 * the order they happened. Each is recorded once (the route drops repeats by event id); an allowed tap updates
 * presence unless a newer sighting already exists.
 */
/** How old an offline tap may be: the cache is valid 8 h, plus slack for a long outage before sync. */
const OFFLINE_MAX_AGE_MS = 24 * 3600_000
const CLOCK_SKEW_MS = 5 * 60_000

export const offlineTaps = action('access.offlineTaps', function offlineTaps(accessPointId: string, events: { eventId: string; personId: string; at: string; allow: boolean; reason: string }[]) {
  const d = db()
  const ap = d.accessPoints.find((a) => a.id === accessPointId)
  if (!ap) throw new ValidationError('Unknown access point')
  const z = d.zones.find((x) => x.id === ap.zoneId)
  const sorted = [...events].sort((a, b) => a.at.localeCompare(b.at))
  const now = Date.now()
  // The door really opened (or stayed shut), so every tap is recorded as the device decided. But the device is
  // not trusted: each "allowed" tap is checked against the rules, and any that the rules would have refused, or
  // with an impossible time, is flagged for Security instead of silently accepted.
  const flagged: { name: string; personId: string; why: string }[] = []
  for (const e of sorted) {
    const name = d.employees.find((x) => x.id === e.personId)?.name ?? 'Unknown credential'
    const t = new Date(e.at).getTime()
    let why: string | null = null
    if (t > now + CLOCK_SKEW_MS) why = 'time is in the future'
    else if (t < now - OFFLINE_MAX_AGE_MS) why = 'older than the offline cache allows'
    else if (e.allow) {
      const rule = evaluateAccess(e.personId, ap.zoneId, new Date(t))
      if (!rule.allow) why = `the rules now refuse it (${rule.reason})`
    }
    if (why && e.allow) flagged.push({ name, personId: e.personId, why })
    recordAudit({ action: e.allow ? 'ACCESS_GRANTED' : 'ACCESS_DENIED', entity: { type: 'access_point', id: ap.id, label: ap.name }, reason: `${name}: ${e.reason} · decided offline by the door controller at ${new Date(e.at).toLocaleString(regionInfo().locale, { timeZone: regionInfo().tz })} (event ${e.eventId.slice(0, 8)})${why ? ` · FLAGGED: ${why}` : ''}`, result: e.allow ? 'success' : 'denied', subject: { id: e.personId, name }, occurredAt: e.at })
    if (!e.allow || why) continue
    const p = db().presence.find((x) => x.personId === e.personId)
    if (p && p.at > e.at) continue
    const spot = ap.pos && z?.shape?.length ? stepInside(ap.pos, z.shape, 1.2) : null
    const pos = spot ? { x: spot[0], y: spot[1], accuracy: 0.8 } : { x: undefined, y: undefined, accuracy: undefined }
    if (p) patch('presence', p.id, { zoneId: ap.zoneId, at: e.at, confidence: 'confirmed', source: 'Access point (offline)', ...pos }, { type: 'presence', silent: true })
    else insert('presence', { id: uid('pr'), createdAt: e.at, updatedAt: e.at, personId: e.personId, visitId: null, zoneId: ap.zoneId, at: e.at, confidence: 'confirmed', source: 'Access point (offline)', ...pos }, { type: 'presence', label: `Entered ${z?.name}`, action: 'PRESENCE' })
  }
  let incident: string | null = null
  if (flagged.length) {
    const list = flagged.slice(0, 10).map((f) => `${f.name}: ${f.why}`).join('; ')
    incident = raiseIncident({ title: `Offline door decisions to check · ${ap.name}`, description: `${flagged.length} tap${flagged.length === 1 ? '' : 's'} opened ${ap.name} while it was offline that the current rules do not support. This can be a permission changed during the outage, or a tampered door controller. ${list}${flagged.length > 10 ? ' …' : ''}`, type: 'restricted_zone', severity: z?.classification === 'high_security' ? 'critical' : 'high', zoneId: ap.zoneId, cameraId: ap.cameraId ?? null, personIds: [...new Set(flagged.map((f) => f.personId).filter((id) => d.employees.some((x) => x.id === id)))], source: 'Door controller (offline sync)' }).id
  }
  return { recorded: sorted.length, flagged: flagged.length, incident }
})

function requestGeo(): Geo {
  const ctx = getRequestContext()
  const city = ctx?.geo.city ?? 'Unknown'
  return { city, region: city === 'Local network' ? 'Campus LAN / this computer' : 'Unknown', country: ctx?.geo.country ?? '—', asn: city === 'Local network' ? 'Private network' : 'Unknown', lat: 22.57, lng: 88.36 }
}

/** Creates a server session and a login record with the real client IP and device. */
export const authLogin = action('auth.login', function authLogin(method: LoginEvent['method'] = 'passkey', approvedOnDeviceId: string | null = null) {
  const a = getActor()
  const ctx = getRequestContext()
  const now = nowIso()
  const sid = uid('ses')
  const geo = requestGeo()
  const email = db().employees.find((e) => e.id === a.employeeId)?.email ?? a.name
  insert('sessions', { id: sid, createdAt: now, updatedAt: now, userId: a.employeeId, channel: 'web', deviceId: a.device.id, ip: a.ip, geo, userAgent: ctx?.deviceLabel ?? 'Browser', startedAt: now, lastActivity: now, endedAt: null, endReason: null, endedBy: null }, { type: 'session', label: `${a.name} signed in`, action: 'LOGIN' })
  insert('logins', { id: uid('lg'), createdAt: now, updatedAt: now, userId: a.employeeId, username: email, at: now, result: 'success', reason: approvedOnDeviceId ? `Approved on bound phone ${approvedOnDeviceId}` : method === 'passkey' ? 'Demo persona sign-in' : null, method, channel: 'web', ip: a.ip, geo, userAgent: ctx?.deviceLabel ?? 'Browser', deviceId: a.device.id, deviceLabel: a.device.label, risk: [] }, { type: 'login', label: `${a.name} signed in from ${a.ip}`, action: 'LOGIN_RECORDED' })
  return sid
})

/** Every failed or refused sign-in is recorded too (AUD-001). */
export const authLoginFailed = action('auth.loginFailed', function authLoginFailed(username: string, userId: string | null, reason: string, method: LoginEvent['method'] = 'mobile_approval') {
  const ctx = getRequestContext()
  const now = nowIso()
  const rec: LoginEvent = { id: uid('lg'), createdAt: now, updatedAt: now, userId, username: username.slice(0, 120), at: now, result: 'failed', reason, method, channel: 'web', ip: ctx?.ip ?? '', geo: requestGeo(), userAgent: ctx?.deviceLabel ?? 'Browser', deviceId: null, deviceLabel: ctx?.deviceLabel ?? 'Browser', risk: reason.includes('push-fatigue') ? ['repeated_failures'] : [] }
  insert('logins', rec, { type: 'login', label: `Failed sign-in ${rec.username}`, action: 'LOGIN_FAILED', reason })
  if (reason.includes('push-fatigue') && userId) {
    insert('risks', { id: uid('risk'), createdAt: now, updatedAt: now, userId, kind: 'repeated_failures', at: now, detail: `Wrong number picked on the phone for a sign-in from ${rec.ip}. Someone may be trying to get the user to approve blindly.`, severity: 'high', status: 'open', ip: rec.ip }, { type: 'risk_detection', label: 'Number-matching failure', action: 'RISK_DETECTED' })
  }
  return true
})

/** The phone's answer to a sign-in request, recorded against the phone's owner. */
export const authPhoneDecision = action('auth.phoneDecision', function authPhoneDecision(approved: boolean, fromIp: string, fromDevice: string, reason: string) {
  const a = getActor()
  recordAudit({ action: approved ? 'LOGIN_APPROVED_ON_PHONE' : 'LOGIN_DENIED_ON_PHONE', entity: { type: 'employee', id: a.employeeId, label: a.name }, reason: `${reason} · request from ${fromIp} (${fromDevice})`, result: approved ? 'success' : 'denied' })
  return true
})

export const authLogout = action('auth.logout', function authLogout(sessionId: string) {
  const s = db().sessions.find((x) => x.id === sessionId)
  if (s && !s.endedAt) patch('sessions', sessionId, { endedAt: nowIso(), endReason: 'Signed out', endedBy: getActor().name }, { type: 'session', label: `${getActor().name} signed out`, action: 'LOGOUT' })
  return true
})
