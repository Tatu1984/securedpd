// Floor plans for the demo campus, and the placement of doors, cameras and people on them.
// Used by the seed and by the one-time upgrade of databases created before floor plans existed.
// The client's real drawings replace these through Settings → Floor plans (upload and trace).
import type { AccessPoint, Camera, FloorPlan, PlanFeature, Presence, Pt, Zone } from './types'
import { bbox, centroid, circle, doorOnEdge, edgeDistance, inside, headingTo, randomInside, rect, round, stepInside } from './geometry'

const M = 2 // margin around a building inside its plan, metres

type Slot = Pt[]
interface PlanDef {
  building: string
  floor: string
  label: string
  width: number
  height: number
  outline: Pt[]
  features: PlanFeature[]
  zones: Record<string, Slot> // zone code -> outline
}

const off = (x: number, y: number, w: number, h: number) => rect(x + M, y + M, w, h)
let fid = 0
const feat = (kind: PlanFeature['kind'], points: Pt[], label?: string): PlanFeature => ({ id: `ft-${++fid}`, kind, points, label })

function towerA(floor: string): PlanDef {
  const N1 = off(0, 0, 34, 11), N2 = off(34, 0, 14, 11), S1 = off(0, 15, 20, 11), S2 = off(28, 15, 20, 11), WC = off(20, 21, 8, 5)
  const core = [feat('corridor', off(0, 11, 48, 4), 'Corridor'), feat('lift', off(20, 15, 4, 6), 'Lifts'), feat('stairs', off(24, 15, 4, 6), 'Stairs')]
  const base = { building: 'Tower A', floor, width: 48 + 2 * M, height: 26 + 2 * M, outline: off(0, 0, 48, 26) }
  const wc = feat('washroom', WC, 'Washrooms')
  switch (floor) {
    case 'G': return { ...base, label: 'Tower A · Ground', features: [...core, wc, feat('entrance', [[12 + M, 0.2], [22 + M, 0.2], [22 + M, M], [12 + M, M]], 'Main entrance')], zones: { 'TA-LOB': N1, 'TA-REC': N2, 'TA-SCR': S1, 'TA-MED': S2 } }
    case '1': return { ...base, label: 'Tower A · Floor 1', features: [...core, wc, feat('room', S2, 'Training room')], zones: { 'TA-HR': N1, 'TA-C1A': N2, 'TA-ADM': S1 } }
    case '2': return { ...base, label: 'Tower A · Floor 2', features: [...core, wc, feat('room', S1, 'Store')], zones: { 'TA-IT': N1, 'TA-NET': N2, 'TA-C2B': S2 } }
    case '3': return { ...base, label: 'Tower A · Floor 3', features: [...core, feat('room', S1, 'Pantry'), feat('room', S2, 'Print & mail')], zones: { 'TA-FIN': N1, 'TA-FREC': N2, 'TA-W3': WC } }
    case '4': return { ...base, label: 'Tower A · Floor 4', features: [...core, wc, feat('room', S1, 'Executive lounge')], zones: { 'TA-LGL': N1, 'TA-BRD': N2, 'TA-VLT': S2 } }
    default: return { ...base, label: 'Tower A · Roof', features: [feat('lift', off(20, 15, 4, 6), 'Lifts'), feat('stairs', off(24, 15, 4, 6), 'Stairs'), feat('room', off(32, 1, 15, 10), 'Roof plant')], zones: { 'TA-ROOF': circle(14 + M, 13 + M, 10) } }
  }
}

