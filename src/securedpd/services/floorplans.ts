// Floor plans: create, edit, trace over the client's drawing, and place zones, doors and cameras.
import { action } from '../data/action'
import { db, insert, nowIso, patch, recordAudit, softDelete } from '../data/store'
import { ValidationError } from '../data/errors'
import { placeInZone, planId, floorLabel } from '../data/floorplans'
import { area } from '../data/geometry'
import type { FloorPlan, PlanFeature, Pt } from '../data/types'

const MAX_BACKDROP = 4_000_000 // characters of data URL (~3 MB image)
const KINDS: PlanFeature['kind'][] = ['corridor', 'lift', 'stairs', 'washroom', 'room', 'entrance', 'road', 'green', 'parking', 'building', 'void']

function isPt(p: unknown): p is Pt {
  return Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === 'number' && Number.isFinite(v))
}
function checkPoint(p: unknown, plan: FloorPlan, what: string): Pt {
  if (!isPt(p)) throw new ValidationError(`${what}: not a valid position`)
  const pad = 5
  if (p[0] < -pad || p[1] < -pad || p[0] > plan.width + pad || p[1] > plan.height + pad) throw new ValidationError(`${what} is outside the drawing`)
  return [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]
}
function checkShape(pts: unknown, plan: FloorPlan, what: string): Pt[] {
  if (!Array.isArray(pts) || pts.length < 3 || pts.length > 200) throw new ValidationError(`${what} needs at least 3 corners`)
  const out = pts.map((p) => checkPoint(p, plan, what))
  if (area(out) < 0.5) throw new ValidationError(`${what} is too small`)
  return out
}
function checkFeatures(list: unknown, plan: FloorPlan): PlanFeature[] {
  if (!Array.isArray(list) || list.length > 400) throw new ValidationError('Too many shapes on one plan')
  return list.map((f: PlanFeature, i) => {
    if (!f || typeof f.id !== 'string' || !KINDS.includes(f.kind)) throw new ValidationError(`Shape ${i + 1} is not valid`)
    return { id: f.id.slice(0, 40), kind: f.kind, label: typeof f.label === 'string' ? f.label.slice(0, 60) : undefined, points: checkShape(f.points, plan, f.label || `Shape ${i + 1}`) }
  })
}
function checkBackdrop(b: unknown): FloorPlan['backdrop'] {
  if (b === null) return null
  const v = b as NonNullable<FloorPlan['backdrop']>
  if (!v || typeof v.src !== 'string' || !/^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(v.src)) throw new ValidationError('The drawing must be a PNG, JPG, WebP or SVG image')
  if (v.src.length > MAX_BACKDROP) throw new ValidationError('The drawing is too large — export it at a lower resolution (under 3 MB)')
  const nums = [v.x, v.y, v.w, v.h, v.opacity]
  if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n)) || v.w <= 0 || v.h <= 0) throw new ValidationError('The drawing needs a size')
  return { src: v.src, name: String(v.name ?? 'drawing').slice(0, 120), x: v.x, y: v.y, w: v.w, h: v.h, opacity: Math.max(0.05, Math.min(1, v.opacity)) }
}
function getPlan(id: string) {
  const p = db().floorPlans.find((x) => x.id === id && !x.deletedAt)
  if (!p) throw new ValidationError('Floor plan not found')
  return p
}
const planLabel = (p: Pick<FloorPlan, 'label'>) => `Floor plan · ${p.label}`

/** Plan record changes are audited as summaries: drawings and outlines are too large to diff into the trail. */
function auditPlanChange(before: FloorPlan, after: FloorPlan, reason: string | null) {
  const changes: { field: string; before: unknown; after: unknown }[] = []
  for (const k of ['label', 'width', 'height'] as const) if (before[k] !== after[k]) changes.push({ field: k, before: before[k], after: after[k] })
  if (JSON.stringify(before.outline) !== JSON.stringify(after.outline)) changes.push({ field: 'outline', before: `${before.outline.length} corners`, after: `${after.outline.length} corners` })
  if (JSON.stringify(before.features) !== JSON.stringify(after.features)) changes.push({ field: 'features', before: `${before.features.length} shapes`, after: `${after.features.length} shapes` })
  const bd = (b: FloorPlan['backdrop']) => (b ? `${b.name} (${Math.round(b.w)}×${Math.round(b.h)} m, ${Math.round(b.opacity * 100)}%)` : 'none')
  if (bd(before.backdrop) !== bd(after.backdrop) || before.backdrop?.src !== after.backdrop?.src || before.backdrop?.x !== after.backdrop?.x || before.backdrop?.y !== after.backdrop?.y) changes.push({ field: 'drawing', before: bd(before.backdrop), after: bd(after.backdrop) })
  if (changes.length) recordAudit({ action: 'UPDATE', entity: { type: 'floor_plan', id: after.id, label: planLabel(after) }, changes, reason })
}

export const createFloorPlan = action('plans.create', function createFloorPlan(v: { building: string; floor: string; label?: string; width: number; height: number }) {
  const building = String(v.building ?? '').trim(), floor = String(v.floor ?? '').trim()
  if (!building || !floor) throw new ValidationError('Choose a building and floor')
  if (!(v.width >= 5 && v.width <= 2000 && v.height >= 5 && v.height <= 2000)) throw new ValidationError('Width and height must be between 5 and 2000 metres')
  if (db().floorPlans.some((p) => !p.deletedAt && p.building === building && p.floor === floor)) throw new ValidationError(`${building} · ${floorLabel(floor)} already has a plan`)
  const now = nowIso()
  const live = db().floorPlans.find((p) => p.id === planId(building, floor))
  const id = live ? `${planId(building, floor)}-${Date.now().toString(36)}` : planId(building, floor)
  const plan: FloorPlan = { id, createdAt: now, updatedAt: now, facility: db().settings.facilities[0]?.name ?? 'HQ Campus', building, floor, label: v.label?.trim() || `${building} · ${floorLabel(floor)}`, width: v.width, height: v.height, outline: [[0, 0], [v.width, 0], [v.width, v.height], [0, v.height]], features: [], backdrop: null }
  return insert('floorPlans', plan, { type: 'floor_plan', label: planLabel(plan) })
})

