'use client'

import { useRouter } from 'next/navigation'
import { Plus, ShieldCheck, Lock, DoorOpen, KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { Kpi, Meter, ModuleNav, PageHeader, StatusBadge } from '@/securedpd/ui/kit'
import { zoneForm, zoneActions } from '@/securedpd/ui/zone-actions'
import type { Zone } from '@/securedpd/data/types'

export default function ZonesPage() {
  const router = useRouter()
  const zones = useDB((d) => d.zones.filter((z) => !z.deletedAt))
  const aps = useDB((d) => d.accessPoints.filter((a) => !a.deletedAt))
  const presence = useDB((d) => d.presence)
  const departments = useDB((d) => d.departments)
  const requests = useDB((d) => d.accessRequests.filter((r) => r.status === 'pending').length)
  const count = (id: string) => presence.filter((p) => p.zoneId === id).length
  return (
    <div>
      <PageHeader title="Zones & access" description="Who can enter which area, when. Gates enforce the decision independently of the app (BR-001, BR-011)." actions={<Button onClick={() => zoneForm()}><Plus className="size-4" />Create zone</Button>}>
        <ModuleNav base="/zones" counts={{ '/zones/requests': requests }} />
      </PageHeader>
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Zones" value={zones.length} icon={ShieldCheck} tone="info" />
        <Kpi label="High-security zones" value={zones.filter((z) => z.classification === 'high_security').length} icon={KeyRound} tone="danger" />
        <Kpi label="Access points online" value={aps.filter((a) => a.status === 'online').length} suffix={` / ${aps.length}`} icon={DoorOpen} tone="ok" />
        <Kpi label="Locked down" value={zones.filter((z) => z.status === 'locked_down').length} icon={Lock} tone="warn" />
      </div>
      <DataTable<Zone>
        rows={zones}
        exportName="zones"
        exportRow={(z) => ({ code: z.code, name: z.name, building: z.building, floor: z.floor, classification: z.classification, owner: departments.find((d) => d.id === z.ownerDeptId)?.name, capacity: z.capacity, present: count(z.id), antiPassback: z.antiPassback, tailgating: z.tailgatingDetection, status: z.status })}
        search={{ placeholder: 'Search zone name or code…', text: (z) => `${z.name} ${z.code} ${z.building}` }}
        filters={[
          { key: 'building', label: 'Buildings', options: [...new Set(zones.map((z) => z.building))].map((b) => ({ value: b, label: b })), predicate: (z, v) => z.building === v },
          { key: 'class', label: 'Classifications', options: ['general', 'restricted', 'high_security', 'private'].map((c) => ({ value: c, label: c.replace('_', ' ') })), predicate: (z, v) => z.classification === v },
          { key: 'status', label: 'Statuses', options: [{ value: 'active', label: 'Active' }, { value: 'locked_down', label: 'Locked down' }], predicate: (z, v) => z.status === v },
        ]}
        columns={[
          { key: 'name', header: 'Zone', cell: (z) => <span><span className="block font-medium">{z.name}</span><span className="mono text-xs text-muted-foreground">{z.code}</span></span>, sort: (z) => z.name },
          { key: 'where', header: 'Location', cell: (z) => <span className="text-sm">{z.building} · {z.floor === 'G' ? 'Ground' : `Floor ${z.floor}`}</span>, sort: (z) => z.building + z.floor },
          { key: 'class', header: 'Classification', cell: (z) => <StatusBadge status={z.classification} label={z.classification.replace('_', ' ')} />, sort: (z) => z.classification },
          { key: 'owner', header: 'Owner', cell: (z) => <span className="text-sm">{departments.find((d) => d.id === z.ownerDeptId)?.name}</span>, hideable: true },
          { key: 'doors', header: 'Access points', cell: (z) => aps.filter((a) => a.zoneId === z.id).length, hideable: true },
          { key: 'occ', header: 'Occupancy', cell: (z) => <span className="block w-28 text-xs">{z.classification === 'private' ? `${count(z.id)} (count only)` : `${count(z.id)} / ${z.capacity}`}<Meter value={count(z.id) / z.capacity} tone={count(z.id) > z.capacity ? 'danger' : 'ok'} /></span> },
          { key: 'status', header: 'Status', cell: (z) => <StatusBadge status={z.status} label={z.status === 'locked_down' ? 'Locked down' : undefined} />, sort: (z) => z.status },
        ]}
        onRowClick={(z) => router.push(`/zones/${z.id}`)}
        rowActions={(z) => zoneActions(z, router)}
      />
    </div>
  )
}
