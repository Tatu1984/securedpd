import { action } from '../data/action'
import { db, getActor, insert, notify, nowIso, patch, softDelete, uid, ValidationError } from '../data/store'
import type { Clip, Incident, IncidentStatus, Severity, TimelineEntry } from '../data/types'

const SLA_MIN: Record<Severity, number> = { critical: 15, high: 60, medium: 240, low: 1440 }

export const raiseIncident = action('incidents.raiseIncident', function raiseIncident(v: { title: string; description: string; type: Incident['type']; severity: Severity; zoneId: string | null; cameraId: string | null; personIds: string[]; source?: string }) {
  if (!v.title.trim()) throw new ValidationError('Give the incident a title')
  const d = db()
  const number = Math.max(1000, ...d.incidents.map((i) => i.number)) + 1
  const now = nowIso()
  const me = getActor()
  const inc: Incident = {
    id: `inc-${number}`, createdAt: now, updatedAt: now, number, title: v.title.trim(), description: v.description.trim(), type: v.type, severity: v.severity, status: 'open', zoneId: v.zoneId, cameraId: v.cameraId, personIds: v.personIds, assigneeId: null, escalationLevel: 0,
    slaDue: new Date(Date.now() + SLA_MIN[v.severity] * 60_000).toISOString(), timeline: [{ at: now, actor: v.source ? v.source : me.name, kind: 'created', text: v.description || v.title }], clipIds: [], source: v.source ?? `Raised by ${me.name}`,
  }
  insert('incidents', inc, { type: 'incident', label: `#${number} ${inc.title}`, action: 'INCIDENT_RAISED' })
  const policy = d.settings.escalation.find((p) => p.severity === v.severity)
  notify({ title: `${v.severity === 'critical' ? 'Critical' : v.severity === 'high' ? 'High' : 'New'} incident #${number}`, body: inc.title, kind: 'incident', href: `/incidents/${inc.id}`, forRoles: policy?.steps[0]?.notifyRoles ?? ['security_supervisor'] })
  return inc
})

function addTimeline(id: string, entry: Omit<TimelineEntry, 'at' | 'actor'> & { actor?: string }, changes: Partial<Incident>, action: string, reason?: string) {
  const i = db().incidents.find((x) => x.id === id)!
  const t: TimelineEntry = { at: nowIso(), actor: entry.actor ?? getActor().name, kind: entry.kind, text: entry.text }
  return patch('incidents', id, { ...changes, timeline: [...i.timeline, t] }, { type: 'incident', label: `#${i.number} ${i.title}`, action, reason })
}

