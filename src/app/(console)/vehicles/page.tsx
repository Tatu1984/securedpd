'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { Car, CarFront, Clock, ShieldAlert, ParkingSquare, ChevronDown, Check, X, Users, MonitorSmartphone } from 'lucide-react'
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
        <Kpi label="Entries in 24 h" value={today.filter((s) => s.direction === 'in').length} icon={Car} tone="info" />
        <Kpi label="Held for review" value={held.length} icon={ShieldAlert} tone="warn" />
        <Kpi label="Refused" value={today.filter((s) => s.status === 'denied').length} icon={X} tone="danger" />
        <Kpi label="Parking occupancy" value={Math.round((occupied / total) * 100)} suffix="%" icon={ParkingSquare} tone="ok" href="/vehicles/parking" />
      </div>
      <DataTable<VehicleSession>
        rows={sessions}
        initialFilters={sp.get('status') ? { status: sp.get('status')! } : undefined}
        exportName="gate-sessions"
        exportRow={(s) => ({ time: s.at, plate: s.plate, plateConfidence: s.plateConfidence.toFixed(2), direction: s.direction, occupants: s.occupants.length, status: s.status, reasons: s.reasons.join('; '), decidedBy: s.decidedBy, note: s.decisionNote, bay: s.bayId })}
        search={{ placeholder: 'Search plate, reason, officer…', text: (s) => `${s.plate} ${s.reasons.join(' ')} ${s.decidedBy ?? ''}` }}
        filters={[{ key: 'status', label: 'Statuses', options: ['allowed', 'manual_review', 'manual_approved', 'denied', 'exited'].map((v) => ({ value: v, label: v.replace('_', ' ') })), predicate: (s, v) => s.status === v }]}
        columns={[
          { key: 'at', header: 'Time', cell: (s) => <span className="text-xs"><span className="block">{dts(s.at)}</span><span className="text-muted-foreground">{ago(s.at)}</span></span>, sort: (s) => s.at },
          { key: 'plate', header: 'Plate', cell: (s) => <span><span className="mono rounded-md border bg-white px-1.5 py-0.5 text-[12.5px] font-bold text-black">{s.plate}</span><span className="mt-1 block text-[11px] text-muted-foreground">ALPR {Math.round(s.plateConfidence * 100)}%</span></span>, sort: (s) => s.plate },
          { key: 'gate', header: 'Gate', cell: (s) => <span className="text-xs">{aps.find((a) => a.id === s.gateId)?.name ?? 'Gate 2'} · {s.direction}</span>, hideable: true },
          { key: 'driver', header: 'Driver', cell: (s) => s.occupants[0]?.personId ? <PersonCell id={s.occupants[0].personId} /> : <span className="text-xs text-muted-foreground">Unidentified</span> },
          { key: 'occ', header: 'Occupants', cell: (s) => <span className="flex items-center gap-1.5"><Users className="size-3.5 text-muted-foreground" />{s.occupants.length}{s.occupants.some((o) => o.status === 'unknown') && <Pill tone="danger">unknown</Pill>}{s.occupants.some((o) => o.status === 'low_confidence') && <Pill tone="warn">low conf.</Pill>}</span> },
          { key: 'status', header: 'Decision', cell: (s) => <span><StatusBadge status={s.status} label={s.status === 'manual_review' ? 'Needs review' : s.status === 'manual_approved' ? 'Approved by officer' : undefined} />{s.reasons.length > 0 && <span className="block max-w-[220px] truncate text-[11px] text-muted-foreground">{s.reasons.join(' · ')}</span>}</span>, sort: (s) => s.status },
          { key: 'bay', header: 'Bay', cell: (s) => <span className="mono text-xs">{s.bayId ?? '—'}</span>, hideable: true },
          { key: 'quick', header: '', cell: (s) => s.status === 'manual_review' ? <span className="flex gap-1"><Button size="icon" variant="outline" className="size-8 text-ok" aria-label="Approve" onClick={(e) => { e.stopPropagation(); approveSession(s) }}><Check className="size-4" /></Button><Button size="icon" variant="outline" className="size-8 text-danger" aria-label="Refuse" onClick={(e) => { e.stopPropagation(); denySession(s) }}><X className="size-4" /></Button></span> : null },
        ]}
        getRowClass={(s) => (s.status === 'manual_review' ? 'bg-warn-bg/40' : '')}
        onRowClick={(s) => router.push(`/vehicles/sessions/${s.id}`)}
        rowActions={(s) => sessionActions(s, router)}
        empty={{ title: 'No gate sessions', description: 'Use “Simulate arrival” to send a camera read.' }}
      />
      <div className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><Clock className="size-3.5" />Sessions update live from the Gate 2 ANPR and occupant cameras.</div>
    </div>
  )
}