export const updateFloorPlan = action('plans.update', function updateFloorPlan(id: string, v: { label?: string; width?: number; height?: number; backdrop?: FloorPlan['backdrop'] }) {
  const before = getPlan(id)
  const next: Partial<FloorPlan> = {}
  if (v.label !== undefined) { if (!v.label.trim()) throw new ValidationError('Give the plan a name'); next.label = v.label.trim().slice(0, 80) }
  if (v.width !== undefined || v.height !== undefined) {
    const w = v.width ?? before.width, h = v.height ?? before.height
    if (!(w >= 5 && w <= 2000 && h >= 5 && h <= 2000)) throw new ValidationError('Width and height must be between 5 and 2000 metres')
    next.width = w; next.height = h
  }
  if (v.backdrop !== undefined) next.backdrop = checkBackdrop(v.backdrop)
  const after = patch('floorPlans', id, next, { type: 'floor_plan', silent: true })
  auditPlanChange(before, after, null)
  return after
})

export const deleteFloorPlan = action('plans.delete', function deleteFloorPlan(id: string, reason: string) {
  getPlan(id)
  return softDelete('floorPlans', id, reason, 'floor_plan')
})

export interface LayoutDraft {
  outline: Pt[]
  features: PlanFeature[]
  backdrop: FloorPlan['backdrop']
  zones: Record<string, Pt[] | null>
  accessPoints: Record<string, Pt | null>
  cameras: Record<string, { pos: Pt; heading: number } | null>
}

/** Saves everything traced in the editor at once. Each zone, door and camera that moved is audited on its own record. */
export const saveFloorLayout = action('plans.saveLayout', function saveFloorLayout(id: string, draft: LayoutDraft, reason?: string) {
  const plan = getPlan(id)
  const d = db()
  const why = reason?.trim() || null
  const outline = checkShape(draft.outline, plan, 'Building outline')
  const features = checkFeatures(draft.features, plan)
  const backdrop = draft.backdrop === undefined ? plan.backdrop : checkBackdrop(draft.backdrop)
  const after = patch('floorPlans', id, { outline, features, backdrop }, { type: 'floor_plan', silent: true })
  auditPlanChange(plan, after, why)

  const onFloor = (zoneId: string | null | undefined) => {
    const z = zoneId ? d.zones.find((x) => x.id === zoneId) : undefined
    return !!z && z.building === plan.building && z.floor === plan.floor
  }
  const moved = new Set<string>()
  let n = 0
  for (const [zid, pts] of Object.entries(draft.zones ?? {})) {
    if (!onFloor(zid)) throw new ValidationError('A zone in this layout is not on this floor')
    const z = d.zones.find((x) => x.id === zid)!
    const shape = pts === null ? null : checkShape(pts, plan, z.name)
    if (JSON.stringify(z.shape ?? null) === JSON.stringify(shape)) continue
    patch('zones', zid, { shape }, { type: 'zone', action: !shape ? 'REMOVE_FROM_PLAN' : z.shape?.length ? 'MOVE_ON_PLAN' : 'PLACE_ON_PLAN', reason: why ?? `${plan.label} layout` })
    moved.add(zid); n++
  }
  for (const [aid, pos] of Object.entries(draft.accessPoints ?? {})) {
    const a = d.accessPoints.find((x) => x.id === aid)
    if (!a || !onFloor(a.zoneId)) throw new ValidationError('A door in this layout is not on this floor')
    const p = pos === null ? null : checkPoint(pos, plan, a.name)
    if (JSON.stringify(a.pos ?? null) === JSON.stringify(p)) continue
    patch('accessPoints', aid, { pos: p }, { type: 'access_point', action: !p ? 'REMOVE_FROM_PLAN' : a.pos ? 'MOVE_ON_PLAN' : 'PLACE_ON_PLAN', reason: why ?? `${plan.label} layout` })
    n++
  }
  for (const [cid, v] of Object.entries(draft.cameras ?? {})) {
    const c = d.cameras.find((x) => x.id === cid)
    if (!c || !onFloor(c.zoneId)) throw new ValidationError('A camera in this layout is not on this floor')
    const p = v === null ? null : checkPoint(v.pos, plan, c.name)
    const heading = v === null ? null : Math.round(((Number(v.heading) % 360) + 360) % 360)
    if (JSON.stringify(c.pos ?? null) === JSON.stringify(p) && (c.heading ?? null) === heading) continue
    patch('cameras', cid, { pos: p, heading }, { type: 'camera', action: !p ? 'REMOVE_FROM_PLAN' : c.pos ? 'MOVE_ON_PLAN' : 'PLACE_ON_PLAN', reason: why ?? `${plan.label} layout` })
    n++
  }
  // People last seen in a room that was redrawn are re-placed inside its new outline.
  if (moved.size) {
    const cur = db()
    for (const p of cur.presence.filter((x) => moved.has(x.zoneId))) {
      const z = cur.zones.find((x) => x.id === p.zoneId)
      const pos = placeInZone(z, p.confidence, p.source, cur.accessPoints)
      patch('presence', p.id, { x: pos.x, y: pos.y, accuracy: pos.accuracy }, { type: 'presence', silent: true })
    }
  }
  return { plan: after, changed: n }
})
