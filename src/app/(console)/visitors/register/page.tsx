'use client'

import { useRouter } from 'next/navigation'
import { UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { Avatar, ModuleNav, PageHeader, PersonCell, StatusBadge } from '@/securedpd/ui/kit'
import { registerVisitDialog, visitActions } from '@/securedpd/ui/visitor-actions'
import { dt } from '@/securedpd/lib/format'
import type { Visit } from '@/securedpd/data/types'

export default function VisitorRegister() {
  const router = useRouter()
  const visits = useDB((d) => d.visits.filter((v) => !v.deletedAt))
  const visitors = useDB((d) => d.visitors)
  const employees = useDB((d) => d.employees)
  const vis = (v: Visit) => visitors.find((x) => x.id === v.visitorId)
  return (
    <div>
      <PageHeader title="Visitor register" description="Every visit, past and upcoming. The register export is recorded in the audit trail." actions={<Button onClick={() => registerVisitDialog(router)}><UserPlus className="size-4" />Register visitor</Button>}>
        <ModuleNav base="/visitors" />
      </PageHeader>
      <DataTable<Visit>
        rows={visits}
        initialSort={{ key: 'date', dir: 'desc' }}
        exportName="visitor-register"
        exportRow={(v) => ({ date: v.date, visitor: vis(v)?.name, company: vis(v)?.company, phone: vis(v)?.phone, idType: vis(v)?.idType, host: employees.find((e) => e.id === v.hostId)?.name, purpose: v.purpose, window: `${v.start}-${v.end}`, status: v.status, checkIn: v.checkInAt, checkOut: v.checkOutAt, pass: v.passCode })}
        search={{ placeholder: 'Search visitor, company, host, purpose…', text: (v) => `${vis(v)?.name} ${vis(v)?.company} ${employees.find((e) => e.id === v.hostId)?.name} ${v.purpose}` }}
        filters={[{ key: 'status', label: 'Statuses', options: ['pending', 'approved', 'checked_in', 'checked_out', 'rejected', 'revoked', 'expired', 'cancelled'].map((s) => ({ value: s, label: s.replace('_', ' ') })), predicate: (v, s) => v.status === s }]}
        columns={[
          { key: 'date', header: 'Date', cell: (v) => <span className="text-sm">{v.date}<span className="block text-xs text-muted-foreground">{v.start}–{v.end}</span></span>, sort: (v) => v.date + v.start },
          { key: 'visitor', header: 'Visitor', cell: (v) => <span className="flex items-center gap-2"><Avatar name={vis(v)?.name ?? '?'} size={28} /><span><span className="block font-medium leading-tight">{vis(v)?.name}</span><span className="text-xs text-muted-foreground">{vis(v)?.company}</span></span></span>, sort: (v) => vis(v)?.name ?? '' },
          { key: 'host', header: 'Host', cell: (v) => <PersonCell id={v.hostId} /> },
          { key: 'purpose', header: 'Purpose', cell: (v) => v.purpose },
          { key: 'in', header: 'In / out', cell: (v) => <span className="text-xs">{dt(v.checkInAt)}<span className="block text-muted-foreground">{dt(v.checkOutAt)}</span></span>, hideable: true },
          { key: 'status', header: 'Status', cell: (v) => <StatusBadge status={v.status} />, sort: (v) => v.status },
        ]}
        onRowClick={(v) => router.push(`/visitors/${v.id}`)}
        rowActions={(v) => visitActions(v, router)}
      />
    </div>
  )
}
