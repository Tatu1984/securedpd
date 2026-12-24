'use client'

import * as React from 'react'
import { regionInfo } from '@/securedpd/data/locale'
import { Minus, Plus, Maximize2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useDB } from '../../data/store'
import type { FloorPlan, Presence, Pt, Zone, Camera, AccessPoint } from '../../data/types'
import { floorRank } from '../../data/floorplans'
import { usePanZoom, usePanDrag } from './use-pan-zoom'
import { CameraMarks, DoorMarks, FeatureLabels, PeopleDots, PlanBase, PlanDefs, ZoneShapes, positionOf, type Dot } from './plan-layers'

/** Everything drawn on one building floor, read live from the store. */
export function useFloor(building: string | undefined, floor: string | undefined) {
  const plan = useDB((d) => d.floorPlans.find((p) => !p.deletedAt && p.building === building && p.floor === floor))
  const zones = useDB((d) => d.zones.filter((z) => !z.deletedAt && z.building === building && z.floor === floor))
  const zoneIds = React.useMemo(() => new Set(zones.map((z) => z.id)), [zones])
  const doors = useDB((d) => d.accessPoints.filter((a) => !a.deletedAt && zoneIds.has(a.zoneId)))
  const cameras = useDB((d) => d.cameras.filter((c) => !c.deletedAt && !!c.zoneId && zoneIds.has(c.zoneId)))
  const presence = useDB((d) => d.presence.filter((p) => !p.deletedAt && zoneIds.has(p.zoneId)))
  return { plan, zones, doors, cameras, presence }
}

/** Buildings and their floors that have a plan, site plan first, floors top-down. */
export function usePlanIndex() {
  const plans = useDB((d) => d.floorPlans.filter((p) => !p.deletedAt))
  return React.useMemo(() => {
    const m = new Map<string, FloorPlan[]>()
    for (const p of plans) m.set(p.building, [...(m.get(p.building) ?? []), p])
    const order = (b: string) => (b === 'Perimeter' ? 0 : b === 'Parking' ? 2 : 1)
    return [...m.entries()].sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0])).map(([building, ps]) => ({ building, plans: ps.sort((a, b) => floorRank(b.floor) - floorRank(a.floor)) }))
  }, [plans])
}

export function dotsFor(presence: Presence[], zones: Zone[]): Dot[] {
  const byId = new Map(zones.map((z) => [z.id, z]))
  const out: Dot[] = []
  for (const p of presence) {
    const z = byId.get(p.zoneId)
    if (!z || z.classification === 'private') continue
    const pos = positionOf(p, z)
    if (pos) out.push({ p, ...pos })
  }
  return out
}

export interface PlanCanvasHandle { focusOn: (p: Pt, width?: number) => void; fit: () => void }

