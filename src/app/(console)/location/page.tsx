'use client'

import * as React from 'react'
import Link from 'next/link'
import { Search, MapPin, Users, DoorOpen, ShieldAlert, X, Crosshair } from 'lucide-react'
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { Avatar, CardTitle, Glass, Kpi, PageHeader, Pill } from '@/securedpd/ui/kit'
import { FloorMap } from '@/securedpd/ui/floor-map'
import { logSensitiveView } from '@/securedpd/services/audit-admin'
import { ago } from '@/securedpd/lib/format'
import { cn } from '@/lib/utils'

const CONF = { confirmed: { tone: 'ok', label: 'Confirmed presence', hint: 'Verified at an access point or by face match' }, detected: { tone: 'info', label: 'Detected in zone', hint: 'Seen by a camera or beacon, not at a door' }, estimated: { tone: 'muted', label: 'Estimated location', hint: 'Inferred from Wi-Fi — least reliable' } } as const

export default function LocationPage() {
  const presence = useDB((d) => d.presence.filter((p) => !p.deletedAt))
  const employees = useDB((d) => d.employees)
  const zones = useDB((d) => d.zones)
  const departments = useDB((d) => d.departments)
  const restricted = presence.filter((p) => ['restricted', 'high_security'].includes(zones.find((z) => z.id === p.zoneId)?.classification ?? ''))
  const [q, setQ] = React.useState('')
  const [sel, setSel] = React.useState<string | null>(null)
  const results = q.trim().length > 1 ? employees.filter((e) => !e.deletedAt && e.name.toLowerCase().includes(q.toLowerCase())).slice(0, 6) : []
  const selP = presence.find((p) => p.personId === sel)
  const selE = employees.find((e) => e.id === sel)
  const selZ = zones.find((z) => z.id === selP?.zoneId)
  const byDept = departments.filter((d) => !d.parentId && !d.deletedAt).map((d) => ({ name: d.code, count: presence.filter((p) => employees.find((e) => e.id === p.personId)?.departmentId === d.id).length }))
  const rooms = zones.filter((z) => z.name.startsWith('Conference') || z.name === 'Board Room' || z.classification === 'private')

  const locate = (id: string) => {
    const e = employees.find((x) => x.id === id)!
    logSensitiveView('location', id, `Located ${e.name}`)
    setSel(id); setQ('')
  }

  return (
    <div>
      <PageHeader title="Live location" description="Where people were last verified. Confirmed, detected and estimated locations are never shown as equally reliable. Washrooms and private zones show counts only." />
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="People tracked on site" value={presence.filter((p) => p.personId).length} icon={Users} tone="info" />
        <Kpi label="Visitors on site" value={presence.filter((p) => p.visitId).length} icon={Users} tone="violet" />
        <Kpi label="In restricted zones" value={restricted.length} icon={ShieldAlert} tone="warn" />
        <Kpi label="Confirmed at a door" value={presence.filter((p) => p.confidence === 'confirmed').length} icon={DoorOpen} tone="ok" />
      </div>
      <div className="grid gap-4 xl:grid-cols-[320px_1fr_340px]">
        <Glass className="p-4">
          <CardTitle icon={Crosshair}>Find a person</CardTitle>
          <div className="relative"><Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a name…" className="pl-9" /></div>
          {results.length > 0 && <div className="mt-2 space-y-1">{results.map((e) => <button key={e.id} onClick={() => locate(e.id)} className="flex w-full items-center gap-2 rounded-lg p-2 text-left text-sm hover:bg-muted"><Avatar name={e.name} size={26} />{e.name}<span className="ml-auto text-xs text-muted-foreground">{e.empId}</span></button>)}</div>}
          {selE ? (
            <div className="mt-4 rounded-xl border p-3">
              <div className="flex items-center gap-2"><Avatar name={selE.name} size={36} /><div className="flex-1"><Link href={`/people/${selE.id}`} className="font-semibold hover:underline">{selE.name}</Link><div className="text-xs text-muted-foreground">{selE.designation}</div></div><Button size="icon" variant="ghost" className="size-7" onClick={() => setSel(null)} aria-label="Clear"><X className="size-4" /></Button></div>
              {selP && selZ ? (
                <div className="mt-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-sm"><MapPin className="size-4 text-primary" /><b>{selZ.classification === 'private' ? 'Private area (not shown by name)' : selZ.name}</b></div>
                  <div className="text-xs text-muted-foreground">{selZ.building} · {selZ.floor === 'G' ? 'Ground' : `Floor ${selZ.floor}`} · {ago(selP.at)} · via {selP.source}</div>
                  <div className="space-y-1">{(['confirmed', 'detected', 'estimated'] as const).map((c) => <div key={c} className={cn('flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs', selP.confidence === c ? 'bg-accent font-semibold' : 'opacity-50')}><Pill tone={CONF[c].tone}>{CONF[c].label}</Pill><span className="truncate">{CONF[c].hint}</span></div>)}</div>
                </div>
              ) : <p className="mt-3 text-sm text-muted-foreground">Not on site — last exit recorded at the gate.</p>}
              <p className="mt-3 text-[11px] text-muted-foreground">This lookup was recorded in the sensitive-access log.</p>
            </div>
          ) : <p className="mt-4 text-xs text-muted-foreground">Search to see a person’s last confirmed location. Every lookup is logged.</p>}
          <div className="mt-5"><div className="mb-2 text-xs font-semibold text-muted-foreground uppercase">In restricted zones now</div><div className="max-h-56 space-y-1 overflow-y-auto scrollbar-thin">{restricted.filter((p) => p.personId).slice(0, 20).map((p) => <button key={p.id} onClick={() => locate(p.personId!)} className="flex w-full items-center gap-2 rounded-lg p-1.5 text-left text-xs hover:bg-muted"><Avatar name={employees.find((e) => e.id === p.personId)?.name ?? '?'} size={20} /><span className="flex-1 truncate">{employees.find((e) => e.id === p.personId)?.name}</span><span className="truncate text-muted-foreground">{zones.find((z) => z.id === p.zoneId)?.name}</span></button>)}</div></div>
        </Glass>
        <Glass className="p-4">
          <CardTitle icon={MapPin}>Floor plan</CardTitle>
          <FloorMap height={440} highlightPersonId={sel} building={selZ?.building} floor={selZ?.floor} />
        </Glass>
        <div className="space-y-4">
          <Glass className="p-4">
            <CardTitle icon={Users}>Occupancy by department</CardTitle>
            <div className="h-52"><ResponsiveContainer width="100%" height="100%"><BarChart data={byDept} layout="vertical" margin={{ left: 0, right: 10 }}><XAxis type="number" hide /><YAxis dataKey="name" type="category" width={40} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} /><Tooltip contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 12, fontSize: 12 }} /><Bar dataKey="count" fill="var(--chart-1)" radius={[0, 6, 6, 0]} /></BarChart></ResponsiveContainer></div>
          </Glass>
          <Glass className="p-4">
            <CardTitle>Rooms & private areas</CardTitle>
            <div className="space-y-1.5">{rooms.map((z) => { const n = presence.filter((p) => p.zoneId === z.id).length; return <div key={z.id} className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm"><span>{z.name}</span>{z.classification === 'private' ? <Pill tone="violet">{n} · count only</Pill> : <Pill tone={n ? 'warn' : 'ok'}>{n ? `In use · ${n}` : 'Free'}</Pill>}</div> })}</div>
          </Glass>
        </div>
      </div>
    </div>
  )
}
