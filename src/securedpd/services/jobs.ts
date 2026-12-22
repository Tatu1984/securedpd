// Scheduled server work: expiries, escalation timers, idle sessions, retention and scheduled reports.
// Runs on the server every 30 seconds as the system ("SecuredPD · scheduler"); each job is idempotent.
import { action } from '../data/action'
import { db, hardRemove, insert, notify, nowIso, patch, recordAudit, uid } from '../data/store'
import type { DBState, ReportRun, ReportSchedule, Visit } from '../data/types'
import { buildReport } from './ops'

const MIN = 60_000
const DAY = 24 * 60 * MIN
const t = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN)

/** End of a visit, from its date and end time (local wall clock of the server). */
function visitEnd(v: Visit) {
  return new Date(`${v.date}T${v.end.length === 5 ? v.end : '23:59'}:00`).getTime()
}

function expireRules(now: number) {
  let n = 0
  for (const r of db().rules.filter((x) => !x.deletedAt && x.status === 'active' && x.validTo && t(x.validTo) < now)) {
    patch('rules', r.id, { status: 'disabled' }, { type: 'rule', action: 'RULE_EXPIRED', reason: `Validity ended ${r.validTo}` })
    n++
  }
  return n
}

function expireAccessRequests(now: number) {
  let n = 0
  for (const r of db().accessRequests.filter((x) => (x.status === 'approved' || x.status === 'pending') && t(x.to) < now)) {
    patch('accessRequests', r.id, { status: 'expired' }, { type: 'access_request', action: 'ACCESS_REQUEST_EXPIRED', reason: r.status === 'approved' ? 'Temporary access period ended' : 'Not decided before it would have ended' })
    n++
  }
  return n
}

function expireVisits(now: number) {
  let expired = 0, overstays = 0
  const d = db()
  for (const v of d.visits.filter((x) => !x.deletedAt && (x.status === 'approved' || x.status === 'pending') && visitEnd(x) < now)) {
    patch('visits', v.id, { status: 'expired' }, { type: 'visit', action: 'VISIT_PASS_EXPIRED', reason: 'The visit window ended; the pass no longer opens any door' })
    expired++
  }
  for (const v of d.visits.filter((x) => !x.deletedAt && x.status === 'checked_in' && visitEnd(x) + 30 * MIN < now)) {
    const href = `/visitors/visits/${v.id}`
    if (d.notifications.some((n) => n.href === href && n.title === 'Visitor overstayed')) continue
    const name = d.visitors.find((x) => x.id === v.visitorId)?.name ?? 'A visitor'
    notify({ title: 'Visitor overstayed', body: `${name} is still checked in 30+ minutes after the visit ended (${v.end})`, kind: 'visitor', href, forRoles: ['receptionist', 'security_supervisor', 'security_officer'] })
    recordAudit({ action: 'VISITOR_OVERSTAY', entity: { type: 'visit', id: v.id, label: name }, reason: `Visit ended at ${v.end}` })
    overstays++
  }
  return { expired, overstays }
}

function expireChallengesAndBreakGlass(now: number) {
  let n = 0
  for (const c of db().challenges.filter((x) => x.status === 'pending' && now - t(x.createdAt) > 3 * MIN)) {
    patch('challenges', c.id, { status: 'expired' }, { type: 'challenge', silent: true })
    n++
  }
  for (const b of db().breakGlass.filter((x) => x.status === 'approved' && x.expiresAt && t(x.expiresAt) < now)) {
    patch('breakGlass', b.id, { status: 'expired' }, { type: 'break_glass', label: 'Break-glass access', action: 'BREAK_GLASS_EXPIRED', reason: 'Time limit reached' })
    n++
  }
  return n
}

/** Web sessions with no activity for the configured idle time are ended (the browser is sent back to sign in). */
function endIdleSessions(now: number) {
  const idle = db().settings.security.sessionIdleMinutes * MIN
  let n = 0
  for (const s of db().sessions.filter((x) => !x.endedAt && x.channel === 'web' && now - t(x.lastActivity) > idle)) {
    const who = db().employees.find((e) => e.id === s.userId)?.name ?? ''
    patch('sessions', s.id, { endedAt: nowIso(), endReason: 'Idle timeout', endedBy: 'SecuredPD' }, { type: 'session', label: `${who} · ${s.ip}`, action: 'SESSION_IDLE_TIMEOUT', reason: `No activity for ${db().settings.security.sessionIdleMinutes} min` })
    n++
  }
  return n
}

/** Unacknowledged incidents climb the escalation policy for their severity as time passes (ALT-004). */
function escalateIncidents(now: number) {
  let n = 0
  const d = db()
  for (const i of d.incidents.filter((x) => !x.deletedAt && x.status === 'open')) {
    const policy = d.settings.escalation.find((p) => p.severity === i.severity)
    if (!policy) continue
    const age = (now - t(i.createdAt)) / MIN
    let target = 0
    policy.steps.forEach((s, k) => { if (age >= s.afterMinutes) target = k })
    if (target <= i.escalationLevel) continue
    const step = policy.steps[target]
    notify({ title: `Escalated: incident #${i.number}`, body: `${i.title} · not acknowledged for ${Math.round(age)} min`, kind: 'incident', href: `/incidents/${i.id}`, forRoles: step.notifyRoles })
    const text = `Auto-escalated to level ${target + 1} (${step.notifyRoles.map((r) => r.replace(/_/g, ' ')).join(', ')}) via ${step.channels.join(', ')} — not acknowledged for ${Math.round(age)} min`
    patch('incidents', i.id, { escalationLevel: target, timeline: [...i.timeline, { at: nowIso(), actor: 'SecuredPD · scheduler', kind: 'escalation', text }] }, { type: 'incident', label: `#${i.number} ${i.title}`, action: 'INCIDENT_AUTO_ESCALATED', reason: text })
    n++
  }
  return n
}

