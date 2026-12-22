'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Plus, Map as MapIcon, Pencil, Trash2, ImageIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { CardTitle, Glass, Pill, RowMenu } from '@/securedpd/ui/kit'
import { askReason, openForm, run } from '@/securedpd/ui/dialogs'
import { createFloorPlan, deleteFloorPlan } from '@/securedpd/services/floorplans'
import { floorLabel } from '@/securedpd/data/floorplans'
import { PlanDefs, PlanBase, ZoneShapes } from '@/securedpd/ui/plan/plan-layers'
import { usePlanIndex } from '@/securedpd/ui/plan/plan-canvas'
import type { FloorPlan, Zone } from '@/securedpd/data/types'

function Thumb({ plan, zones }: { plan: FloorPlan; zones: Zone[] }) {
  const pad = 2
  return (
    <svg viewBox={`${-pad} ${-pad} ${plan.width + pad * 2} ${plan.height + pad * 2}`} className="h-32 w-full rounded-lg bg-background/40">
      <PlanDefs />
      <PlanBase plan={plan} showGrid={false} />
      <ZoneShapes zones={zones} mpp={plan.width / 300} hoverable={false} />
    </svg>
  )
}

export default function FloorPlans() {
  const router = useRouter()
  const index = usePlanIndex()
  const facilities = useDB((d) => d.settings.facilities)
  const zones = useDB((d) => d.zones.filter((z) => !z.deletedAt))
  const doors = useDB((d) => d.accessPoints.filter((a) => !a.deletedAt))
  const cams = useDB((d) => d.cameras.filter((c) => !c.deletedAt))
  const plans = useDB((d) => d.floorPlans.filter((p) => !p.deletedAt))

  // Floors listed under Facilities, plus any floor that has zones, that do not have a plan yet.
  const missing: { building: string; floor: string }[] = []
  const have = new Set(plans.map((p) => `${p.building}::${p.floor}`))
  const want = new Set<string>()
  facilities.forEach((f) => f.buildings.forEach((b) => b.floors.forEach((fl) => want.add(`${b.name}::${fl}`))))
  zones.forEach((z) => want.add(`${z.building}::${z.floor}`))
  want.forEach((k) => { if (!have.has(k)) { const [building, floor] = k.split('::'); missing.push({ building, floor }) } })

  const buildings = [...new Set([...facilities.flatMap((f) => f.buildings.map((b) => b.name)), ...zones.map((z) => z.building)])]
  const create = (initial?: { building: string; floor: string }) => openForm({
    title: 'New floor plan',
    description: 'Start with the floor’s overall size. You can upload the client’s drawing and trace rooms over it next.',
    fields: [
      { name: 'building', label: 'Building', type: 'select', required: true, options: buildings.map((b) => ({ value: b, label: b })) },
      { name: 'floor', label: 'Floor', required: true, placeholder: 'G, 1, 2, B1, R' },
      { name: 'width', label: 'Width (metres)', type: 'number', required: true, min: 5, max: 2000, step: 0.5 },
      { name: 'height', label: 'Depth (metres)', type: 'number', required: true, min: 5, max: 2000, step: 0.5 },
    ],
    initial: { building: initial?.building ?? buildings[0], floor: initial?.floor ?? '', width: 50, height: 30 },
    submitText: 'Create and open',
    onSubmit: async (v) => {
      const p = await run(() => createFloorPlan({ building: v.building, floor: String(v.floor).trim().toUpperCase(), width: Number(v.width), height: Number(v.height) }), { success: (p) => `${p.label} created` })
      if (p) router.push(`/settings/floor-plans/${p.id}`)
    },
  })

  return (
    <div className="space-y-4">
      <Glass className="p-5">
        <CardTitle icon={MapIcon} action={<Button onClick={() => create()}><Plus className="size-4" />New floor plan</Button>}>Floor plans</CardTitle>
        <p className="-mt-1 max-w-3xl text-sm text-muted-foreground">Each floor’s drawing, with its zones, doors and cameras in their real places. Live Location, the Command Centre and zone pages draw people on these. Upload the client’s own drawings and trace over them; every change is audited.</p>
        {missing.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-xl border border-warn/40 bg-warn-bg p-3 text-xs text-warn">
            <b className="mr-1">No plan yet:</b>
            {missing.map((m) => <button key={`${m.building}${m.floor}`} onClick={() => create(m)} className="rounded-md border border-warn/40 px-2 py-0.5 hover:bg-warn/10">{m.building} · {floorLabel(m.floor)}</button>)}
          </div>
        )}
      </Glass>
      {index.map(({ building, plans: ps }) => (
        <Glass key={building} className="p-5">
          <CardTitle>{building === 'Perimeter' ? 'Campus site' : building}</CardTitle>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {ps.map((p) => {
              const zs = zones.filter((z) => z.building === p.building && z.floor === p.floor)
              const zIds = new Set(zs.map((z) => z.id))
              const ds = doors.filter((a) => zIds.has(a.zoneId)), cs = cams.filter((c) => c.zoneId && zIds.has(c.zoneId))
              const todo = zs.filter((z) => !z.shape?.length).length + ds.filter((a) => !a.pos).length + cs.filter((c) => !c.pos).length
              return (
                <div key={p.id} className="rounded-xl border p-3">
                  <Link href={`/settings/floor-plans/${p.id}`} className="block"><Thumb plan={p} zones={zs} /></Link>
                  <div className="mt-2 flex items-center gap-2">
                    <Link href={`/settings/floor-plans/${p.id}`} className="flex-1 font-semibold hover:underline">{p.label}</Link>
                    <RowMenu actions={[{ label: 'Edit layout', icon: Pencil, onSelect: () => router.push(`/settings/floor-plans/${p.id}`) }, { label: 'Delete plan…', icon: Trash2, destructive: true, onSelect: async () => { const r = await askReason({ title: `Delete ${p.label}?`, description: 'Zones keep their outlines; the drawing and other shapes are removed. Restorable from Audit → Deleted.', confirmText: 'Delete', destructive: true }); if (r) run(() => deleteFloorPlan(p.id, r), { success: 'Floor plan deleted' }) } }]} />
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <Pill>{p.width} × {p.height} m</Pill>
                    <Pill tone="info">{zs.length} zones · {ds.length} doors · {cs.length} cameras</Pill>
                    {p.backdrop ? <Pill tone="ok"><ImageIcon className="size-3" />Client drawing</Pill> : <Pill>Drawn in SecuredPD</Pill>}
                    {todo > 0 && <Pill tone="warn">{todo} to place</Pill>}
                  </div>
                </div>
              )
            })}
          </div>
        </Glass>
      ))}
    </div>
  )
}
