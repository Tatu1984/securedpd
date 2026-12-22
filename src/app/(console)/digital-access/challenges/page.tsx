'use client'

import { Check, X, Eye } from 'lucide-react'
import { useDB, db } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { ModuleNav, PageHeader, PersonCell, StatusBadge, KV } from '@/securedpd/ui/kit'
import { openCustom, openForm, run } from '@/securedpd/ui/dialogs'
import { approveChallenge, denyChallenge } from '@/securedpd/services/ops'
import { dts, ago } from '@/securedpd/lib/format'
import type { Challenge } from '@/securedpd/data/types'
import { DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export default function Challenges() {
  const list = useDB((d) => d.challenges.filter((c) => !c.deletedAt))
  const ws = useDB((d) => d.workstations)
  const devices = useDB((d) => d.devices)
  return (
    <div>
      <PageHeader title="Sign-in challenges" description="Every workstation sign-in: which computer, who approved it, on which phone, when. Denied and expired challenges are kept for investigation.">
        <ModuleNav base="/digital-access" />
      </PageHeader>
      <DataTable<Challenge>
        rows={list}
        exportName="signin-challenges"
        exportRow={(c) => ({ time: c.createdAt, workstation: ws.find((w) => w.id === c.workstationId)?.name, person: db().employees.find((e) => e.id === c.personId)?.name, phone: devices.find((d) => d.id === c.deviceId)?.model, status: c.status, approvedAt: c.approvedAt })}
        filters={[{ key: 'status', label: 'Statuses', options: ['pending', 'approved', 'denied', 'expired'].map((s) => ({ value: s, label: s })), predicate: (c, v) => c.status === v }]}
        columns={[
          { key: 'at', header: 'Time', cell: (c) => <span className="text-xs">{dts(c.createdAt)}<span className="block text-muted-foreground">{ago(c.createdAt)}</span></span>, sort: (c) => c.createdAt },
          { key: 'ws', header: 'Workstation', cell: (c) => <span className="font-medium">{ws.find((w) => w.id === c.workstationId)?.name}</span> },
          { key: 'who', header: 'Approved by', cell: (c) => (c.personId ? <PersonCell id={c.personId} /> : <span className="text-xs text-muted-foreground">—</span>) },
          { key: 'phone', header: 'Phone', cell: (c) => <span className="text-xs">{devices.find((d) => d.id === c.deviceId)?.model ?? '—'}</span> },
          { key: 'status', header: 'Result', cell: (c) => <StatusBadge status={c.status} /> },
        ]}
        rowActions={(c) => [
          { label: 'Details', icon: Eye, onSelect: () => openCustom(() => <DialogContent><DialogHeader><DialogTitle>Sign-in challenge</DialogTitle></DialogHeader><KV items={[['Workstation', ws.find((w) => w.id === c.workstationId)?.name], ['Hostname', ws.find((w) => w.id === c.workstationId)?.hostname], ['Created', dts(c.createdAt)], ['Approved', dts(c.approvedAt)], ['Phone', devices.find((d) => d.id === c.deviceId)?.model ?? '—'], ['Result', c.status]]} /></DialogContent>) },
          { label: 'Approve on behalf…', icon: Check, hidden: c.status !== 'pending', onSelect: () => openForm({ title: 'Approve as…', description: 'Simulates the employee approving on their phone.', fields: [{ name: 'p', label: 'Employee', type: 'select', required: true, options: db().employees.filter((e) => e.status === 'active').map((e) => ({ value: e.id, label: e.name })) }], onSubmit: (v) => run(() => approveChallenge(c.id, String(v.p)), { success: 'Sign-in approved' }) }) },
          { label: 'Deny', icon: X, destructive: true, hidden: c.status !== 'pending', onSelect: () => run(() => denyChallenge(c.id), { success: 'Challenge denied' }) },
        ]}
      />
    </div>
  )
}
