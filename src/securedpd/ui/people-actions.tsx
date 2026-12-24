'use client'

import type { useRouter } from 'next/navigation'
import { localeString } from '@/securedpd/lib/format'
import { Eye, Pencil, UserX, UserCheck, SmartphoneNfc, LogOut, ScanFace, ScrollText, Trash2, KeyRound, Building2, ShieldPlus, Plane } from 'lucide-react'
import { db, ROLE_LABEL } from '../data/store'
import type { Employee, Role } from '../data/types'
import { askReason, confirmDialog, openForm, run, openCustom, type Field } from './dialogs'
import type { MenuAction } from './kit'
import {
  setEmployeeStatus, deleteEmployee, restoreEmployee, revokeAllDevices, endAllSessions, requestReEnrol, updateEmployee, issueBindingCode, moveEmployees,
} from '../services/people'
import { submitAccessRequest } from '../services/access'
import { DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'

export const ROLES: Role[] = ['employee', 'reporting_manager', 'department_head', 'security_officer', 'security_supervisor', 'cso', 'receptionist', 'institution_admin', 'super_admin', 'auditor', 'emergency_officer', 'dpo']

export function personFields(): Field[] {
  const d = db()
  return [
    { name: 'name', label: 'Full name', required: true },
    { name: 'empId', label: 'Employee ID', required: true, pattern: /^[A-Za-z0-9-]{4,12}$/, patternMessage: '4–12 letters or digits', placeholder: 'HQ10458' },
    { name: 'email', label: 'Work email', type: 'email', required: true },
    { name: 'phone', label: 'Mobile', type: 'tel', required: true, pattern: /^\+?[0-9 ]{10,15}$/, patternMessage: 'Enter a valid mobile number' },
    { name: 'departmentId', label: 'Department', type: 'select', required: true, options: d.departments.filter((x) => !x.deletedAt).map((x) => ({ value: x.id, label: x.name, hint: x.code })) },
    { name: 'designation', label: 'Designation', required: true },
    { name: 'managerId', label: 'Reports to', type: 'select', options: d.employees.filter((x) => !x.deletedAt && x.status === 'active').map((x) => ({ value: x.id, label: x.name, hint: x.designation })) },
    { name: 'role', label: 'Platform role', type: 'select', required: true, options: ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] })) },
    { name: 'clearance', label: 'Clearance', type: 'select', required: true, options: [{ value: 'general', label: 'General' }, { value: 'restricted', label: 'Restricted' }, { value: 'high_security', label: 'High security' }] },
  ]
}

export function editPerson(e: Employee) {
  return openForm({
    title: `Edit ${e.name}`, wide: true, fields: personFields(), initial: { ...e, managerId: e.managerId ?? '' },
    onSubmit: (v) => run(() => updateEmployee(e.id, { ...v, managerId: (v.managerId as string) || null } as never), { success: 'Profile updated', description: 'Changes recorded with before/after values' }),
  })
}

export async function suspendPerson(e: Employee) {
  const r = await askReason({ title: `Suspend ${e.name}?`, description: 'All bound devices are revoked, every session is signed out and the deny-list is pushed to all gates and doors within seconds.', confirmText: 'Suspend now', destructive: true, placeholder: 'e.g. Pending HR inquiry #HR-2291' })
  if (r) await run(() => setEmployeeStatus(e.id, 'suspended', r), { success: `${e.name} suspended`, description: 'Devices revoked · sessions ended · gates updated', undo: () => setEmployeeStatus(e.id, 'active', 'Undo suspension') })
}

