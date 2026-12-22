'use client'

import { Plus, Monitor, Lock, ShieldCheck, KeyRound, Pencil, Trash2, ExternalLink, Laptop } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB, db } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { Kpi, ModuleNav, PageHeader, PersonCell, Pill, StatusBadge } from '@/securedpd/ui/kit'
import { askReason, openForm, run } from '@/securedpd/ui/dialogs'
import { createWorkstation, lockWorkstation, setWorkstationPolicy, deleteWorkstation } from '@/securedpd/services/ops'
import { patch } from '@/securedpd/data/store'
import { ago } from '@/securedpd/lib/format'
import type { Workstation } from '@/securedpd/data/types'

function wsForm(existing?: Workstation) {
  const d = db()
  return openForm({
    title: existing ? `Edit ${existing.name}` : 'Register a workstation', wide: true,
    fields: [
      { name: 'name', label: 'Asset name', required: true, placeholder: 'FIN-WS-041' },
      { name: 'hostname', label: 'Hostname', required: true, placeholder: 'fin-ws041.hq.local' },
      { name: 'os', label: 'Operating system', type: 'select', required: true, options: ['Windows 11 23H2', 'Windows 10 22H2', 'macOS 15'].map((x) => ({ value: x, label: x })) },
      { name: 'departmentId', label: 'Department', type: 'select', required: true, options: d.departments.filter((x) => !x.deletedAt).map((x) => ({ value: x.id, label: x.name })) },
      { name: 'location', label: 'Location', required: true },
      { name: 'policy', label: 'Sign-in policy', type: 'select', required: true, options: [{ value: 'mobile_required', label: 'Phone approval required (recommended)' }, { value: 'password_allowed', label: 'Password allowed (exception)' }] },
    ],
    initial: existing ?? { os: 'Windows 11 23H2', policy: 'mobile_required' },
    onSubmit: (v) => existing ? run(() => patch('workstations', existing.id, v, { type: 'workstation' }), { success: 'Workstation updated' }) : run(() => createWorkstation({ name: v.name, hostname: v.hostname, os: v.os, departmentId: v.departmentId, location: v.location, policy: v.policy, agentVersion: '1.8.2' }), { success: 'Workstation registered', description: 'Install the SecuredPD agent to enforce phone sign-in' }),
  })
}

