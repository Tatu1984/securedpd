import { action } from '../data/action'
import { db, getActor, insert, notify, nowIso, patch, recordAudit, restoreRecord, softDelete, uid, PermissionError, ValidationError } from '../data/store'
import { hashRecord } from '../data/hash'
import type { AuditRecord, BreakGlass, CollectionName, IpRule, RestoreRequest } from '../data/types'

const TYPE_COLLECTION: Record<string, CollectionName> = {
  employee: 'employees', vehicle: 'vehicles', visitor: 'visitors', visit: 'visits', zone: 'zones', camera: 'cameras', incident: 'incidents', department: 'departments', rule: 'rules', schedule: 'schedules', holiday: 'holidays', access_point: 'accessPoints', workstation: 'workstations', clip: 'clips', ip_rule: 'ipRules', report_schedule: 'reportSchedules', api_key: 'apiKeys',
}
export function collectionFor(type: string) {
  return TYPE_COLLECTION[type]
}

export function deletedRecords() {
  const d = db()
  return d.audit.filter((a) => a.action === 'DELETE' && TYPE_COLLECTION[a.entity.type]).map((a) => {
    const col = TYPE_COLLECTION[a.entity.type]
    const rec = (d[col] as { id: string; deletedAt?: string | null }[]).find((x) => x.id === a.entity.id)
    const stillDeleted = !!rec?.deletedAt
    const pending = d.restoreRequests.find((r) => r.entityId === a.entity.id && r.status === 'pending')
    return { audit: a, collection: col, stillDeleted, pending }
  }).filter((x) => x.stillDeleted).reverse()
}

export const requestRestore = action('audit.requestRestore', function requestRestore(auditId: string, note: string) {
  if (!note.trim()) throw new ValidationError('Explain why this record should be restored')
  const d = db()
  const a = d.audit.find((x) => x.id === auditId)!
  if (d.restoreRequests.some((r) => r.entityId === a.entity.id && r.status === 'pending')) throw new ValidationError('A restore request for this record is already waiting for approval')
  const me = getActor()
  const now = nowIso()
  const rq: RestoreRequest = { id: uid('rq'), createdAt: now, updatedAt: now, auditId, entityType: a.entity.type, entityId: a.entity.id, entityLabel: a.entity.label, collection: TYPE_COLLECTION[a.entity.type], requestedBy: { id: me.employeeId, name: me.name }, note: note.trim(), status: 'pending', decidedBy: null, decidedAt: null }
  insert('restoreRequests', rq, { type: 'restore_request', label: `Restore ${a.entity.label}`, action: 'RESTORE_REQUESTED', reason: note })
  notify({ title: 'Restore request needs approval', body: `${me.name} asked to restore ${a.entity.type} “${a.entity.label}”`, kind: 'security', href: '/audit/deleted', forRoles: ['institution_admin', 'super_admin'] })
  return rq
})

export const decideRestore = action('audit.decideRestore', function decideRestore(id: string, approve: boolean, note: string) {
  const d = db()
  const rq = d.restoreRequests.find((r) => r.id === id)!
  const me = getActor()
  if (rq.requestedBy.id === me.employeeId) throw new PermissionError('A different administrator must approve (maker-checker). Switch persona to approve.')
  if (!['institution_admin', 'super_admin'].includes(me.role)) throw new PermissionError('Only an Institutional or Super Administrator can decide restore requests')
  patch('restoreRequests', id, { status: approve ? 'approved' : 'rejected', decidedBy: { id: me.employeeId, name: me.name }, decidedAt: nowIso() }, { type: 'restore_request', label: `Restore ${rq.entityLabel}`, action: approve ? 'RESTORE_APPROVED' : 'RESTORE_REJECTED', reason: note })
  if (approve) restoreRecord(rq.collection, rq.entityId, rq.entityType, `Approved restore requested by ${rq.requestedBy.name}`)
  return rq
})

export const verifyIntegrity = action('audit.verifyIntegrity', function verifyIntegrity(): { ok: boolean; checked: number; brokenAt: AuditRecord | null; verifiedAt: string; fromSeq: number } {
  const list = db().audit
  // The server holds the newest records; the window is anchored to the archive by its first record's prevHash
  // (the full chain in Postgres is verified by "Verify full archive").
  let prev = list[0] && list[0].seq > 1 ? list[0].prevHash : 'GENESIS'
  for (const r of list) {
    if (r.prevHash !== prev || hashRecord(r) !== r.hash) {
      recordAudit({ action: 'INTEGRITY_CHECK_FAILED', entity: { type: 'audit', id: r.id, label: `Record #${r.seq}` }, result: 'failed' })
      notify({ title: 'Audit trail integrity failure', body: `Hash chain broken at record #${r.seq}`, kind: 'security', href: '/audit/integrity', forRoles: ['cso', 'auditor', 'super_admin'] })
      return { ok: false, checked: r.seq, brokenAt: r, verifiedAt: nowIso(), fromSeq: list[0]?.seq ?? 0 }
    }
    prev = r.hash
  }
  recordAudit({ action: 'INTEGRITY_CHECK_PASSED', entity: { type: 'audit', id: 'chain', label: `${list.length} records verified` } })
  return { ok: true, checked: list.length, brokenAt: null, verifiedAt: nowIso(), fromSeq: list[0]?.seq ?? 0 }
})

