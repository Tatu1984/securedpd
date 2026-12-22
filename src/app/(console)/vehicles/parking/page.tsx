'use client'

import * as React from 'react'
import Link from 'next/link'
import { Plus, ParkingSquare, Lock, Unlock, Bookmark, Eraser, Car, PlusSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useDB } from '@/securedpd/data/store'
import { CardTitle, Glass, Meter, ModuleNav, PageHeader, Pill, RowMenu } from '@/securedpd/ui/kit'
import { confirmDialog, openForm, run } from '@/securedpd/ui/dialogs'
import { setBayStatus, addBays, createParkingArea } from '@/securedpd/services/vehicles'
import type { Bay, ParkingArea } from '@/securedpd/data/types'
import { cn } from '@/lib/utils'

const BAY_STYLE: Record<Bay['status'], string> = {
  free: 'border-ok/40 bg-ok-bg text-ok',
  occupied: 'border-border bg-muted text-muted-foreground',
  reserved: 'border-info/40 bg-info-bg text-info',
  blocked: 'border-danger/40 bg-danger-bg text-danger',
}

function BayCell({ area, bay }: { area: ParkingArea; bay: Bay }) {
  const vehicle = useDB((d) => d.vehicles.find((v) => v.plate === bay.plate))
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className={cn('flex h-12 flex-col items-center justify-center rounded-lg border text-[10px] font-semibold transition hover:scale-[1.04]', BAY_STYLE[bay.status])} aria-label={`Bay ${bay.code} ${bay.status}`}>
          {bay.code}
          {bay.status === 'occupied' && <Car className="mt-0.5 size-3.5" />}
          {bay.status === 'reserved' && <span className="max-w-full truncate px-1 text-[9px] font-medium">{bay.reservedFor}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-60 rounded-xl p-3">
        <div className="flex items-center justify-between"><div className="font-semibold">Bay {bay.code}</div><Pill tone={bay.status === 'free' ? 'ok' : bay.status === 'blocked' ? 'danger' : bay.status === 'reserved' ? 'info' : 'muted'}>{bay.status}</Pill></div>
        <div className="mt-1 text-xs text-muted-foreground">{area.name} · level {area.level}</div>
        {bay.plate && <div className="mt-2 text-sm">Parked: {vehicle ? <Link href={`/vehicles/register/${vehicle.id}`} className="mono font-semibold text-primary hover:underline">{bay.plate}</Link> : <span className="mono">{bay.plate}</span>}</div>}
        <div className="mt-3 grid gap-1.5">
          {bay.status !== 'reserved' && <Button size="sm" variant="outline" className="justify-start" onClick={() => openForm({ title: `Reserve bay ${bay.code}`, fields: [{ name: 'for', label: 'Reserved for', required: true, placeholder: 'e.g. Board visit, EV charging, CSO' }], onSubmit: (v) => run(() => setBayStatus(area.id, bay.id, 'reserved', String(v.for)), { success: `Bay ${bay.code} reserved` }) })}><Bookmark className="size-3.5" />Reserve</Button>}
          {bay.status !== 'free' && <Button size="sm" variant="outline" className="justify-start" onClick={async () => { if (bay.status === 'occupied') { const r = await confirmDialog({ title: `Clear bay ${bay.code}?`, description: `Use when ${bay.plate} has left but the exit was not read.`, confirmText: 'Clear bay' }); if (!r.ok) return } run(() => setBayStatus(area.id, bay.id, 'free'), { success: `Bay ${bay.code} is free` }) }}><Eraser className="size-3.5" />Mark free</Button>}
          {bay.status !== 'blocked' ? <Button size="sm" variant="outline" className="justify-start text-danger" onClick={() => run(() => setBayStatus(area.id, bay.id, 'blocked'), { success: `Bay ${bay.code} blocked`, undo: () => setBayStatus(area.id, bay.id, 'free') })}><Lock className="size-3.5" />Block (maintenance)</Button> : <Button size="sm" variant="outline" className="justify-start" onClick={() => run(() => setBayStatus(area.id, bay.id, 'free'), { success: `Bay ${bay.code} unblocked` })}><Unlock className="size-3.5" />Unblock</Button>}
        </div>
      </PopoverContent>
    </Popover>
  )
}

export default function ParkingPage() {
  const areas = useDB((d) => d.parkingAreas.filter((a) => !a.deletedAt))
  const [sel, setSel] = React.useState(areas[0]?.id)
  const area = areas.find((a) => a.id === sel) ?? areas[0]
  const count = (a: ParkingArea, s: Bay['status']) => a.bays.filter((b) => b.status === s).length
  return (
    <div>
      <PageHeader title="Parking" description="Bays are allocated automatically when a vehicle is approved at the gate. Click any bay to reserve, free or block it." actions={<Button onClick={() => openForm({ title: 'Add a parking area', fields: [{ name: 'name', label: 'Name', required: true }, { name: 'level', label: 'Level', required: true, placeholder: 'B3' }, { name: 'kind', label: 'Type', type: 'select', required: true, options: [{ value: 'employee', label: 'Employee' }, { value: 'visitor', label: 'Visitor' }, { value: 'vip', label: 'VIP' }, { value: 'service', label: 'Service' }] }, { name: 'bays', label: 'Number of bays', type: 'number', required: true, min: 1, max: 300 }], initial: { kind: 'employee', bays: 20 }, onSubmit: (v) => run(() => createParkingArea(String(v.name), String(v.level), v.kind, Number(v.bays)), { success: (a) => `${a.name} added` }) })}><Plus className="size-4" />Add area</Button>}>
        <ModuleNav base="/vehicles" />
      </PageHeader>
      <div className="mb-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {areas.map((a) => {
          const occ = count(a, 'occupied') / a.bays.length
          return (
            <button key={a.id} onClick={() => setSel(a.id)} className={cn('glass rounded-2xl p-4 text-left transition', area?.id === a.id && 'ring-2 ring-primary/50')}>
              <div className="flex items-center gap-2 text-sm font-semibold"><ParkingSquare className="size-4 text-primary" />{a.name}<Pill className="ml-auto capitalize">{a.kind}</Pill></div>
              <div className="mt-2 text-2xl font-semibold">{count(a, 'free')} <span className="text-sm font-normal text-muted-foreground">free of {a.bays.length}</span></div>
              <Meter className="mt-2" value={occ} tone={occ > 0.9 ? 'danger' : occ > 0.75 ? 'warn' : 'ok'} />
            </button>
          )
        })}
      </div>
      {area && (
        <Glass className="p-5">
          <CardTitle icon={ParkingSquare} action={<RowMenu actions={[{ label: 'Add bays…', icon: PlusSquare, onSelect: () => openForm({ title: `Add bays to ${area.name}`, fields: [{ name: 'n', label: 'How many bays?', type: 'number', required: true, min: 1, max: 100 }], initial: { n: 4 }, onSubmit: (v) => run(() => addBays(area.id, Number(v.n)), { success: `${v.n} bays added` }) }) }]} />}>{area.name} · level {area.level}</CardTitle>
          <div className="mb-3 flex flex-wrap gap-3 text-xs">
            {(['free', 'occupied', 'reserved', 'blocked'] as const).map((s) => <span key={s} className="flex items-center gap-1.5"><span className={cn('size-3 rounded border', BAY_STYLE[s])} />{s} ({count(area, s)})</span>)}
          </div>
          <div className="grid grid-cols-6 gap-2 sm:grid-cols-10 lg:grid-cols-12">
            {area.bays.map((b) => <BayCell key={b.id} area={area} bay={b} />)}
          </div>
        </Glass>
      )}
    </div>
  )
}
