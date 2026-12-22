'use client'

import * as React from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Siren, Plus, Columns3, Table2, Timer, AlertOctagon, CheckCircle2, Clock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { Glass, Kpi, PageHeader, Pill, RowMenu, StatusBadge, Avatar } from '@/securedpd/ui/kit'
import { ToggleGroup } from '@/securedpd/ui/toggle-group'
import { incidentActions } from '@/securedpd/ui/incident-actions'
import { raiseIncidentDialog, INCIDENT_TYPES } from '@/securedpd/ui/incident-dialogs'
import { ago, dts } from '@/securedpd/lib/format'
import type { Incident } from '@/securedpd/data/types'
import { cn } from '@/lib/utils'

const COLS: { id: string; label: string; statuses: Incident['status'][] }[] = [
  { id: 'open', label: 'Open', statuses: ['open'] },
  { id: 'ack', label: 'Acknowledged', statuses: ['acknowledged'] },
  { id: 'inv', label: 'Investigating', statuses: ['investigating'] },
  { id: 'done', label: 'Resolved', statuses: ['confirmed', 'false_positive', 'closed'] },
]
const SEV_BAR = { critical: 'bg-danger', high: 'bg-warn', medium: 'bg-info', low: 'bg-muted-foreground/40' }

export default function IncidentsPage() {
  const router = useRouter()
  const sp = useSearchParams()
  const incidents = useDB((d) => d.incidents.filter((i) => !i.deletedAt))
  const zones = useDB((d) => d.zones)
  const employees = useDB((d) => d.employees)
  const [view, setView] = React.useState('board')
  const [sev, setSev] = React.useState('all')
  const opened = React.useRef(false)
  React.useEffect(() => { if (sp.get('new') === '1' && !opened.current) { opened.current = true; raiseIncidentDialog(router) } }, [sp, router])
  const list = incidents.filter((i) => sev === 'all' || i.severity === sev)
  const active = incidents.filter((i) => ['open', 'acknowledged', 'investigating'].includes(i.status))
  const breached = active.filter((i) => new Date(i.slaDue) < new Date())

  return (
    <div>
      <PageHeader title="Incidents" description="Security events that need a human: unknown people, tailgating, unauthorised companions, vehicle exceptions, account risks." actions={<><ToggleGroup value={sev} onChange={setSev} items={[{ value: 'all', label: 'All' }, { value: 'critical', label: 'Critical' }, { value: 'high', label: 'High' }, { value: 'medium', label: 'Medium' }, { value: 'low', label: 'Low' }]} /><ToggleGroup value={view} onChange={setView} items={[{ value: 'board', label: 'Board', icon: Columns3 }, { value: 'table', label: 'Table', icon: Table2 }]} /><Button onClick={() => raiseIncidentDialog(router)}><Plus className="size-4" />Raise incident</Button></>} />
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Active" value={active.length} icon={Siren} tone="danger" />
        <Kpi label="Critical" value={active.filter((i) => i.severity === 'critical').length} icon={AlertOctagon} tone="danger" />
        <Kpi label="SLA breached" value={breached.length} icon={Timer} tone="warn" />
        <Kpi label="Resolved (all time)" value={incidents.length - active.length} icon={CheckCircle2} tone="ok" />
      </div>
      {view === 'board' ? (
        <div className="grid gap-3 lg:grid-cols-4">
          {COLS.map((c) => {
            const items = list.filter((i) => c.statuses.includes(i.status))
            return (
              <Glass key={c.id} className="flex max-h-[70vh] flex-col p-3">
                <div className="mb-2 flex items-center gap-2 px-1 text-sm font-semibold">{c.label}<Pill>{items.length}</Pill></div>
                <div className="-mx-1 flex-1 space-y-2 overflow-y-auto px-1 scrollbar-thin">
                  {items.map((i) => {
                    const late = new Date(i.slaDue) < new Date() && c.id !== 'done'
                    const assignee = employees.find((e) => e.id === i.assigneeId)
                    return (
                      <Link key={i.id} href={`/incidents/${i.id}`} className="relative block overflow-hidden rounded-xl border bg-card-solid p-3 pl-4 transition hover:-translate-y-0.5 hover:shadow-lg">
                        <span className={cn('absolute inset-y-0 left-0 w-1', SEV_BAR[i.severity])} />
                        <div className="flex items-start gap-2">
                          <div className="min-w-0 flex-1"><div className="text-[11px] text-muted-foreground">#{i.number} · {INCIDENT_TYPES.find(([t]) => t === i.type)?.[1]}</div><div className="mt-0.5 line-clamp-2 text-[13px] font-semibold">{i.title}</div></div>
                          <div onClick={(e) => e.preventDefault()}><RowMenu actions={incidentActions(i, router)} /></div>
                        </div>
                        <div className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
                          <Pill tone={i.severity === 'critical' ? 'danger' : i.severity === 'high' ? 'warn' : 'info'}>{i.severity}</Pill>
                          <span className="truncate">{zones.find((z) => z.id === i.zoneId)?.name ?? '—'}</span>
                          <span className="ml-auto flex items-center gap-1">{assignee && <Avatar name={assignee.name} size={18} />}<Clock className="size-3" />{ago(i.createdAt)}</span>
                        </div>
                        {late && <div className="mt-1.5 text-[11px] font-semibold text-danger">SLA breached {ago(i.slaDue)}</div>}
                      </Link>
                    )
                  })}
                  {items.length === 0 && <div className="rounded-xl border border-dashed p-6 text-center text-xs text-muted-foreground">Nothing here</div>}
                </div>
              </Glass>
            )
          })}
        </div>
      ) : (
        <DataTable<Incident>
          rows={list}
          exportName="incidents"
          exportRow={(i) => ({ number: i.number, title: i.title, type: i.type, severity: i.severity, status: i.status, zone: zones.find((z) => z.id === i.zoneId)?.name, raised: i.createdAt, slaDue: i.slaDue, assignee: employees.find((e) => e.id === i.assigneeId)?.name, escalationLevel: i.escalationLevel })}
          search={{ placeholder: 'Search incidents…', text: (i) => `${i.number} ${i.title} ${i.description}` }}
          filters={[
            { key: 'status', label: 'Statuses', options: ['open', 'acknowledged', 'investigating', 'confirmed', 'false_positive', 'closed'].map((s) => ({ value: s, label: s.replace('_', ' ') })), predicate: (i, v) => i.status === v },
            { key: 'type', label: 'Types', options: INCIDENT_TYPES.map(([v, l]) => ({ value: v, label: l })), predicate: (i, v) => i.type === v },
          ]}
          columns={[
            { key: 'n', header: '#', cell: (i) => <span className="mono text-xs">{i.number}</span>, sort: (i) => i.number },
            { key: 'title', header: 'Incident', cell: (i) => <span><span className="block font-medium">{i.title}</span><span className="text-xs text-muted-foreground">{zones.find((z) => z.id === i.zoneId)?.name}</span></span> },
            { key: 'sev', header: 'Severity', cell: (i) => <StatusBadge status={i.severity} />, sort: (i) => ['critical', 'high', 'medium', 'low'].indexOf(i.severity) },
            { key: 'status', header: 'Status', cell: (i) => <StatusBadge status={i.status} />, sort: (i) => i.status },
            { key: 'raised', header: 'Raised', cell: (i) => <span className="text-xs">{dts(i.createdAt)}</span>, sort: (i) => i.createdAt },
            { key: 'sla', header: 'SLA', cell: (i) => (['open', 'acknowledged', 'investigating'].includes(i.status) ? <span className={new Date(i.slaDue) < new Date() ? 'text-xs font-semibold text-danger' : 'text-xs'}>{new Date(i.slaDue) < new Date() ? `breached ${ago(i.slaDue)}` : `due ${ago(i.slaDue)}`}</span> : <span className="text-xs text-muted-foreground">—</span>) },
          ]}
          onRowClick={(i) => router.push(`/incidents/${i.id}`)}
          rowActions={(i) => incidentActions(i, router)}
        />
      )}
    </div>
  )
}
