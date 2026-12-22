'use client'

import { useRouter } from 'next/navigation'
import { Plus, PauseCircle, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { ModuleNav, PageHeader, PersonCell, StatusBadge, Pill } from '@/securedpd/ui/kit'
import { vehicleFormDialog, vehicleActions } from '@/securedpd/ui/vehicle-dialogs'
import { askReason, run } from '@/securedpd/ui/dialogs'
import { setVehicleStatus, deleteVehicle } from '@/securedpd/services/vehicles'
import { date } from '@/securedpd/lib/format'
import type { Vehicle } from '@/securedpd/data/types'

export default function VehicleRegister() {
  const router = useRouter()
  const vehicles = useDB((d) => d.vehicles.filter((v) => !v.deletedAt))
  const employees = useDB((d) => d.employees)
  const areas = useDB((d) => d.parkingAreas)
  return (
    <div>
      <PageHeader title="Vehicle register" description="Authorised vehicles mapped to people. Vehicle access is managed independently of the person." actions={<Button onClick={() => vehicleFormDialog()}><Plus className="size-4" />Register vehicle</Button>}>
        <ModuleNav base="/vehicles" />
      </PageHeader>
      <DataTable<Vehicle>
        rows={vehicles}
        exportName="vehicle-register"
        exportRow={(v) => ({ plate: v.plate, make: v.make, model: v.model, color: v.color, type: v.kind, owners: v.ownerIds.map((o) => employees.find((e) => e.id === o)?.name).join('; '), status: v.status, validTill: v.validTill.slice(0, 10), parking: areas.find((a) => a.id === v.parkingAreaId)?.name, schedule: v.schedule })}
        search={{ placeholder: 'Search plate, make, owner…', text: (v) => `${v.plate} ${v.plate.replace(/\s/g, '')} ${v.make} ${v.model} ${v.ownerIds.map((o) => employees.find((e) => e.id === o)?.name).join(' ')}` }}
        filters={[
          { key: 'status', label: 'Statuses', options: ['authorised', 'suspended', 'blocked'].map((s) => ({ value: s, label: s })), predicate: (v, s) => v.status === s },
          { key: 'kind', label: 'Types', options: ['car', 'suv', 'two_wheeler', 'van', 'truck'].map((s) => ({ value: s, label: s.replace('_', '-') })), predicate: (v, s) => v.kind === s },
          { key: 'exp', label: 'Validity', options: [{ value: 'expired', label: 'Expired' }, { value: '30', label: 'Expires in 30 days' }], predicate: (v, s) => (s === 'expired' ? new Date(v.validTill) < new Date() : new Date(v.validTill).getTime() - Date.now() < 30 * 86400_000 && new Date(v.validTill) > new Date()) },
        ]}
        columns={[
          { key: 'plate', header: 'Plate', cell: (v) => <span className="mono rounded-md border bg-white px-1.5 py-0.5 text-[12.5px] font-bold text-black">{v.plate}</span>, sort: (v) => v.plate },
          { key: 'veh', header: 'Vehicle', cell: (v) => <span className="text-sm">{v.color} {v.make} {v.model}<span className="block text-xs capitalize text-muted-foreground">{v.kind.replace('_', '-')}</span></span>, sort: (v) => v.make },
          { key: 'owner', header: 'Driver', cell: (v) => <span className="flex items-center gap-2"><PersonCell id={v.ownerIds[0]} />{v.ownerIds.length > 1 && <Pill>+{v.ownerIds.length - 1}</Pill>}</span> },
          { key: 'parking', header: 'Parking', cell: (v) => <span className="text-xs">{areas.find((a) => a.id === v.parkingAreaId)?.name}</span>, hideable: true },
          { key: 'valid', header: 'Valid until', cell: (v) => <span className={new Date(v.validTill) < new Date() ? 'text-xs text-danger' : 'text-xs'}>{date(v.validTill)}</span>, sort: (v) => v.validTill },
          { key: 'status', header: 'Status', cell: (v) => <StatusBadge status={v.status} />, sort: (v) => v.status },
        ]}
        onRowClick={(v) => router.push(`/vehicles/register/${v.id}`)}
        rowActions={(v) => vehicleActions(v, router)}
        bulk={[
          { label: 'Suspend', icon: PauseCircle, run: async (rows) => { const r = await askReason({ title: `Suspend ${rows.length} vehicles?`, confirmText: 'Suspend', destructive: true }); if (r) run(() => Promise.all(rows.map((v) => setVehicleStatus(v.id, 'suspended', r))), { success: `${rows.length} vehicles suspended` }) } },
          { label: 'Delete', icon: Trash2, destructive: true, run: async (rows) => { const r = await askReason({ title: `Delete ${rows.length} vehicles?`, description: 'Deleting 20 or more records within 10 minutes alerts the CSO.', confirmText: `Delete ${rows.length}`, destructive: true }); if (r) run(() => Promise.all(rows.map((v) => deleteVehicle(v.id, r))), { success: `${rows.length} vehicles deleted` }) } },
        ]}
      />
    </div>
  )
}
