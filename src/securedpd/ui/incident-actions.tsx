'use client'

import type { useRouter } from 'next/navigation'
import { Eye, CheckCircle2, UserPlus, ArrowUpCircle, Search, ShieldCheck, ShieldX, CircleCheck, RotateCcw, Gauge, UserRoundPlus, Film, Trash2, MessageSquarePlus } from 'lucide-react'
import { db } from '../data/store'
import type { Incident } from '../data/types'
import { askReason, confirmDialog, openForm, run } from './dialogs'
import type { MenuAction } from './kit'
import { acknowledge, assign, escalate, setIncidentStatus, reopen, setSeverity, linkPerson, attachClip, deleteIncident, comment, newClip } from '../services/incidents'

export function assignDialog(i: Incident) {
  const d = db()
  return openForm({ title: `Assign incident #${i.number}`, fields: [{ name: 'p', label: 'Assign to', type: 'select', required: true, options: d.employees.filter((e) => ['security_officer', 'security_supervisor', 'cso'].includes(e.role) && e.status === 'active').map((e) => ({ value: e.id, label: e.name, hint: e.designation })) }], initial: { p: i.assigneeId ?? '' }, submitText: 'Assign', onSubmit: (v) => run(() => assign(i.id, String(v.p)), { success: 'Incident assigned', description: 'The assignee was notified' }) })
}
export async function escalateDialog(i: Incident) {
  const r = await confirmDialog({ title: `Escalate incident #${i.number}?`, description: 'Notifies the next level of the escalation policy for this severity.', confirmText: 'Escalate', reason: { label: 'Note for the next level (optional)' } })
  if (r.ok) run(() => escalate(i.id, r.reason), { success: 'Incident escalated' })
}
export async function closeDialog(i: Incident, status: 'confirmed' | 'false_positive' | 'closed') {
  const titles = { confirmed: 'Confirm as a security breach', false_positive: 'Mark as false positive', closed: 'Close incident' }
  const r = await askReason({ title: `${titles[status]} · #${i.number}`, description: status === 'false_positive' ? 'False positives tune the analytics thresholds.' : status === 'confirmed' ? 'Confirmed breaches stay on record and feed reports.' : 'Closing ends the SLA clock. It can be reopened with a reason.', confirmText: titles[status], reasonLabel: 'Outcome / summary', destructive: status === 'confirmed' })
  if (r) run(() => setIncidentStatus(i.id, status, r), { success: `Incident #${i.number}: ${titles[status].toLowerCase()}` })
}

export function incidentActions(i: Incident, router: ReturnType<typeof useRouter>, inDetail = false): MenuAction[] {
  const open = ['open', 'acknowledged', 'investigating'].includes(i.status)
  return [
    { label: 'Open incident', icon: Eye, hidden: inDetail, onSelect: () => router.push(`/incidents/${i.id}`) },
    { label: 'Acknowledge', icon: CheckCircle2, hidden: i.status !== 'open', onSelect: () => run(() => acknowledge(i.id), { success: `Incident #${i.number} acknowledged` }) },
    { label: 'Assign…', icon: UserPlus, hidden: !open, onSelect: () => assignDialog(i) },
    { label: 'Start investigation', icon: Search, hidden: !open || i.status === 'investigating', onSelect: () => run(() => setIncidentStatus(i.id, 'investigating', ''), { success: 'Investigation started' }) },
    { label: 'Escalate…', icon: ArrowUpCircle, hidden: !open, onSelect: () => escalateDialog(i) },
    { label: 'Add comment…', icon: MessageSquarePlus, onSelect: () => openForm({ title: 'Add comment', fields: [{ name: 't', label: 'Comment', type: 'textarea', required: true }], onSubmit: (v) => run(() => comment(i.id, String(v.t)), { success: 'Comment added' }) }) },
    { label: 'Change severity…', icon: Gauge, hidden: !open, onSelect: () => openForm({ title: 'Change severity', fields: [{ name: 's', label: 'Severity', type: 'select', required: true, options: ['critical', 'high', 'medium', 'low'].map((x) => ({ value: x, label: x })) }, { name: 'r', label: 'Reason', type: 'textarea', required: true }], initial: { s: i.severity }, onSubmit: (v) => run(() => setSeverity(i.id, v.s, String(v.r)), { success: 'Severity changed', description: 'SLA recalculated' }) }) },
    { label: 'Link a person…', icon: UserRoundPlus, onSelect: () => openForm({ title: 'Link a person', fields: [{ name: 'p', label: 'Person', type: 'select', required: true, options: db().employees.filter((e) => !e.deletedAt).map((e) => ({ value: e.id, label: e.name, hint: e.empId })) }], onSubmit: (v) => run(() => linkPerson(i.id, String(v.p)), { success: 'Person linked' }) }) },
    { label: 'Attach evidence clip…', icon: Film, onSelect: () => openForm({ title: 'Attach evidence', fields: [{ name: 'c', label: 'Camera', type: 'select', required: true, options: db().cameras.filter((c) => !c.deletedAt).map((c) => ({ value: c.id, label: c.name })) }, { name: 'm', label: 'Minutes before now', type: 'number', required: true, min: 1, max: 60 }], initial: { c: i.cameraId ?? '', m: 5 }, onSubmit: (v) => run(async () => { const clip = await newClip(String(v.c), `Evidence for #${i.number}`, Number(v.m), i.id); return attachClip(i.id, clip) }, { success: 'Clip attached on legal hold' }) }) },
    { label: 'Confirm breach…', icon: ShieldX, hidden: !open, separatorBefore: true, onSelect: () => closeDialog(i, 'confirmed') },
    { label: 'False positive…', icon: ShieldCheck, hidden: !open, onSelect: () => closeDialog(i, 'false_positive') },
    { label: 'Close…', icon: CircleCheck, hidden: i.status === 'closed', onSelect: () => closeDialog(i, 'closed') },
    { label: 'Reopen…', icon: RotateCcw, hidden: open, onSelect: async () => { const r = await askReason({ title: `Reopen #${i.number}?`, confirmText: 'Reopen' }); if (r) run(() => reopen(i.id, r), { success: 'Incident reopened' }) } },
    { label: 'Delete…', icon: Trash2, destructive: true, separatorBefore: true, onSelect: async () => { const r = await askReason({ title: `Delete incident #${i.number}?`, description: 'Only for duplicates or test incidents. Recorded in the deleted-records register.', confirmText: 'Delete', destructive: true }); if (r) { const ok = await run(() => deleteIncident(i.id, r), { success: 'Incident deleted' }); if (ok && inDetail) router.push('/incidents') } } },
  ]
}
