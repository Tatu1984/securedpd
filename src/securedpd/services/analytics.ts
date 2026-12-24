import type { AuditRecord, DBState, Severity } from '../data/types'
import { regionTz, regionInfo } from '../data/locale'

// Phase 7 (PLT-008): repeated violations and unusual patterns, computed from what SecuredPD already records
// (incidents, the audit trail's access decisions, gate sessions). Pure functions over the state, so the
// Patterns page, the "Repeated violations & patterns" report and the tests all agree.

export type PatternKind = 'repeat_tailgating' | 'repeat_restricted' | 'repeated_denials' | 'off_hours' | 'vehicle_repeat' | 'unknown_returning' | 'first_high_security'
export interface Evidence { type: 'incident' | 'audit' | 'session'; id: string; label: string; at: string; href: string }
export interface Finding {
  id: string
  kind: PatternKind
  severity: Severity
  title: string
  detail: string
  subject: { type: 'person' | 'vehicle' | 'camera'; id: string; label: string; href: string }
  count: number
  firstAt: string
  lastAt: string
  evidence: Evidence[]
}

export const PATTERN_LABEL: Record<PatternKind, string> = {
  repeat_tailgating: 'Repeated tailgating',
  repeat_restricted: 'Repeated restricted-zone entry',
  repeated_denials: 'Repeated refused taps',
  off_hours: 'Off-hours access',
  vehicle_repeat: 'Vehicle repeatedly held or refused',
  unknown_returning: 'Unknown person returning',
  first_high_security: 'First entry to a high-security zone',
}

const DAY = 86400_000
const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 }

/** Who an access record is about: its subject, else the actor when a person tapped their own phone. */
export function subjectOf(a: AuditRecord, d: DBState): { id: string; name: string } | null {
  if (a.subject) return a.subject
  if (a.actor.id && a.actor.role !== 'system') return { id: a.actor.id, name: a.actor.name }
  const m = /^([^:]{3,60}): /.exec(a.reason ?? '')
  const e = m ? d.employees.find((x) => x.name === m[1]) : undefined
  return e ? { id: e.id, name: e.name } : null
}

const timeOf = (a: AuditRecord) => a.occurredAt ?? a.at

/** Minutes after midnight at the campus (the region's time zone). */
function istMinutes(iso: string) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: regionTz(), hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso))
  return Number(p.find((x) => x.type === 'hour')!.value) % 24 * 60 + Number(p.find((x) => x.type === 'minute')!.value)
}
const hm = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5))
export function isOffHours(iso: string, start: string, end: string) {
  const m = istMinutes(iso), a = hm(start), b = hm(end)
  return a > b ? m >= a || m < b : m >= a && m < b
}

function group<T>(items: T[], key: (t: T) => string | null) {
  const g = new Map<string, T[]>()
  for (const it of items) { const k = key(it); if (k) g.set(k, [...(g.get(k) ?? []), it]) }
  return g
}

