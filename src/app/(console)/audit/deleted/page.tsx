'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { Trash2, Undo2, Check, X, Eye, Clock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB, usePersona } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { Avatar, CardTitle, Glass, Kpi, ModuleNav, PageHeader, Pill, StatusBadge } from '@/securedpd/ui/kit'
import { askReason, confirmDialog, run } from '@/securedpd/ui/dialogs'
import { openAuditRecord } from '@/securedpd/ui/audit-list'
import { deletedRecords, requestRestore, decideRestore } from '@/securedpd/services/audit-admin'
import { ago, dts } from '@/securedpd/lib/format'
import { useNow } from '@/securedpd/ui/use-now'

type Row = ReturnType<typeof deletedRecords>[number] & { id: string }

export default function DeletedRecords() {
  const router = useRouter()
  const persona = usePersona()
  const audit = useDB((d) => d.audit)
  const reqs = useDB((d) => d.restoreRequests)
  // recompute when audit or restore requests change
  const now = useNow()
  const rows: Row[] = React.useMemo(() => deletedRecords().map((r) => ({ ...r, id: r.audit.id })), [audit, reqs]) // eslint-disable-line react-hooks/exhaustive-deps
  const pending = reqs.filter((r) => r.status === 'pending')
  const canDecide = ['institution_admin', 'super_admin'].includes(persona.role)

  const ask = async (r: Row) => {
    const note = await askReason({ title: `Request restore of ${r.audit.entity.label}?`, description: 'A different Institutional or Super Administrator must approve (maker-checker). The record comes back with its original ID and history.', confirmText: 'Request restore', reasonLabel: 'Why should it be restored?' })
    if (note) run(() => requestRestore(r.audit.id, note), { success: 'Restore requested', description: 'Waiting for a second administrator' })
  }

  return (
    <div>
      <PageHeader title="Deleted records" description="Who deleted what, when, from which IP and device, and why. Nothing is hard-deleted by users (BR-014); restores need a second administrator.">
        <ModuleNav base="/audit" />
      </PageHeader>
      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <Kpi label="Deleted records" value={rows.length} icon={Trash2} tone="warn" />
        <Kpi label="Restore requests pending" value={pending.length} icon={Clock} tone="info" />
        <Kpi label="Deleted in 24 h" value={rows.filter((r) => now - new Date(r.audit.at).getTime() < 86400_000).length} icon={Trash2} tone="danger" />
      </div>

      {pending.length > 0 && (
        <Glass className="mb-4 p-4">
          <CardTitle icon={Undo2}>Restore requests waiting for approval</CardTitle>
          <div className="space-y-2">
            {pending.map((q) => (
              <div key={q.id} className="flex flex-wrap items-center gap-3 rounded-xl border p-3">
                <Avatar name={q.requestedBy.name} size={30} />
                <div className="min-w-0 flex-1"><div className="text-sm"><b>{q.requestedBy.name}</b> wants to restore {q.entityType} <b>{q.entityLabel}</b></div><div className="text-xs text-muted-foreground">“{q.note}” · {ago(q.createdAt)}</div></div>
                {q.requestedBy.id === persona.employeeId ? <Pill tone="info">Your request — needs another admin</Pill> : canDecide ? (
                  <>
                    <Button size="sm" onClick={async () => { const r = await confirmDialog({ title: `Approve restore of ${q.entityLabel}?`, confirmText: 'Approve & restore', reason: { label: 'Approval note (optional)' } }); if (r.ok) run(() => decideRestore(q.id, true, r.reason), { success: `${q.entityLabel} restored` }) }}><Check className="size-4" />Approve</Button>
                    <Button size="sm" variant="outline" onClick={async () => { const r = await askReason({ title: 'Reject restore?', confirmText: 'Reject', destructive: true }); if (r) run(() => decideRestore(q.id, false, r), { success: 'Restore rejected' }) }}><X className="size-4" />Reject</Button>
                  </>
                ) : <Pill tone="muted">Needs an Institutional / Super Administrator</Pill>}
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Tip: switch persona (bottom-left) to approve as a different administrator.</p>
        </Glass>
      )}

      <DataTable<Row>
        rows={rows}
        exportName="deleted-records"
        exportRow={(r) => ({ deletedAt: r.audit.at, type: r.audit.entity.type, record: r.audit.entity.label, deletedBy: r.audit.actor.name, role: r.audit.actor.role, reason: r.audit.reason, ip: r.audit.ip, city: r.audit.geo.city, device: r.audit.deviceLabel, restorePending: !!r.pending })}
        search={{ placeholder: 'Search record, person, IP, reason…', text: (r) => `${r.audit.entity.label} ${r.audit.actor.name} ${r.audit.ip} ${r.audit.reason}` }}
        filters={[{ key: 'type', label: 'Record types', options: [...new Set(rows.map((r) => r.audit.entity.type))].map((t) => ({ value: t, label: t.replace('_', ' ') })), predicate: (r, v) => r.audit.entity.type === v }]}
        columns={[
          { key: 'what', header: 'What was deleted', cell: (r) => <span><span className="block font-medium">{r.audit.entity.label}</span><span className="text-xs text-muted-foreground capitalize">{r.audit.entity.type.replace('_', ' ')}</span></span> },
          { key: 'who', header: 'Deleted by', cell: (r) => <span className="flex items-center gap-2"><Avatar name={r.audit.actor.name} size={26} /><span className="text-sm">{r.audit.actor.name}</span></span>, sort: (r) => r.audit.actor.name },
          { key: 'when', header: 'When', cell: (r) => <span className="text-xs">{dts(r.audit.at)}<span className="block text-muted-foreground">{ago(r.audit.at)}</span></span>, sort: (r) => r.audit.at },
          { key: 'where', header: 'From where', cell: (r) => <span className="mono text-xs">{r.audit.ip}<span className="block text-muted-foreground">{r.audit.deviceLabel}</span></span> },
          { key: 'why', header: 'Reason', cell: (r) => <span className="line-clamp-2 max-w-[240px] text-sm">“{r.audit.reason}”</span> },
          { key: 'st', header: '', cell: (r) => (r.pending ? <StatusBadge status="pending" label="Restore pending" /> : null) },
        ]}
        rowActions={(r) => [
          { label: 'View audit record', icon: Eye, onSelect: () => openAuditRecord(r.audit) },
          { label: 'Request restore…', icon: Undo2, hidden: !!r.pending, onSelect: () => ask(r) },
          { label: 'Open record', icon: Eye, hidden: !['employee', 'vehicle', 'visitor', 'zone', 'camera', 'incident'].includes(r.audit.entity.type), onSelect: () => router.push({ employee: `/people/${r.audit.entity.id}`, vehicle: `/vehicles/register/${r.audit.entity.id}`, visitor: `/visitors/people/${r.audit.entity.id}`, zone: `/zones/${r.audit.entity.id}`, camera: `/cameras/${r.audit.entity.id}`, incident: `/incidents/${r.audit.entity.id}` }[r.audit.entity.type as 'employee']) },
        ]}
        empty={{ title: 'No deleted records', description: 'Deleted records appear here with who, when, where and why.' }}
      />
    </div>
  )
}