function towerB(floor: string): PlanDef {
  const N1 = off(0, 0, 26, 10), N2 = off(26, 0, 14, 10), S1 = off(0, 14, 16, 10), S2 = off(24, 14, 16, 10), WC = off(16, 19, 8, 5)
  const core = [feat('corridor', off(0, 10, 40, 4), 'Corridor'), feat('lift', off(16, 14, 4, 5), 'Lifts'), feat('stairs', off(20, 14, 4, 5), 'Stairs')]
  const base = { building: 'Tower B', floor, width: 40 + 2 * M, height: 24 + 2 * M, outline: off(0, 0, 40, 24) }
  const wc = feat('washroom', WC, 'Washrooms')
  switch (floor) {
    case 'G': return { ...base, label: 'Tower B · Ground', features: [...core, wc, feat('room', S1, 'Kitchen'), feat('entrance', [[29 + M, 0.2], [37 + M, 0.2], [37 + M, M], [29 + M, M]], 'Entrance')], zones: { 'TB-CS': N1, 'TB-LOB': N2, 'TB-CAF': S2 } }
    case '1': return { ...base, label: 'Tower B · Floor 1', features: [...core, feat('room', S1, 'Shift lounge'), feat('room', S2, 'Training room')], zones: { 'TB-OPS': off(0, 0, 40, 10), 'TB-W1': WC } }
    default: return { ...base, label: 'Tower B · Floor 2', features: [...core, wc, feat('room', S1, 'Quiet rooms'), feat('room', S2, 'Open workspace')], zones: { 'TB-LAB': N1, 'TB-C2C': N2 } }
  }
}

function annexe(floor: string): PlanDef {
  const base = { building: 'Annexe', floor, width: 30 + 2 * M, height: 18 + 2 * M, outline: off(0, 0, 30, 18) }
  const core = [feat('corridor', off(0, 11, 30, 3), 'Corridor'), feat('stairs', off(0, 14, 5, 4), 'Stairs')]
  return floor === 'G'
    ? { ...base, label: 'Annexe · Ground', features: [...core, feat('room', off(5, 14, 25, 4), 'Loading bay')], zones: { 'AX-UPS': off(0, 0, 15, 11), 'AX-STR': off(15, 0, 15, 11) } }
    : { ...base, label: 'Annexe · Floor 1', features: [...core, feat('room', off(5, 14, 25, 4), 'Cooling plant')], zones: { 'AX-DC': off(0, 0, 20, 11), 'AX-ARC': off(20, 0, 10, 11) } }
}

function parking(floor: string): PlanDef {
  if (floor === 'G') {
    return { building: 'Parking', floor, label: 'Visitor parking', width: 44, height: 26, outline: off(0, 0, 40, 22), features: [feat('parking', off(1, 1, 38, 7), 'Bays V1–V19'), feat('road', off(0, 8, 40, 6), 'Drive aisle'), feat('parking', off(1, 14, 38, 7), 'Bays V20–V38')], zones: { PV: off(0, 0, 40, 22) } }
  }
  const code = floor === 'B1' ? 'P1' : 'P2'
  return {
    building: 'Parking', floor, label: `Basement ${floor}`, width: 64, height: 40, outline: off(0, 0, 60, 36),
    features: [feat('parking', off(5, 1, 44, 12), `${floor} bays · north`), feat('road', off(0, 14, 60, 8), 'Drive aisle'), feat('parking', off(5, 23, 44, 12), `${floor} bays · south`), feat('lift', off(0, 1, 4, 6), 'Lifts'), feat('stairs', off(0, 29, 4, 6), 'Stairs'), feat('road', off(50, 23, 10, 13), 'Ramp')],
    zones: { [code]: off(0, 0, 60, 36) },
  }
}

function perimeter(): PlanDef {
  return {
    building: 'Perimeter', floor: 'G', label: 'Campus site plan', width: 140, height: 90, outline: rect(0, 0, 140, 90),
    features: [
      feat('road', rect(0, 38, 140, 8), 'Campus road'), feat('road', rect(64, 46, 8, 44), 'Vehicle entry'), feat('road', rect(18, 74, 6, 16), 'Footpath'),
      feat('building', rect(10, 6, 48, 26), 'Tower A'), feat('building', rect(80, 6, 40, 24), 'Tower B'), feat('building', rect(100, 54, 30, 18), 'Annexe'),
      feat('parking', rect(8, 50, 44, 22), 'Visitor parking'), feat('green', rect(76, 52, 20, 32), 'Lawn'), feat('green', rect(34, 76, 26, 13), 'Garden'),
    ],
    zones: { 'G-MAIN': rect(14, 84, 14, 6), 'G-2': rect(63, 83, 10, 7), 'G-SVC': rect(132, 38, 8, 8), 'MP-A': rect(78, 60, 16, 14), 'MP-B': rect(38, 78, 18, 10) },
  }
}