export default function Workstations() {
  const ws = useDB((d) => d.workstations.filter((w) => !w.deletedAt))
  const depts = useDB((d) => d.departments)
  const mobileRequired = useDB((d) => d.settings.security.mobileRequiredForWorkstations)
  return (
    <div>
      <PageHeader title="Digital access" description="Computers and applications cannot be opened with a password alone (BR-002). Employees approve sign-ins on their bound phone." actions={<><Button variant="outline" onClick={() => window.open('/workstation', '_blank')}><ExternalLink className="size-4" />Open sign-in simulator</Button><Button onClick={() => wsForm()}><Plus className="size-4" />Register workstation</Button></>}>
        <ModuleNav base="/digital-access" />
      </PageHeader>
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Workstations" value={ws.length} icon={Monitor} tone="info" />
        <Kpi label="In use now" value={ws.filter((w) => w.status === 'in_use').length} icon={Laptop} tone="ok" />
        <Kpi label="Password exceptions" value={ws.filter((w) => w.policy === 'password_allowed').length} icon={KeyRound} tone="warn" />
        <Kpi label="Outdated agent" value={ws.filter((w) => w.agentVersion !== '1.8.2').length} icon={ShieldCheck} tone="danger" />
      </div>
      {mobileRequired && <div className="mb-3 rounded-xl bg-info-bg px-4 py-2.5 text-sm text-info">Institution policy: phone approval is required on every workstation; password exceptions are ignored while this is on (Settings › AI & security).</div>}
      <DataTable<Workstation>
        rows={ws}
        exportName="workstations"
        exportRow={(w) => ({ name: w.name, hostname: w.hostname, os: w.os, department: depts.find((d) => d.id === w.departmentId)?.name, location: w.location, status: w.status, user: db().employees.find((e) => e.id === w.currentUserId)?.name, policy: w.policy, agent: w.agentVersion })}
        search={{ placeholder: 'Search name, hostname…', text: (w) => `${w.name} ${w.hostname}` }}
        filters={[
          { key: 'status', label: 'Statuses', options: ['in_use', 'locked', 'offline'].map((s) => ({ value: s, label: s.replace('_', ' ') })), predicate: (w, v) => w.status === v },
          { key: 'policy', label: 'Policies', options: [{ value: 'mobile_required', label: 'Phone required' }, { value: 'password_allowed', label: 'Password allowed' }], predicate: (w, v) => w.policy === v },
        ]}
        columns={[
          { key: 'name', header: 'Workstation', cell: (w) => <span><span className="block font-medium">{w.name}</span><span className="mono text-xs text-muted-foreground">{w.hostname}</span></span>, sort: (w) => w.name },
          { key: 'dept', header: 'Department', cell: (w) => <span className="text-sm">{depts.find((d) => d.id === w.departmentId)?.name}<span className="block text-xs text-muted-foreground">{w.location}</span></span> },
          { key: 'os', header: 'OS / agent', cell: (w) => <span className="text-xs">{w.os}<span className="block text-muted-foreground">agent {w.agentVersion}{w.agentVersion !== '1.8.2' && ' · update'}</span></span>, hideable: true },
          { key: 'user', header: 'Signed in', cell: (w) => (w.currentUserId ? <PersonCell id={w.currentUserId} sub={`since ${ago(w.sessionStartedAt)}`} /> : <span className="text-xs text-muted-foreground">—</span>) },
          { key: 'policy', header: 'Policy', cell: (w) => <Pill tone={w.policy === 'mobile_required' ? 'ok' : 'warn'}>{w.policy === 'mobile_required' ? 'Phone required' : 'Password allowed'}</Pill> },
          { key: 'status', header: 'Status', cell: (w) => <StatusBadge status={w.status} label={w.status === 'in_use' ? 'In use' : undefined} />, sort: (w) => w.status },
        ]}
        rowActions={(w) => [
          { label: 'Lock now (end session)…', icon: Lock, hidden: w.status !== 'in_use', onSelect: async () => { const r = await askReason({ title: `Lock ${w.name}?`, description: 'The user is signed out within 10 seconds and must approve again on their phone.', confirmText: 'Lock', destructive: true }); if (r) run(() => lockWorkstation(w.id, r), { success: `${w.name} locked` }) } },
          w.policy === 'mobile_required'
            ? { label: 'Allow password (exception)…', icon: KeyRound, onSelect: async () => { const r = await askReason({ title: 'Allow password sign-in?', description: 'Only for shared kiosks or break-glass machines. This weakens BR-002 for this device.', confirmText: 'Allow', destructive: true }); if (r) run(() => setWorkstationPolicy(w.id, 'password_allowed', r), { success: 'Exception added' }) } }
            : { label: 'Require phone approval', icon: ShieldCheck, onSelect: () => run(() => setWorkstationPolicy(w.id, 'mobile_required', 'Exception removed'), { success: 'Phone approval required' }) },
          { label: 'Open sign-in simulator', icon: ExternalLink, onSelect: () => window.open(`/workstation?ws=${w.id}`, '_blank') },
          { label: 'Edit', icon: Pencil, onSelect: () => wsForm(w) },
          { label: 'Remove…', icon: Trash2, destructive: true, separatorBefore: true, onSelect: async () => { const r = await askReason({ title: `Remove ${w.name}?`, confirmText: 'Remove', destructive: true }); if (r) run(() => deleteWorkstation(w.id, r), { success: 'Workstation removed' }) } },
        ]}
      />
    </div>
  )
}