export const PlanCanvas = React.forwardRef<PlanCanvasHandle, {
  plan: FloorPlan
  zones: Zone[]
  doors?: AccessPoint[]
  cameras?: Camera[]
  presence?: Presence[]
  className?: string
  style?: React.CSSProperties
  highlightPersonId?: string | null
  highlightLabel?: string
  selectedZoneId?: string | null
  layers?: { doors?: boolean; cameras?: boolean; people?: boolean; accuracy?: boolean; backdrop?: boolean }
  onZoneClick?: (z: Zone) => void
  onPersonClick?: (p: Presence) => void
  onCameraClick?: (c: Camera) => void
  onDoorClick?: (a: AccessPoint) => void
  controls?: boolean
  children?: React.ReactNode
}>(function PlanCanvas({ plan, zones, doors = [], cameras = [], presence = [], className, style, highlightPersonId, highlightLabel, selectedZoneId, layers = {}, onZoneClick, onPersonClick, onCameraClick, onDoorClick, controls = true, children }, ref) {
  const { svgRef, view, panBy, zoomBy, fit, focusOn, mpp } = usePanZoom({ width: plan.width, height: plan.height })
  const drag = usePanDrag(panBy)
  React.useImperativeHandle(ref, () => ({ focusOn, fit }), [focusOn, fit])
  const L = { doors: true, cameras: true, people: true, accuracy: false, backdrop: true, ...layers }
  const counts = React.useMemo(() => {
    const m = new Map<string, number>()
    for (const p of presence) m.set(p.zoneId, (m.get(p.zoneId) ?? 0) + 1)
    return m
  }, [presence])
  const dots = React.useMemo(() => dotsFor(presence, zones), [presence, zones])
  const guard = <T,>(fn?: (v: T) => void) => (fn ? (v: T) => { if (!drag.wasDrag()) fn(v) } : undefined)
  const unplaced = zones.filter((z) => !z.shape?.length)

  return (
    <div className={cn('relative overflow-hidden rounded-xl border bg-background/40', className)} style={style}>
      <svg
        ref={svgRef}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        preserveAspectRatio="xMidYMid meet"
        className={cn('size-full touch-none select-none', drag.dragging ? 'cursor-grabbing' : 'cursor-grab')}
        onPointerDown={drag.onPointerDown}
        onPointerMove={drag.onPointerMove}
        onPointerUp={drag.onPointerUp}
        onPointerLeave={drag.onPointerLeave}
        role="img"
        aria-label={`Floor plan of ${plan.label}`}
      >
        <PlanDefs />
        <PlanBase plan={plan} showBackdrop={L.backdrop} />
        <ZoneShapes zones={zones} counts={counts} mpp={mpp} selectedId={selectedZoneId} onZoneClick={guard(onZoneClick)} hoverable={!!onZoneClick} />
        <FeatureLabels features={plan.features} mpp={mpp} />
        {L.cameras && <CameraMarks cameras={cameras} zones={zones} mpp={mpp} onClick={guard(onCameraClick)} />}
        {L.doors && <DoorMarks doors={doors} mpp={mpp} onClick={guard(onDoorClick)} />}
        {L.people && <PeopleDots dots={dots} mpp={mpp} highlightId={highlightPersonId} label={highlightLabel} showAccuracy={L.accuracy} onClick={guard(onPersonClick)} />}
        {children}
      </svg>
      {controls && (
        <div className="absolute right-2 bottom-2 flex flex-col overflow-hidden rounded-lg border bg-popover/90 shadow-sm backdrop-blur">
          <button className="grid size-8 place-items-center hover:bg-muted" onClick={() => zoomBy(0.7)} aria-label="Zoom in"><Plus className="size-4" /></button>
          <button className="grid size-8 place-items-center border-y hover:bg-muted" onClick={() => zoomBy(1 / 0.7)} aria-label="Zoom out"><Minus className="size-4" /></button>
          <button className="grid size-8 place-items-center hover:bg-muted" onClick={fit} aria-label="Fit floor"><Maximize2 className="size-3.5" /></button>
        </div>
      )}
      <ScaleBar mpp={mpp} />
      {unplaced.length > 0 && <div className="absolute top-2 right-2 rounded-md border border-warn/40 bg-warn-bg px-2 py-1 text-[11px] text-warn">{unplaced.length} zone{unplaced.length > 1 ? 's' : ''} not drawn on this plan</div>}
    </div>
  )
})

function ScaleBar({ mpp }: { mpp: number }) {
  // The bar is a round number of metres, or of feet in the US demo region.
  const ft = regionInfo().feet
  const unit = ft ? 0.3048 : 1
  const target = (60 * mpp) / unit
  const nice = (ft ? [5, 10, 20, 50, 100, 200, 500] : [1, 2, 5, 10, 20, 50, 100, 200]).find((v) => v >= target * 0.6) ?? (ft ? 500 : 200)
  return (
    <div className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-popover/70 px-1.5 py-0.5 text-[10px] text-muted-foreground">
      <div className="h-1.5 border-x border-b border-muted-foreground/70" style={{ width: (nice * unit) / mpp }} />
      <div className="mt-0.5">{nice} {ft ? 'ft' : 'm'}</div>
    </div>
  )
}

/** Building tabs with a top-down stack of floors, each showing who is there. */
export function FloorPicker({ building, floor, onChange, counts, alerts, className, vertical = true }: { building: string; floor: string; onChange: (building: string, floor: string) => void; counts?: Map<string, number>; alerts?: Set<string>; className?: string; vertical?: boolean }) {
  const index = usePlanIndex()
  const cur = index.find((b) => b.building === building) ?? index[0]
  const short = (b: string) => (b === 'Perimeter' ? 'Site' : b)
  const fl = (f: string) => (f === 'G' ? 'G' : f === 'R' ? 'Roof' : f)
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div className="flex flex-wrap gap-1">
        {index.map((b) => (
          <button key={b.building} onClick={() => onChange(b.building, b.plans.find((p) => p.floor === 'G')?.floor ?? b.plans[b.plans.length - 1].floor)} className={cn('rounded-md px-2.5 py-1 text-xs font-medium transition', b.building === cur?.building ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground')}>
            {short(b.building)}
          </button>
        ))}
      </div>
      {cur && cur.plans.length > 1 && (
        <div className={cn('flex gap-1', vertical ? 'flex-col' : 'flex-wrap')}>
          {cur.plans.map((p) => {
            const k = `${p.building}::${p.floor}`
            const n = counts?.get(k) ?? 0
            const on = p.floor === floor && p.building === building
            return (
              <button key={p.id} onClick={() => onChange(p.building, p.floor)} title={p.label} className={cn('relative flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition', on ? 'border-primary bg-primary/10 font-semibold text-foreground' : 'border-transparent bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground')}>
                <span className="font-mono">{fl(p.floor)}</span>
                <span className="tabular-nums">{n}</span>
                {alerts?.has(k) && <i className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-danger ring-2 ring-background" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
