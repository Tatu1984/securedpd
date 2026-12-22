'use client'

import * as React from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Flame, ArrowRight, Download, Eye, ShieldCheck, Siren } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { Glass, PageHeader, StatusBadge, Pill } from '@/securedpd/ui/kit'
import { buildReport } from '@/securedpd/services/ops'
import { startEvacuationFlow } from '@/securedpd/ui/emergency-actions'
import { ago, dts, downloadFile, toCsv } from '@/securedpd/lib/format'
import type { Emergency } from '@/securedpd/data/types'

export default function EmergencyPage() {
  const router = useRouter()
  const sp = useSearchParams()
  const list = useDB((d) => d.emergencies.filter((e) => !e.deletedAt))
  const active = list.find((e) => e.status === 'active')
  const onSite = useDB((d) => d.presence.length)
  const opened = React.useRef(false)
  React.useEffect(() => {
    if (sp.get('start') === '1' && !opened.current) { opened.current = true; if (active) router.replace(`/emergency/${active.id}`); else startEvacuationFlow(router) }
  }, [sp, router, active])
  return (
    <div>
      <PageHeader title="Emergency & evacuation" description="Emergency procedures take priority over routine access restrictions (BR-010)." />
      {active ? (
        <Link href={`/emergency/${active.id}`} className="mb-5 flex items-center gap-4 rounded-3xl border border-danger/40 bg-danger-bg p-6 text-danger">
          <Flame className="size-10 animate-pulse" /><div className="flex-1"><div className="text-xl font-semibold">{active.title}</div><div className="text-sm opacity-80">Started {ago(active.startedAt)} by {active.startedBy} · {Object.keys(active.safe).length} of {active.notified} marked safe</div></div><Button variant="destructive">Open muster board<ArrowRight className="size-4" /></Button>
        </Link>
      ) : (
        <Glass className="mb-5 flex flex-wrap items-center gap-5 p-6">
          <span className="grid size-14 place-items-center rounded-2xl bg-ok-bg text-ok"><ShieldCheck className="size-7" /></span>
          <div className="flex-1"><div className="text-lg font-semibold">No active emergency</div><div className="text-sm text-muted-foreground">{onSite} people and visitors are currently on site.</div></div>
          <Button variant="outline" onClick={() => startEvacuationFlow(router)}><Siren className="size-4" />Start a drill</Button>
          <Button variant="destructive" size="lg" onClick={() => startEvacuationFlow(router)}><Flame className="size-4" />Start evacuation</Button>
        </Glass>
      )}
      <DataTable<Emergency>
        title={<div className="text-sm font-semibold">Emergency & drill history</div>}
        rows={list}
        exportName="emergencies"
        exportRow={(e) => ({ title: e.title, kind: e.kind, scope: e.scope, started: e.startedAt, by: e.startedBy, closed: e.closedAt, notified: e.notified, safe: Object.keys(e.safe).length, summary: e.closeNote })}
        columns={[
          { key: 'title', header: 'Event', cell: (e) => <span><span className="block font-medium">{e.title}</span><span className="text-xs text-muted-foreground">{e.scope}</span></span> },
          { key: 'kind', header: 'Type', cell: (e) => <Pill tone={e.kind === 'drill' ? 'info' : 'danger'}>{e.kind.replace('_', ' ')}</Pill> },
          { key: 'start', header: 'Started', cell: (e) => <span className="text-xs">{dts(e.startedAt)}<span className="block text-muted-foreground">by {e.startedBy}</span></span>, sort: (e) => e.startedAt },
          { key: 'dur', header: 'Duration', cell: (e) => <span className="text-sm">{e.closedAt ? `${Math.round((new Date(e.closedAt).getTime() - new Date(e.startedAt).getTime()) / 60000)} min` : 'In progress'}</span> },
          { key: 'sum', header: 'Outcome', cell: (e) => <span className="line-clamp-2 max-w-[320px] text-sm">{e.closeNote ?? '—'}</span> },
          { key: 'status', header: 'Status', cell: (e) => <StatusBadge status={e.status === 'active' ? 'open' : 'closed'} label={e.status} /> },
        ]}
        onRowClick={(e) => router.push(`/emergency/${e.id}`)}
        rowActions={(e) => [
          { label: 'Open', icon: Eye, onSelect: () => router.push(`/emergency/${e.id}`) },
          { label: 'Download evacuation report', icon: Download, onSelect: () => downloadFile(`evacuation-${e.id}.csv`, toCsv(buildReport('emergency', {}).filter((r) => r.title === e.title))) },
        ]}
      />
    </div>
  )
}
