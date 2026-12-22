'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { useDB } from '../data/store'
import type { Zone } from '../data/types'
import { PlanCanvas, FloorPicker, useFloor, usePlanIndex } from './plan/plan-canvas'
import { mix } from './plan/plan-layers'

/** A compact, live floor plan: zones in their real places, doors, cameras and people. */
export function FloorMap({ height = 240, building: b0, floor: f0, highlightPersonId, onZoneClick, selectable = true, selectedZoneId }: { height?: number; building?: string; floor?: string; highlightPersonId?: string | null; onZoneClick?: (z: Zone) => void; selectable?: boolean; selectedZoneId?: string | null }) {
  const router = useRouter()
  const index = usePlanIndex()
  const [sel, setSel] = React.useState<{ building: string; floor: string }>({ building: b0 ?? 'Tower A', floor: f0 ?? '3' })
  const [prev, setPrev] = React.useState({ b0, f0 })
  if (prev.b0 !== b0 || prev.f0 !== f0) {
    setPrev({ b0, f0 })
    if (b0 && f0) setSel({ building: b0, floor: f0 })
  }
  const known = index.find((b) => b.building === sel.building)?.plans.some((p) => p.floor === sel.floor)
  const cur = known ? sel : index[0] ? { building: index.find((b) => b.building === 'Tower A')?.building ?? index[0].building, floor: index.find((b) => b.building === 'Tower A')?.plans.find((p) => p.floor === '3')?.floor ?? index[0].plans[0].floor } : sel
  const f = useFloor(cur.building, cur.floor)
  const presence = useDB((d) => d.presence.filter((p) => !p.deletedAt))
  const zones = useDB((d) => d.zones.filter((z) => !z.deletedAt))
  const counts = React.useMemo(() => {
    const zb = new Map(zones.map((z) => [z.id, `${z.building}::${z.floor}`]))
    const m = new Map<string, number>()
    for (const p of presence) { const k = zb.get(p.zoneId); if (k) m.set(k, (m.get(k) ?? 0) + 1) }
    return m
  }, [presence, zones])

  return (
    <div>
      {selectable && <FloorPicker building={cur.building} floor={cur.floor} onChange={(building, floor) => setSel({ building, floor })} counts={counts} vertical={false} className="mb-2" />}
      {f.plan ? (
        <PlanCanvas plan={f.plan} zones={f.zones} doors={f.doors} cameras={f.cameras} presence={f.presence} style={{ height }} highlightPersonId={highlightPersonId} selectedZoneId={selectedZoneId} layers={{ cameras: false }} onZoneClick={onZoneClick ?? ((z) => router.push(`/zones/${z.id}`))} controls={height >= 200} />
      ) : (
        <div className="grid place-items-center rounded-xl border border-dashed text-xs text-muted-foreground" style={{ height }}>No floor plan for {cur.building} · {cur.floor} yet</div>
      )}
      <Legend />
    </div>
  )
}

export function Legend({ extra }: { extra?: React.ReactNode }) {
  const dot = (v: string, label: string, o = 1) => <span className="flex items-center gap-1"><i className="size-2 rounded-full" style={{ background: `var(${v})`, opacity: o }} />{label}</span>
  const sw = (v: string, label: string) => <span className="flex items-center gap-1"><i className="size-2.5 rounded-[3px] border" style={{ background: mix(v, 18), borderColor: mix(v, 70) }} />{label}</span>
  return (
    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-muted-foreground">
      {dot('--chart-1', 'confirmed')}{dot('--chart-2', 'detected')}{dot('--muted-foreground', 'estimated', 0.5)}{dot('--violet', 'visitor')}
      <span className="mx-1 h-3 w-px bg-border" />
      {sw('--chart-1', 'general')}{sw('--warn', 'restricted')}{sw('--danger', 'high security')}{sw('--violet', 'private · counts only')}
      {extra}
    </div>
  )
}