export function campusPlanDefs(): PlanDef[] {
  fid = 0
  return [
    perimeter(),
    ...['G', '1', '2', '3', '4', 'R'].map(towerA),
    ...['G', '1', '2'].map(towerB),
    ...['G', '1'].map(annexe),
    ...['G', 'B1', 'B2'].map(parking),
  ]
}

export const planKey = (building: string, floor: string) => `${building}::${floor}`
export const planId = (building: string, floor: string) => `fp-${building.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${floor.toLowerCase()}`

export function floorLabel(f: string) {
  return f === 'G' ? 'Ground' : f === 'R' ? 'Roof' : /^B\d/.test(f) ? `Basement ${f.slice(1)}` : `Floor ${f}`
}

/** Sort order of floors from the top of a building down. */
export function floorRank(f: string) {
  if (f === 'R') return 1000
  if (f === 'G') return 0
  if (/^B\d+$/.test(f)) return -Number(f.slice(1))
  const n = Number(f)
  return Number.isFinite(n) ? n : 500
}

/** Where doors sit by default: the wall facing the corridor (or lifts, or a road), else facing the plan's middle. */
function anchorFor(plan: Pick<FloorPlan, 'features' | 'width' | 'height'>): Pt | Pt[] {
  const c = plan.features.find((f) => f.kind === 'corridor') ?? plan.features.find((f) => f.kind === 'lift' || f.kind === 'stairs') ?? plan.features.find((f) => f.kind === 'road')
  return c ? c.points : [plan.width / 2, plan.height / 2]
}

export function defaultDoor(zone: Pick<Zone, 'shape'>, plan: Pick<FloorPlan, 'features' | 'width' | 'height'>, k = 0, count = 1): Pt | null {
  if (!zone.shape?.length) return null
  return doorOnEdge(zone.shape, anchorFor(plan), count === 1 ? 0.5 : (k + 1) / (count + 1))
}

/** A camera inside the room: near its door looking at it, or in a corner looking at the room. */
export function defaultCamera(zone: Pick<Zone, 'shape'>, door: Pt | null, nth: number): { pos: Pt; heading: number } | null {
  if (!zone.shape?.length) return null
  const c = centroid(zone.shape)
  if (door && nth === 0) {
    const pos = stepInside(door, zone.shape, 2.5)
    return { pos, heading: headingTo(pos, door) }
  }
  const b = bbox(zone.shape)
  const inset = Math.min(0.8, b.w / 4, b.h / 4)
  const corners: Pt[] = [[b.x + inset, b.y + inset], [b.x + b.w - inset, b.y + b.h - inset], [b.x + b.w - inset, b.y + inset], [b.x + inset, b.y + b.h - inset]]
  const pos = corners[nth % 4].map((v) => round(v)) as Pt
  return { pos, heading: headingTo(pos, c) }
}

/** Accuracy radius (metres) for how a sighting was made. */
export function accuracyFor(confidence: Presence['confidence'], source: string) {
  if (confidence === 'confirmed') return source === 'Access point' ? 0.8 : 1.5
  if (confidence === 'detected') return source === 'BLE beacon' ? 2.5 : 2
  return 7
}