export const acknowledge = action('incidents.acknowledge', function acknowledge(id: string) {
  const me = getActor()
  const i = db().incidents.find((x) => x.id === id)!
  return addTimeline(id, { kind: 'status', text: `Acknowledged by ${me.name}` }, { status: 'acknowledged', assigneeId: i.assigneeId ?? me.employeeId }, 'INCIDENT_ACKNOWLEDGED')
})
export const assign = action('incidents.assign', function assign(id: string, personId: string) {
  const e = db().employees.find((x) => x.id === personId)!
  notify({ title: 'Incident assigned to you', body: db().incidents.find((x) => x.id === id)!.title, kind: 'incident', href: `/incidents/${id}`, forRoles: ['security_officer', 'security_supervisor'] })
  return addTimeline(id, { kind: 'assignment', text: `Assigned to ${e.name}` }, { assigneeId: personId }, 'INCIDENT_ASSIGNED')
})
export const setIncidentStatus = action('incidents.setIncidentStatus', function setIncidentStatus(id: string, status: IncidentStatus, note: string) {
  if ((status === 'closed' || status === 'false_positive' || status === 'confirmed') && !note.trim()) throw new ValidationError('Add a note explaining the outcome')
  const label = { open: 'Reopened', acknowledged: 'Acknowledged', investigating: 'Under investigation', confirmed: 'Confirmed as a security breach', false_positive: 'Marked as false positive', closed: 'Closed' }[status]
  return addTimeline(id, { kind: 'status', text: `${label}${note ? ` — ${note}` : ''}` }, { status }, `INCIDENT_${status.toUpperCase()}`, note)
})
export const reopen = action('incidents.reopen', function reopen(id: string, reason: string) {
  if (!reason.trim()) throw new ValidationError('A reason is required to reopen')
  return addTimeline(id, { kind: 'status', text: `Reopened — ${reason}` }, { status: 'open' }, 'INCIDENT_REOPENED', reason)
})
export const escalate = action('incidents.escalate', function escalate(id: string, note: string) {
  const i = db().incidents.find((x) => x.id === id)!
  const policy = db().settings.escalation.find((p) => p.severity === i.severity)
  const level = Math.min((policy?.steps.length ?? 1) - 1, i.escalationLevel + 1)
  const step = policy?.steps[level]
  const roles = step?.notifyRoles ?? ['cso']
  notify({ title: `Escalated: incident #${i.number}`, body: `${i.title}${note ? ` · ${note}` : ''}`, kind: 'incident', href: `/incidents/${id}`, forRoles: roles })
  return addTimeline(id, { kind: 'escalation', text: `Escalated to level ${level + 1} (${roles.map((r) => r.replace(/_/g, ' ')).join(', ')}) via ${step?.channels.join(', ') ?? 'push'}${note ? ` — ${note}` : ''}` }, { escalationLevel: level }, 'INCIDENT_ESCALATED', note)
})
export const comment = action('incidents.comment', function comment(id: string, text: string) {
  if (!text.trim()) throw new ValidationError('Write a comment first')
  return addTimeline(id, { kind: 'comment', text: text.trim() }, {}, 'INCIDENT_COMMENT')
})
export const setSeverity = action('incidents.setSeverity', function setSeverity(id: string, severity: Severity, reason: string) {
  return addTimeline(id, { kind: 'status', text: `Severity changed to ${severity}${reason ? ` — ${reason}` : ''}` }, { severity, slaDue: new Date(Date.now() + SLA_MIN[severity] * 60_000).toISOString() }, 'INCIDENT_SEVERITY', reason)
})
export const attachClip = action('incidents.attachClip', function attachClip(id: string, clip: Clip) {
  const i = db().incidents.find((x) => x.id === id)!
  patch('clips', clip.id, { incidentId: id, legalHold: true }, { type: 'clip', silent: true })
  return addTimeline(id, { kind: 'evidence', text: `Evidence attached: ${clip.label} (legal hold on)` }, { clipIds: [...new Set([...i.clipIds, clip.id])] }, 'INCIDENT_EVIDENCE')
})
export const linkPerson = action('incidents.linkPerson', function linkPerson(id: string, personId: string) {
  const i = db().incidents.find((x) => x.id === id)!
  const e = db().employees.find((x) => x.id === personId)!
  return addTimeline(id, { kind: 'evidence', text: `Linked person: ${e.name}` }, { personIds: [...new Set([...i.personIds, personId])] }, 'INCIDENT_PERSON_LINKED')
})
export const deleteIncident = action('incidents.deleteIncident', function deleteIncident(id: string, reason: string) {
  return softDelete('incidents', id, reason, 'incident')
})

export const newClip = action('incidents.newClip', function newClip(cameraId: string, label: string, minutesBack = 2, incidentId: string | null = null): Clip {
  const now = Date.now()
  const c: Clip = { id: uid('clip'), createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), cameraId, label, from: new Date(now - minutesBack * 60_000).toISOString(), to: new Date(now).toISOString(), incidentId, savedBy: getActor().name, hash: Math.random().toString(16).slice(2, 6) + '…' + Math.random().toString(16).slice(2, 6), legalHold: !!incidentId }
  return insert('clips', c, { type: 'clip', label, action: 'CLIP_SAVED' })
})
