'use client'

import * as React from 'react'
import { Plus, Check, X, Ban, Eye, XCircle } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { useDB, db } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { ModuleNav, PageHeader, PersonCell, StatusBadge } from '@/securedpd/ui/kit'
import { ToggleGroup } from '@/securedpd/ui/toggle-group'
import { askReason, confirmDialog, openForm, run } from '@/securedpd/ui/dialogs'
import { decideAccessRequest, cancelAccessRequest, revokeGrant } from '@/securedpd/services/access'
import { grantAccessDialog } from '@/securedpd/ui/people-actions'
import { dt, ago } from '@/securedpd/lib/format'
import type { AccessRequest } from '@/securedpd/data/types'

export default function RequestsPage() {
  const router = useRouter()
  const reqs = useDB((d) => d.accessRequests.filter((r) => !r.deletedAt))
  const zones = useDB((d) => d.zones)
  const [view, setView] = React.useState('pending')
  const shown = reqs.filter((r) => view === 'all' || r.status === view)
  const zname = (id: string) => zones.find((z) => z.id === id)?.name
  const approve = async (r: AccessRequest) => { const x = await confirmDialog({ title: `Approve access to ${zname(r.zoneId)}?`, description: `${dt(r.from)} → ${dt(r.to)}. Access expires automatically.`, confirmText: 'Approve', reason: { label: 'Note (optional)' } }); if (x.ok) run(() => decideAccessRequest(r.id, true, x.reason), { success: 'Access approved', description: 'The requester was notified' }) }
  const reject = async (r: AccessRequest) => { const x = await askReason({ title: 'Reject this request?', confirmText: 'Reject', destructive: true, reasonLabel: 'Tell the requester why' }); if (x) run(() => decideAccessRequest(r.id, false, x), { success: 'Request rejected' }) }
  return (
    <div>
      <PageHeader title="Access requests" description="Temporary access to other departments and restricted zones. Approvers cannot approve their own requests." actions={<Button onClick={() => openForm({ title: 'Request access for…', fields: [{ name: 'p', label: 'Person', type: 'select', required: true, options: db().employees.filter((e) => !e.deletedAt && e.status === 'active').map((e) => ({ value: e.id, label: e.name, hint: e.empId })) }], submitText: 'Next', onSubmit: (v) => { const e = db().employees.find((x) => x.id === v.p)!; setTimeout(() => grantAccessDialog(e), 50) } })}><Plus className="size-4" />New request</Button>}>
        <ModuleNav base="/zones" counts={{ '/zones/requests': reqs.filter((r) => r.status === 'pending').length }} />
      </PageHeader>
      <DataTable<AccessRequest>
        title={<ToggleGroup value={view} onChange={setView} items={[{ value: 'pending', label: 'Pending' }, { value: 'approved', label: 'Approved' }, { value: 'rejected', label: 'Rejected' }, { value: 'all', label: 'All' }]} />}
        rows={shown}
        exportName="access-requests"
        exportRow={(r) => ({ person: db().employees.find((e) => e.id === r.personId)?.name, zone: zname(r.zoneId), from: r.from, to: r.to, justification: r.justification, status: r.status, decided: r.decidedAt, note: r.decisionNote })}
        search={{ placeholder: 'Search person, zone, justification…', text: (r) => `${db().employees.find((e) => e.id === r.personId)?.name} ${zname(r.zoneId)} ${r.justification}` }}
        columns={[
          { key: 'who', header: 'Requested by', cell: (r) => <PersonCell id={r.personId} /> },
          { key: 'zone', header: 'Zone', cell: (r) => <span className="font-medium">{zname(r.zoneId)}</span> },
          { key: 'when', header: 'Window', cell: (r) => <span className="text-xs">{dt(r.from)}<span className="block text-muted-foreground">→ {dt(r.to)}</span></span>, sort: (r) => r.from },
          { key: 'why', header: 'Justification', cell: (r) => <span className="line-clamp-2 max-w-[280px] text-sm">{r.justification}</span> },
          { key: 'approver', header: 'Approver', cell: (r) => (r.approverId ? <PersonCell id={r.approverId} /> : <span className="text-xs text-muted-foreground">Zone owner</span>), hideable: true },
          { key: 'status', header: 'Status', cell: (r) => <span><StatusBadge status={r.status} />{r.decidedAt && <span className="block text-[11px] text-muted-foreground">{ago(r.decidedAt)}</span>}</span> },
          { key: 'q', header: '', cell: (r) => (r.status === 'pending' ? <span className="flex gap-1"><Button size="icon" variant="outline" className="size-8 text-ok" aria-label="Approve" onClick={(e) => { e.stopPropagation(); approve(r) }}><Check className="size-4" /></Button><Button size="icon" variant="outline" className="size-8 text-danger" aria-label="Reject" onClick={(e) => { e.stopPropagation(); reject(r) }}><X className="size-4" /></Button></span> : null) },
        ]}
        rowActions={(r) => [
          { label: 'Approve…', icon: Check, hidden: r.status !== 'pending', onSelect: () => approve(r) },
          { label: 'Reject…', icon: X, hidden: r.status !== 'pending', onSelect: () => reject(r) },
          { label: 'Cancel request', icon: XCircle, hidden: r.status !== 'pending', onSelect: () => run(() => cancelAccessRequest(r.id), { success: 'Request cancelled' }) },
          { label: 'Revoke access now…', icon: Ban, destructive: true, hidden: r.status !== 'approved', onSelect: async () => { const x = await askReason({ title: 'Revoke this temporary access?', confirmText: 'Revoke', destructive: true }); if (x) run(() => revokeGrant(r.id, x), { success: 'Access revoked' }) } },
          { label: 'Open person', icon: Eye, onSelect: () => router.push(`/people/${r.personId}?tab=access`) },
        ]}
        empty={{ title: view === 'pending' ? 'No pending requests' : 'No requests' }}
      />
    </div>
  )
}