/** A position for a sighting in a zone: just inside the door for a badge tap, anywhere in the room otherwise. */
export function placeInZone(zone: Pick<Zone, 'id' | 'shape'> | undefined, confidence: Presence['confidence'], source: string, aps: Pick<AccessPoint, 'zoneId' | 'pos'>[], rnd: () => number = Math.random): Pick<Presence, 'x' | 'y' | 'accuracy'> {
  if (!zone?.shape?.length) return {}
  const doors = aps.filter((a) => a.zoneId === zone.id && a.pos).map((a) => a.pos!) as Pt[]
  let p: Pt
  if (confidence === 'confirmed' && source === 'Access point' && doors.length) p = stepInside(doors[Math.floor(rnd() * doors.length)], zone.shape, 1 + rnd() * 1.5)
  else p = randomInside(zone.shape, rnd)
  return { x: p[0], y: p[1], accuracy: accuracyFor(confidence, source) }
}

/** Nudges a position a little, staying inside the room (people move around while seen by cameras). */
export function drift(zone: Pick<Zone, 'shape'>, p: Pt, rnd: () => number = Math.random, step = 1.2): Pt {
  if (!zone.shape?.length) return p
  for (let k = 0; k < 8; k++) {
    const q: Pt = [round(p[0] + (rnd() - 0.5) * 2 * step), round(p[1] + (rnd() - 0.5) * 2 * step)]
    if (inside(q, zone.shape) && edgeDistance(q, zone.shape) >= 0.5) return q
  }
  return p
}

interface InstallInput {
  zones: Zone[]
  accessPoints: AccessPoint[]
  cameras: Camera[]
  presence: Presence[]
}

/** Builds the campus plans and places every zone, door, camera and person on them. Pure: returns new arrays. */
export function installCampusPlans(d: InstallInput, now: string, rnd: () => number = Math.random) {
  const defs = campusPlanDefs()
  const plans: FloorPlan[] = defs.map((p) => ({ id: planId(p.building, p.floor), createdAt: now, updatedAt: now, facility: 'HQ Campus', building: p.building, floor: p.floor, label: p.label, width: p.width, height: p.height, outline: p.outline, features: p.features, backdrop: null }))
  const shapes = new Map<string, Pt[]>()
  for (const p of defs) for (const [code, pts] of Object.entries(p.zones)) shapes.set(code, pts)
  const zones = d.zones.map((z) => (z.shape?.length || !shapes.has(z.code) ? z : { ...z, shape: shapes.get(z.code)! }))
  const zoneById = new Map(zones.map((z) => [z.id, z]))
  const planOf = (z: Zone) => plans.find((p) => p.building === z.building && p.floor === z.floor)

  const apCount = new Map<string, number>()
  for (const a of d.accessPoints) apCount.set(a.zoneId, (apCount.get(a.zoneId) ?? 0) + 1)
  const apSeen = new Map<string, number>()
  const accessPoints = d.accessPoints.map((a) => {
    if (a.pos) return a
    const z = zoneById.get(a.zoneId)
    const plan = z && planOf(z)
    const k = apSeen.get(a.zoneId) ?? 0
    apSeen.set(a.zoneId, k + 1)
    const pos = z && plan ? defaultDoor(z, plan, k, apCount.get(a.zoneId) ?? 1) : null
    return pos ? { ...a, pos } : a
  })
  const apById = new Map(accessPoints.map((a) => [a.id, a]))

  const camSeen = new Map<string, number>()
  const cameras = d.cameras.map((c) => {
    if (c.pos || !c.zoneId) return c
    const z = zoneById.get(c.zoneId)
    if (!z) return c
    const n = camSeen.get(z.id) ?? 0
    camSeen.set(z.id, n + 1)
    const door = (c.accessPointId && apById.get(c.accessPointId)?.pos) || null
    const placed = defaultCamera(z, door, n)
    return placed ? { ...c, pos: placed.pos, heading: placed.heading } : c
  })

  const presence = d.presence.map((p) => (p.x !== undefined ? p : { ...p, ...placeInZone(zoneById.get(p.zoneId), p.confidence, p.source, accessPoints, rnd) }))
  return { floorPlans: plans, zones, accessPoints, cameras, presence }
}
