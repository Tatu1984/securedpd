'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { Car, CarFront, Clock, ShieldAlert, ChevronDown, Check, X, Users, MonitorSmartphone, LogOut, LogIn } from 'lucide-react'
import Link from 'next/link'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useDB } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { Kpi, ModuleNav, PageHeader, PersonCell, Pill, StatusBadge } from '@/securedpd/ui/kit'
import { sessionActions, approveSession, denySession } from '@/securedpd/ui/vehicle-session-actions'
import { simulateVehicle } from '@/securedpd/sim/engine'
import { ago, dts } from '@/securedpd/lib/format'
import type { VehicleSession } from '@/securedpd/data/types'
import { toast } from 'sonner'
import { openGateStation } from '@/securedpd/ui/gate-station'
import { useNow } from '@/securedpd/ui/use-now'

export default function GateSessions() {
  const router = useRouter()
  const sp = useSearchParams()
  const sessions = useDB((d) => d.vehicleSessions)
  const aps = useDB((d) => d.accessPoints)
  const parking = useDB((d) => d.parkingAreas)
  const occupied = parking.reduce((a, p) => a + p.bays.filter((b) => b.status === 'occupied').length, 0)
  const total = parking.reduce((a, p) => a + p.bays.length, 0)
  const held = sessions.filter((s) => s.status === 'manual_review')
  const now = useNow()
  const today = sessions.filter((s) => now - new Date(s.at).getTime() < 24 * 3600_000)
  // The register of vehicles let in at the gate (automatically or by an officer) and their exits. Reviews and
  // refusals are separate views.
  const APPROVED = ['allowed', 'manual_approved', 'exited']
  const view = (sp.get('view') ?? 'approved') as 'approved' | 'review' | 'refused' | 'all'
  const rows = view === 'all' ? sessions : sessions.filter((s) => (view === 'approved' ? APPROVED.includes(s.status) : view === 'review' ? s.status === 'manual_review' : s.status === 'denied'))
  const onSite = sessions.filter((s) => (s.status === 'allowed' || s.status === 'manual_approved') && !s.exitAt).length
  const exits24 = sessions.filter((s) => s.exitAt && now - new Date(s.exitAt).getTime() < 24 * 3600_000).length
  const dur = (a: string, b: string) => { const m = Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min` }
  const VIEWS: [typeof view, string, number][] = [['approved', 'Approved at gate', sessions.filter((s) => APPROVED.includes(s.status)).length], ['review', 'Needs review', held.length], ['refused', 'Refused', sessions.filter((s) => s.status === 'denied').length], ['all', 'All', sessions.length]]

  const sim = async (k: 'ok' | 'unknown' | 'low' | 'unregistered') => {
    const s = await simulateVehicle(k)
    toast(s.status === 'allowed' ? `${s.plate} allowed` : `${s.plate} held for review`, { description: s.reasons.join(' · ') || 'All occupants verified', action: { label: 'Open', onClick: () => router.push(`/vehicles/sessions/${s.id}`) } })
  }

  return (
    <div>
      <PageHeader
        title="Vehicle gate sessions"
        description="Every vehicle at the gate: ALPR plate read, driver and every occupant verified. A vehicle never enters just because the driver is authorised (BR-003)."
        actions={
          <div className="flex gap-2">
          <Button onClick={() => openGateStation('ap-g-2-1')}><MonitorSmartphone className="size-4" />Open gate station</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="outline"><CarFront className="size-4" />Simulate arrival<ChevronDown className="size-4" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64 rounded-xl">
              <DropdownMenuLabel className="text-xs text-muted-foreground">Gate 2 camera test</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => sim('ok')}>All occupants verified</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => sim('unknown')}>Unidentified passenger</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => sim('low')}>Low-light / partial face</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => sim('unregistered')}>Unregistered plate</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          </div>
        }
      >
        <ModuleNav base="/vehicles" counts={{ '/vehicles': held.length }} />
      </PageHeader>
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Entries in 24 h" value={today.filter((s) => s.direction === 'in' && APPROVED.includes(s.status)).length} icon={LogIn} tone="info" />
        <Kpi label="On site now" value={onSite} icon={Car} tone="ok" href="/vehicles/parking" />
        <Kpi label="Exits in 24 h" value={exits24} icon={LogOut} tone="info" />
        <Kpi label="Held for review" value={held.length} icon={ShieldAlert} tone="warn" href="/vehicles?view=review" />
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {VIEWS.map(([k, label, n]) => (
          <Link key={k} href={k === 'approved' ? '/vehicles' : `/vehicles?view=${k}`} className={cn('rounded-full border px-3 py-1 text-sm', view === k ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted')}>
            {label} <span className={cn('ml-1 text-xs', view === k ? 'opacity-80' : 'text-muted-foreground')}>{n}</span>
          </Link>
        ))}
        <span className="ml-auto text-xs text-muted-foreground">Parking {Math.round((occupied / total) * 100)}% occupied</span>
      </div>
      <DataTable<VehicleSession>
        key={view}
        rows={rows}
        exportName="gate-sessions"
        exportRow={(s) => ({ entry: s.direction === 'in' ? s.at : null, exit: s.exitAt, plate: s.plate, plateConfidence: s.plateConfidence.toFixed(2), direction: s.direction, occupants: s.occupants.length, status: s.status, reasons: s.reasons.join('; '), decidedBy: s.decidedBy, note: s.decisionNote, bay: s.bayId })}
        search={{ placeholder: 'Search plate, reason, officer…', text: (s) => `${s.plate} ${s.reasons.join(' ')} ${s.decidedBy ?? ''}` }}
        filters={view === 'approved' ? [{ key: 'onsite', label: 'On site or exited', options: [{ value: 'in', label: 'On site' }, { value: 'out', label: 'Exited' }], predicate: (s, v) => (v === 'in' ? !s.exitAt : !!s.exitAt) }] : []}
        columns={[
          { key: 'at', header: 'Entry', cell: (s) => s.direction === 'in' ? <span className="text-xs"><span className="block">{dts(s.at)}</span><span className="text-muted-foreground">{ago(s.at)}</span></span> : <span className="text-xs text-muted-foreground">No entry on record</span>, sort: (s) => s.at },
          { key: 'exit', header: 'Exit', cell: (s) => s.exitAt ? <span className="text-xs"><span className="block">{dts(s.exitAt)}</span><span className="text-muted-foreground">{s.direction === 'in' ? `stayed ${dur(s.at, s.exitAt)}` : ago(s.exitAt)}</span></span> : APPROVED.includes(s.status) ? <Pill tone="ok">On site · {dur(s.at, new Date(now).toISOString())}</Pill> : <span className="text-xs text-muted-foreground">—</span>, sort: (s) => s.exitAt ?? '' },
          { key: 'plate', header: 'Plate', cell: (s) => <span><span className="mono rounded-md border bg-white px-1.5 py-0.5 text-[12.5px] font-bold whitespace-nowrap text-black">{s.plate}</span><span className="mt-1 block text-[11px] text-muted-foreground">ALPR {Math.round(s.plateConfidence * 100)}%</span></span>, sort: (s) => s.plate },
          { key: 'gate', header: 'Gate', cell: (s) => <span className="text-xs">{aps.find((a) => a.id === s.gateId)?.name ?? 'Gate 2'} · {s.direction}</span>, hideable: true },
          { key: 'driver', header: 'Driver', cell: (s) => s.occupants[0]?.personId ? <PersonCell id={s.occupants[0].personId} /> : <span className="text-xs text-muted-foreground">Unidentified</span> },
          { key: 'occ', header: 'Occupants', cell: (s) => <span className="flex items-center gap-1.5"><Users className="size-3.5 text-muted-foreground" />{s.occupants.length}{s.occupants.some((o) => o.status === 'unknown') && <Pill tone="danger">unknown</Pill>}{s.occupants.some((o) => o.status === 'low_confidence') && <Pill tone="warn">low conf.</Pill>}</span> },
          { key: 'status', header: 'Decision', cell: (s) => <span><StatusBadge status={s.status} label={s.status === 'manual_review' ? 'Needs review' : s.status === 'manual_approved' ? 'Approved by officer' : s.status === 'exited' ? 'Exited' : s.status === 'allowed' ? 'Approved' : undefined} />{s.reasons.length > 0 && <span className="block max-w-[220px] truncate text-[11px] text-muted-foreground">{s.reasons.join(' · ')}</span>}</span>, sort: (s) => s.status },
          { key: 'bay', header: 'Bay', cell: (s) => <span className="mono text-xs whitespace-nowrap">{s.bayId ?? '—'}</span>, hideable: true },
          { key: 'quick', header: '', cell: (s) => s.status === 'manual_review' ? <span className="flex gap-1"><Button size="icon" variant="outline" className="size-8 text-ok" aria-label="Approve" onClick={(e) => { e.stopPropagation(); approveSession(s) }}><Check className="size-4" /></Button><Button size="icon" variant="outline" className="size-8 text-danger" aria-label="Refuse" onClick={(e) => { e.stopPropagation(); denySession(s) }}><X className="size-4" /></Button></span> : null },
        ]}
        getRowClass={(s) => (s.status === 'manual_review' ? 'bg-warn-bg/40' : '')}
        onRowClick={(s) => router.push(`/vehicles/sessions/${s.id}`)}
        rowActions={(s) => sessionActions(s, router)}
        empty={{ title: view === 'review' ? 'Nothing waiting for review' : view === 'refused' ? 'No refused vehicles' : 'No vehicles yet', description: 'Use “Simulate arrival” or the gate station to send a camera read.' }}
      />
      <div className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><Clock className="size-3.5" />Sessions update live from the Gate 2 ANPR and occupant cameras.</div>
    </div>
  )
}