export function detectPatterns(d: DBState, now = Date.now()): Finding[] {
  const out: Finding[] = []
  const since = (days: number) => new Date(now - days * DAY).toISOString()
  const person = (id: string) => d.employees.find((e) => e.id === id)
  const incEv = (i: DBState['incidents'][number]): Evidence => ({ type: 'incident', id: i.id, label: `#${i.number} ${i.title}`, at: i.createdAt, href: `/incidents/${i.id}` })
  const accEv = (a: AuditRecord): Evidence => ({ type: 'audit', id: a.id, label: `${a.action === 'ACCESS_GRANTED' ? 'Allowed' : 'Refused'} at ${a.entity.label}${a.reason ? ` — ${a.reason.replace(/^[^:]{3,60}: /, '').split(' · ')[0]}` : ''}`, at: timeOf(a), href: `/audit?q=${encodeURIComponent(a.entity.label)}` })
  const span = (ev: Evidence[]) => { const t = ev.map((e) => e.at).sort(); return { firstAt: t[0], lastAt: t[t.length - 1] } }

  // 1–2. The same person in repeated tailgating / restricted-zone incidents (30 days).
  const recentInc = d.incidents.filter((i) => !i.deletedAt && i.createdAt >= since(30) && i.status !== 'false_positive')
  for (const [kind, type, label] of [['repeat_tailgating', 'tailgating', 'tailgating incidents'], ['repeat_restricted', 'restricted_zone', 'restricted-zone incidents']] as const) {
    const byPerson = new Map<string, typeof recentInc>()
    for (const i of recentInc.filter((x) => x.type === type)) for (const p of new Set(i.personIds)) byPerson.set(p, [...(byPerson.get(p) ?? []), i])
    for (const [pid, list] of byPerson) {
      if (list.length < 2) continue
      const e = person(pid)
      const ev = list.map(incEv)
      out.push({ id: `${kind}:${pid}`, kind, severity: list.length >= 3 ? 'critical' : 'high', title: `${e?.name ?? 'Unknown'}: ${list.length} ${label} in 30 days`, detail: `Zones: ${[...new Set(list.map((i) => d.zones.find((z) => z.id === i.zoneId)?.name).filter(Boolean))].join(', ')}`, subject: { type: 'person', id: pid, label: e?.name ?? pid, href: `/people/${pid}` }, count: list.length, ...span(ev), evidence: ev })
    }
  }

  const access = d.audit.filter((a) => (a.action === 'ACCESS_GRANTED' || a.action === 'ACCESS_DENIED') && a.entity.type === 'access_point')

  // 3. Repeated refused taps by one person (24 hours): probing, a revoked phone still in use, or a borrowed credential.
  const denied = group(access.filter((a) => a.action === 'ACCESS_DENIED' && timeOf(a) >= since(1)), (a) => subjectOf(a, d)?.id ?? null)
  for (const [pid, list] of denied) {
    if (list.length < 3) continue
    const name = subjectOf(list[0], d)!.name
    const ev = list.map(accEv)
    out.push({ id: `repeated_denials:${pid}`, kind: 'repeated_denials', severity: list.length >= 5 ? 'high' : 'medium', title: `${name}: ${list.length} refused taps in 24 hours`, detail: `Doors: ${[...new Set(list.map((a) => a.entity.label))].join(', ')}`, subject: { type: 'person', id: pid, label: name, href: `/people/${pid}` }, count: list.length, ...span(ev), evidence: ev })
  }

  // 4. Off-hours entries (7 days), by the institution's off-hours setting.
  const { offHoursStart, offHoursEnd } = d.settings.security
  const off = group(access.filter((a) => a.action === 'ACCESS_GRANTED' && timeOf(a) >= since(7) && isOffHours(timeOf(a), offHoursStart, offHoursEnd)), (a) => subjectOf(a, d)?.id ?? null)
  for (const [pid, list] of off) {
    if (list.length < 2) continue
    const name = subjectOf(list[0], d)!.name
    const ev = list.map(accEv)
    out.push({ id: `off_hours:${pid}`, kind: 'off_hours', severity: 'medium', title: `${name}: ${list.length} entries between ${offHoursStart} and ${offHoursEnd} this week`, detail: `Doors: ${[...new Set(list.map((a) => a.entity.label))].join(', ')}`, subject: { type: 'person', id: pid, label: name, href: `/people/${pid}` }, count: list.length, ...span(ev), evidence: ev })
  }

  // 5. A vehicle held for review or refused again and again (30 days).
  const held = group(d.vehicleSessions.filter((s) => s.at >= since(30) && (s.status === 'manual_review' || s.status === 'denied' || (s.status === 'manual_approved' && s.reasons.length))), (s) => s.plate)
  for (const [plate, list] of held) {
    if (list.length < 3) continue
    const refused = list.filter((s) => s.status === 'denied').length
    const ev = list.map((s): Evidence => ({ type: 'session', id: s.id, label: `${s.status.replace('_', ' ')} — ${s.reasons[0] ?? ''}`, at: s.at, href: `/vehicles/sessions/${s.id}` }))
    out.push({ id: `vehicle_repeat:${plate}`, kind: 'vehicle_repeat', severity: refused ? 'high' : 'medium', title: `${plate}: held or refused ${list.length} times in 30 days`, detail: [...new Set(list.flatMap((s) => s.reasons))].slice(0, 3).join(' · '), subject: { type: 'vehicle', id: plate, label: plate, href: `/vehicles?q=${encodeURIComponent(plate)}` }, count: list.length, ...span(ev), evidence: ev })
  }

  // 6. Unknown people seen again at the same camera (7 days): someone scouting a restricted area.
  const unknown = group(d.incidents.filter((i) => !i.deletedAt && i.type === 'unknown_person' && i.createdAt >= since(7) && i.status !== 'false_positive'), (i) => i.cameraId)
  for (const [camId, list] of unknown) {
    if (list.length < 2) continue
    const cam = d.cameras.find((c) => c.id === camId)
    const ev = list.map(incEv)
    out.push({ id: `unknown_returning:${camId}`, kind: 'unknown_returning', severity: 'high', title: `${list.length} unknown-person incidents at ${cam?.name ?? camId} this week`, detail: 'Compare the snapshots: the same person returning is a reconnaissance pattern.', subject: { type: 'camera', id: camId, label: cam?.name ?? camId, href: `/cameras/${camId}` }, count: list.length, ...span(ev), evidence: ev })
  }

  // 7. First-ever entry to a high-security zone (within the records held): not wrong, but worth a look.
  const hsZones = new Set(d.zones.filter((z) => z.classification === 'high_security').map((z) => z.id))
  const apZone = new Map(d.accessPoints.map((a) => [a.id, a.zoneId]))
  const grants = access.filter((a) => a.action === 'ACCESS_GRANTED' && hsZones.has(apZone.get(a.entity.id) ?? '')).sort((x, y) => timeOf(x).localeCompare(timeOf(y)))
  const seen = new Set<string>()
  const oldest = d.audit[0]?.at ?? new Date(now).toISOString()
  for (const a of grants) {
    const who = subjectOf(a, d)
    if (!who) continue
    const k = `${who.id}:${apZone.get(a.entity.id)}`
    if (seen.has(k)) continue
    seen.add(k)
    // Only flag recent first entries, and only when there is at least a week of history to compare with.
    if (timeOf(a) < since(7) || Date.parse(timeOf(a)) - Date.parse(oldest) < 7 * DAY) continue
    const zone = d.zones.find((z) => z.id === apZone.get(a.entity.id))
    out.push({ id: `first_high_security:${k}`, kind: 'first_high_security', severity: 'low', title: `${who.name}: first entry to ${zone?.name ?? 'a high-security zone'}`, detail: `No earlier entry to this zone in the records held (since ${new Date(oldest).toLocaleDateString(regionInfo().locale, { timeZone: regionInfo().tz })}).`, subject: { type: 'person', id: who.id, label: who.name, href: `/people/${who.id}` }, count: 1, firstAt: timeOf(a), lastAt: timeOf(a), evidence: [accEv(a)] })
  }

  return out.sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.count - a.count || b.lastAt.localeCompare(a.lastAt))
}