/** Deletes records past their retention period, unless the category is on legal hold (AUD-014). */
function applyRetention(now: number) {
  const d = db()
  const keep = (category: string) => d.settings.retention.find((r) => r.category === category)
  const out: Record<string, number> = {}
  const purge = <K extends 'logins' | 'clips' | 'presence' | 'visitors'>(category: string, name: K, isOld: (r: DBState[K][number], cutoff: number) => boolean) => {
    const rule = keep(category)
    if (!rule || rule.legalHold) return
    const cutoff = now - rule.days * DAY
    const victims = (db()[name] as DBState[K][number][]).filter((r) => isOld(r, cutoff))
    if (!victims.length) return
    for (const v of victims) hardRemove(name, v.id)
    out[category] = victims.length
    recordAudit({ action: 'RETENTION_PURGE', entity: { type: 'retention', id: category, label: category }, changes: [{ field: name, before: `${victims.length} records`, after: 'deleted' }], reason: `Older than ${rule.days} days (retention policy)` })
  }
  purge('Login history', 'logins', (r, cut) => t(r.at) < cut)
  purge('Video (non-event)', 'clips', (r, cut) => !r.incidentId && t(r.to) < cut)
  purge('Named location history', 'presence', (r, cut) => t(r.at) < cut)
  purge('Visitor records', 'visitors', (r, cut) => t(r.createdAt) < cut && !db().visits.some((v) => v.visitorId === r.id && t(`${v.date}T00:00:00`) >= cut))
  // Biometric templates of people who left: removed once the retention period after their exit has passed.
  const bio = keep('Biometric templates (after exit)')
  if (bio && !bio.legalHold) {
    const cutoff = now - bio.days * DAY
    let n = 0
    for (const e of d.employees.filter((x) => x.status === 'terminated' && x.faceRefs > 0 && t(x.updatedAt) < cutoff)) {
      patch('employees', e.id, { faceRefs: 0, livenessScore: 0, biometricStatus: 'pending' }, { type: 'employee', action: 'BIOMETRICS_PURGED', reason: `Left the institution more than ${bio.days} days ago (retention policy)` })
      n++
    }
    if (n) out['Biometric templates (after exit)'] = n
  }
  // The audit trail itself is append-only in the database (a trigger refuses deletes); its retention is applied by
  // archiving partitions outside the application, so it is never purged here.
  return out
}

/** When a schedule's slot has passed and it has not run for that slot yet, generate it (ADM-006). */
function slotStart(s: ReportSchedule, now: Date) {
  const [h, m] = s.time.split(':').map(Number)
  const at = new Date(now)
  at.setHours(h || 0, m || 0, 0, 0)
  if (s.frequency === 'weekly') at.setDate(at.getDate() - ((at.getDay() + 6) % 7)) // Monday
  if (s.frequency === 'monthly') at.setDate(1)
  if (at.getTime() > now.getTime()) {
    if (s.frequency === 'daily') at.setDate(at.getDate() - 1)
    else if (s.frequency === 'weekly') at.setDate(at.getDate() - 7)
    else at.setMonth(at.getMonth() - 1)
  }
  return at.getTime()
}

function runSchedules(now: number) {
  let n = 0
  const d = db()
  for (const s of d.reportSchedules.filter((x) => !x.deletedAt && x.active)) {
    const slot = slotStart(s, new Date(now))
    if (t(s.createdAt) > slot) continue // created after this slot: first run is the next one
    const ran = d.reportRuns.some((r) => r.filters.scheduleId === s.id && t(r.createdAt) >= slot)
    if (ran) continue
    const rows = buildReport(s.type, {})
    const run: ReportRun = { id: uid('rr'), createdAt: nowIso(), updatedAt: nowIso(), type: s.type, name: s.name, filters: { scheduleId: s.id, slot: new Date(slot).toISOString() }, rows: rows.length, format: s.format, by: 'SecuredPD · scheduler' }
    insert('reportRuns', run, { type: 'report', label: s.name, action: 'REPORT_SCHEDULED_RUN', reason: `${s.frequency} at ${s.time} · ${rows.length} rows · for ${s.recipients.join(', ')}` })
    const mail = d.settings.integrations.find((x) => x.kind === 'email')
    notify({ title: `Scheduled report: ${s.name}`, body: `${rows.length} rows (${s.format.toUpperCase()}) ${mail?.enabled ? `queued to ${mail.name} for` : 'ready — email is not configured, so not sent to'} ${s.recipients.join(', ')}`, kind: 'system', href: '/reports', forRoles: ['institution_admin', 'cso', 'auditor'] })
    n++
  }
  return n
}

let lastRetention = 0
/** `forceRetention` runs the (normally hourly) retention pass now. */
export const runJobs = action('jobs.run', function runJobs(forceRetention = false) {
  const now = Date.now()
  const out: Record<string, unknown> = {
    rulesExpired: expireRules(now),
    requestsExpired: expireAccessRequests(now),
    visits: expireVisits(now),
    challengesAndBreakGlass: expireChallengesAndBreakGlass(now),
    idleSessions: endIdleSessions(now),
    escalated: escalateIncidents(now),
    reports: runSchedules(now),
  }
  if (forceRetention || now - lastRetention > 60 * MIN) {
    lastRetention = now
    out.retention = applyRetention(now)
  }
  return out
})

/** Marks a web session as active (called by the server at most once a minute per session). */
export const touchSession = action('jobs.touchSession', function touchSession(id: string) {
  const s = db().sessions.find((x) => x.id === id)
  if (s && !s.endedAt) patch('sessions', id, { lastActivity: nowIso() }, { type: 'session', silent: true })
  return true
})