export function personActions(e: Employee, router: ReturnType<typeof useRouter>, opts: { inProfile?: boolean } = {}): MenuAction[] {
  return [
    { label: 'View profile', icon: Eye, hidden: opts.inProfile, onSelect: () => router.push(`/people/${e.id}`) },
    { label: 'Edit details', icon: Pencil, onSelect: () => editPerson(e) },
    { label: 'Move to department…', icon: Building2, onSelect: () => movePeopleDialog([e]) },
    { label: 'Grant temporary access…', icon: ShieldPlus, onSelect: () => grantAccessDialog(e) },
    { label: 'Issue device binding code', icon: KeyRound, onSelect: () => showBindingCode(e) },
    e.status === 'active'
      ? { label: 'Mark on leave', icon: Plane, onSelect: async () => { const r = await askReason({ title: `Mark ${e.name} on leave?`, description: 'Access stays but the person is shown as on leave.', confirmText: 'Mark on leave', reasonLabel: 'Leave details' }); if (r) run(() => setEmployeeStatus(e.id, 'on_leave', r), { success: `${e.name} marked on leave`, undo: () => setEmployeeStatus(e.id, 'active', 'Undo') }) } }
      : { label: 'Reactivate', icon: UserCheck, onSelect: async () => { const r = await confirmDialog({ title: `Reactivate ${e.name}?`, description: 'Devices revoked by the suspension are restored. Access follows their permission rules again.', confirmText: 'Reactivate', reason: { label: 'Note', required: true } }); if (r.ok) run(() => setEmployeeStatus(e.id, 'active', r.reason), { success: `${e.name} reactivated` }) } },
    { label: 'Re-enrol biometrics', icon: ScanFace, onSelect: async () => { const r = await askReason({ title: 'Request biometric re-enrolment?', description: `${e.name} will be asked to re-capture face references at the security desk. Existing references stay active until then.`, confirmText: 'Request re-enrolment' }); if (r) run(() => requestReEnrol(e.id, r), { success: 'Re-enrolment requested' }) } },
    { label: 'Revoke all devices…', icon: SmartphoneNfc, separatorBefore: true, onSelect: async () => { const r = await askReason({ title: `Revoke all of ${e.name}'s devices?`, description: 'Phones and workstations stop working as credentials immediately.', confirmText: 'Revoke devices', destructive: true }); if (r) run(() => revokeAllDevices(e.id, r), { success: 'All devices revoked' }) } },
    { label: 'Sign out everywhere…', icon: LogOut, onSelect: async () => { const r = await askReason({ title: `Sign ${e.name} out everywhere?`, description: 'Every web, mobile and workstation session ends within 10 seconds.', confirmText: 'Sign out everywhere', destructive: true }); if (r) run(() => endAllSessions(e.id, r), { success: (n) => `${n} session${n === 1 ? '' : 's'} ended` }) } },
    { label: 'Activity timeline', icon: ScrollText, onSelect: () => router.push(`/people/${e.id}?tab=activity`) },
    e.status === 'suspended' || e.status === 'terminated'
      ? { label: 'Terminate…', icon: UserX, destructive: true, hidden: e.status === 'terminated', separatorBefore: true, onSelect: async () => { const r = await askReason({ title: `Terminate ${e.name}?`, description: 'Use this when the person leaves the institution. Biometric templates are scheduled for deletion per the retention policy.', confirmText: 'Terminate', destructive: true }); if (r) run(() => setEmployeeStatus(e.id, 'terminated', r), { success: `${e.name} terminated` }) } }
      : { label: 'Suspend…', icon: UserX, destructive: true, separatorBefore: true, onSelect: () => suspendPerson(e) },
    {
      label: 'Delete…', icon: Trash2, destructive: true, onSelect: async () => {
        const r = await askReason({ title: `Delete ${e.name}?`, description: 'The record is soft-deleted and appears in the deleted-records register with your name, IP and device. It can be restored with a second administrator’s approval.', confirmText: 'Delete person', destructive: true })
        if (r) {
          const ok = await run(() => deleteEmployee(e.id, r), { success: `${e.name} deleted`, description: 'Moved to the deleted-records register', undo: () => restoreEmployee(e.id) })
          if (ok && opts.inProfile) router.push('/people')
        }
      },
    },
  ]
}

export function movePeopleDialog(people: Employee[]) {
  const d = db()
  return openForm({
    title: people.length === 1 ? `Move ${people[0].name}` : `Move ${people.length} people`, fields: [{ name: 'departmentId', label: 'New department', type: 'select', required: true, options: d.departments.filter((x) => !x.deletedAt).map((x) => ({ value: x.id, label: x.name })) }],
    submitText: 'Move', onSubmit: (v) => run(() => moveEmployees(people.map((p) => p.id), String(v.departmentId)), { success: `Moved ${people.length} ${people.length === 1 ? 'person' : 'people'}`, description: 'Zone permissions and alert routing updated' }),
  })
}

export function grantAccessDialog(e: Employee) {
  const d = db()
  const now = new Date()
  const iso = (dt: Date) => new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  return openForm({
    title: `Request temporary access for ${e.name}`, description: 'The request goes to the zone owner for approval. Approved access expires automatically.', wide: true,
    fields: [
      { name: 'zoneId', label: 'Zone', type: 'select', required: true, colSpan: 2, options: d.zones.filter((z) => !z.deletedAt && z.classification !== 'private').map((z) => ({ value: z.id, label: z.name, hint: z.classification.replace('_', ' ') })) },
      { name: 'from', label: 'From', type: 'datetime-local', required: true },
      { name: 'to', label: 'To', type: 'datetime-local', required: true },
      { name: 'justification', label: 'Business justification', type: 'textarea', required: true, colSpan: 2 },
    ],
    initial: { from: iso(now), to: iso(new Date(now.getTime() + 4 * 3600_000)) }, submitText: 'Submit request',
    onSubmit: (v) => run(() => submitAccessRequest({ personId: e.id, zoneId: String(v.zoneId), from: String(v.from), to: String(v.to), justification: String(v.justification) }), { success: 'Access request submitted', description: 'Waiting for the zone owner’s approval' }),
  })
}

export async function showBindingCode(e: Employee) {
  const { code, expiresAt } = await issueBindingCode(e.id)
  return openCustom((close) => (
    <DialogContent className="sm:max-w-[420px]">
      <DialogHeader>
        <DialogTitle>Device binding code</DialogTitle>
        <DialogDescription>Give this one-time code to {e.name}. They enter it in the SecuredPD app on their institution-issued phone. The phone generates a hardware-backed key and must pass attestation.</DialogDescription>
      </DialogHeader>
      <div className="rounded-2xl border bg-muted/50 p-5 text-center">
        <div className="mono text-4xl font-semibold tracking-[0.3em]">{code}</div>
        <div className="mt-2 text-xs text-muted-foreground">Expires at {localeString(new Date(expiresAt), { hour: 'numeric', minute: '2-digit' })} · single use</div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={() => { navigator.clipboard?.writeText(code); toast.success('Code copied') }}>Copy code</Button>
        <Button onClick={() => { toast.success('Code sent by SMS', { description: `To ${e.phone}` }); close() }}>Send by SMS</Button>
      </DialogFooter>
    </DialogContent>
  ))
}