// ---------- network ----------
function validCidr(c: string) {
  const m = c.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/)
  return !!m && m.slice(1, 5).every((n) => Number(n) <= 255) && Number(m[5]) <= 32
}
export const addIpRule = action('audit.addIpRule', function addIpRule(cidr: string, label: string) {
  if (!validCidr(cidr)) throw new ValidationError('Enter an IPv4 range in CIDR form, e.g. 10.20.0.0/16')
  if (db().ipRules.some((r) => !r.deletedAt && r.cidr === cidr.trim())) throw new ValidationError('That range is already allowed')
  const now = nowIso()
  const r: IpRule = { id: uid('ip'), createdAt: now, updatedAt: now, cidr: cidr.trim(), label: label.trim(), addedBy: getActor().name }
  return insert('ipRules', r, { type: 'ip_rule', label: `${r.cidr} (${r.label})`, action: 'IP_ALLOWLIST_ADD' })
})
export const updateIpRule = action('audit.updateIpRule', function updateIpRule(id: string, cidr: string, label: string) {
  if (!validCidr(cidr)) throw new ValidationError('Enter an IPv4 range in CIDR form, e.g. 10.20.0.0/16')
  return patch('ipRules', id, { cidr: cidr.trim(), label: label.trim() }, { type: 'ip_rule', action: 'IP_ALLOWLIST_UPDATE' })
})
export const removeIpRule = action('audit.removeIpRule', function removeIpRule(id: string, reason: string) {
  const active = db().ipRules.filter((r) => !r.deletedAt)
  if (active.length <= 1 && db().settings.security.adminIpAllowlistEnabled) throw new ValidationError('Keep at least one allowed range while the allowlist is on, or you will lock every administrator out')
  return softDelete('ipRules', id, reason, 'ip_rule')
})
export function ipAllowed(ip: string) {
  const toInt = (s: string) => s.split('.').reduce((a, o) => (a << 8) + Number(o), 0) >>> 0
  return db().ipRules.filter((r) => !r.deletedAt).some((r) => {
    const [base, bits] = r.cidr.split('/')
    const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0
    return (toInt(ip) & mask) === (toInt(base) & mask)
  })
}

export const requestBreakGlass = action('audit.requestBreakGlass', function requestBreakGlass(reason: string, minutes: number) {
  if (!reason.trim()) throw new ValidationError('Explain the emergency')
  const me = getActor()
  const now = nowIso()
  const b: BreakGlass = { id: uid('bg'), createdAt: now, updatedAt: now, requesterId: me.employeeId, reason: reason.trim(), minutes, ip: me.ip, status: 'pending', decidedBy: null, expiresAt: null }
  insert('breakGlass', b, { type: 'break_glass', label: `Break-glass for ${me.name}`, action: 'BREAK_GLASS_REQUESTED', reason })
  notify({ title: 'Break-glass access requested', body: `${me.name} from ${me.ip}: ${reason}`, kind: 'security', href: '/audit/network', forRoles: ['cso'] })
  return b
})
export const decideBreakGlass = action('audit.decideBreakGlass', function decideBreakGlass(id: string, approve: boolean) {
  const me = getActor()
  if (me.role !== 'cso') throw new PermissionError('Only the Chief Security Officer can approve break-glass access')
  const b = db().breakGlass.find((x) => x.id === id)!
  return patch('breakGlass', id, { status: approve ? 'approved' : 'rejected', decidedBy: me.name, expiresAt: approve ? new Date(Date.now() + b.minutes * 60_000).toISOString() : null }, { type: 'break_glass', label: 'Break-glass request', action: approve ? 'BREAK_GLASS_APPROVED' : 'BREAK_GLASS_REJECTED' })
})
export const revokeBreakGlass = action('audit.revokeBreakGlass', function revokeBreakGlass(id: string) {
  return patch('breakGlass', id, { status: 'expired', expiresAt: nowIso() }, { type: 'break_glass', label: 'Break-glass request', action: 'BREAK_GLASS_REVOKED' })
})

export const setRiskStatus = action('audit.setRiskStatus', function setRiskStatus(id: string, status: 'acknowledged' | 'dismissed' | 'open', note?: string) {
  return patch('risks', id, { status }, { type: 'risk_detection', label: 'Risk detection', action: `RISK_${status.toUpperCase()}`, reason: note ?? null })
})

export const logSensitiveView = action('audit.logSensitiveView', function logSensitiveView(type: string, id: string, label: string) {
  recordAudit({ action: 'VIEW_SENSITIVE', entity: { type, id, label }, sensitive: true })
})
