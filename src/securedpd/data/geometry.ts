// Plane geometry for floor plans. All coordinates are metres, origin at the plan's top-left, y down.
import type { Pt } from './types'

export const rect = (x: number, y: number, w: number, h: number): Pt[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]

export function circle(cx: number, cy: number, r: number, n = 24): Pt[] {
  return Array.from({ length: n }, (_, i) => [round(cx + r * Math.cos((i / n) * Math.PI * 2)), round(cy + r * Math.sin((i / n) * Math.PI * 2))] as Pt)
}

export const round = (v: number, step = 0.1) => Number((Math.round(v / step) * step).toFixed(3))

export function bbox(pts: Pt[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

export function area(pts: Pt[]) {
  let a = 0
  for (let i = 0; i < pts.length; i++) { const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length]; a += x0 * y1 - x1 * y0 }
  return Math.abs(a) / 2
}

/** Area-weighted centroid; falls back to the vertex average for degenerate shapes. */
export function centroid(pts: Pt[]): Pt {
  let a = 0, cx = 0, cy = 0
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length]
    const f = x0 * y1 - x1 * y0
    a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f
  }
  if (Math.abs(a) < 1e-9) return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length]
  return [cx / (3 * a), cy / (3 * a)]
}

export function inside([x, y]: Pt, pts: Pt[]) {
  let c = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c
  }
  return c
}

export const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Closest point to p on segment a–b. */
export function nearestOnSegment(p: Pt, a: Pt, b: Pt): Pt {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const l = dx * dx + dy * dy
  const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0
  return [a[0] + t * dx, a[1] + t * dy]
}

/** Distance from p to the polygon's edge (0 on the edge). */
export function edgeDistance(p: Pt, pts: Pt[]) {
  let d = Infinity
  for (let i = 0; i < pts.length; i++) d = Math.min(d, dist(p, nearestOnSegment(p, pts[i], pts[(i + 1) % pts.length])))
  return d
}

/** A random point inside the polygon, at least `inset` metres from its walls when the shape allows. */
export function randomInside(pts: Pt[], rnd: () => number = Math.random, inset = 0.8): Pt {
  const b = bbox(pts)
  let best: Pt = centroid(pts)
  for (let k = 0; k < 40; k++) {
    const p: Pt = [b.x + rnd() * b.w, b.y + rnd() * b.h]
    if (!inside(p, pts)) continue
    best = p
    if (edgeDistance(p, pts) >= inset) return [round(p[0]), round(p[1])]
  }
  return [round(best[0]), round(best[1])]
}

/** Moves p toward the polygon's centroid by `by` metres (used to put a person just inside a door). */
export function stepInside(p: Pt, pts: Pt[], by: number): Pt {
  const c = centroid(pts)
  const d = dist(p, c) || 1
  const t = Math.min(1, by / d)
  return [round(p[0] + (c[0] - p[0]) * t), round(p[1] + (c[1] - p[1]) * t)]
}

/** Distance from p to a polygon (0 when inside it). */
export function distanceToPolygon(p: Pt, pts: Pt[]) {
  return inside(p, pts) ? 0 : edgeDistance(p, pts)
}

/**
 * A point on the room's wall that faces `toward` (a point, or an area such as a corridor), offset along that wall
 * by `frac` (0.5 = middle). Among walls that touch the area, the longest wins.
 */
export function doorOnEdge(pts: Pt[], toward: Pt | Pt[], frac = 0.5): Pt {
  const area = Array.isArray(toward[0]) ? (toward as Pt[]) : null
  let best = 0, bd = Infinity
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length]
    const len = dist(a, b)
    if (len < 1.5) continue
    const m: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    const d = (area ? distanceToPolygon(m, area) : dist(m, toward as Pt)) - len * 0.01
    if (d < bd) { bd = d; best = i }
  }
  const a = pts[best], b = pts[(best + 1) % pts.length]
  return [round(a[0] + (b[0] - a[0]) * frac), round(a[1] + (b[1] - a[1]) * frac)]
}

/** Heading in degrees (0 = east, clockwise, as SVG draws it) from a to b. */
export const headingTo = (a: Pt, b: Pt) => (Math.round((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI) + 360) % 360

export const pointsAttr = (pts: Pt[]) => pts.map((p) => `${p[0]},${p[1]}`).join(' ')