/** Every access decision as report rows: doors and readers (online, offline) from the audit trail, plus the vehicle gate. */
export function accessRows(d: DBState): { time: string; point: string; person: string; decision: 'allow' | 'deny'; reason: string; via: string }[] {
  const doors = d.audit.filter((a) => (a.action === 'ACCESS_GRANTED' || a.action === 'ACCESS_DENIED') && a.entity.type === 'access_point').map((a) => ({
    time: timeOf(a), point: a.entity.label, person: subjectOf(a, d)?.name ?? 'Unknown', decision: a.action === 'ACCESS_GRANTED' ? 'allow' as const : 'deny' as const,
    reason: (a.reason ?? '').replace(/^[^:]{3,60}: /, '').split(' · decided offline')[0], via: a.occurredAt ? 'Door controller (offline)' : a.actor.role === 'system' ? 'Reader' : 'Phone',
  }))
  const gate = d.vehicleSessions.flatMap((s) => (s.occupants.length ? s.occupants : [null]).map((o) => ({
    time: s.at, point: d.accessPoints.find((a) => a.id === s.gateId)?.name ?? 'Vehicle gate', person: o?.personId ? d.employees.find((e) => e.id === o.personId)?.name ?? 'Unknown' : `Unidentified (${s.plate})`,
    decision: s.status === 'allowed' || s.status === 'manual_approved' ? 'allow' as const : 'deny' as const, reason: s.reasons.join('; ') || 'OK', via: `Vehicle gate (${s.status.replace('_', ' ')})`,
  })))
  return [...doors, ...gate].sort((a, b) => b.time.localeCompare(a.time))
}
