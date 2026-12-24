'use client'

// SVG layers of a floor plan. Units are plan metres; strokes do not scale with zoom.
import * as React from 'react'
import { distance } from '@/securedpd/lib/format'
import type { AccessPoint, Camera, FloorPlan, PlanFeature, Presence, Pt, Zone } from '../../data/types'
import { bbox, centroid, pointsAttr, randomInside } from '../../data/geometry'

export const mix = (v: string, pct: number) => `color-mix(in oklab, var(${v}) ${pct}%, transparent)`

export const ZONE_TONE: Record<Zone['classification'], string> = { general: '--chart-1', restricted: '--warn', high_security: '--danger', private: '--violet' }

const FEATURE_STYLE: Record<PlanFeature['kind'], { fill: string; stroke?: string; dash?: string; pattern?: string }> = {
  corridor: { fill: mix('--muted-foreground', 7) },
  lift: { fill: mix('--muted-foreground', 14), pattern: 'url(#pl-hatch)' },
  stairs: { fill: mix('--muted-foreground', 10), pattern: 'url(#pl-stairs)' },
  washroom: { fill: mix('--muted-foreground', 9), stroke: mix('--muted-foreground', 35) },
  room: { fill: 'transparent', stroke: mix('--muted-foreground', 40), dash: '3 2' },
  entrance: { fill: mix('--primary', 22), stroke: 'var(--primary)' },
  road: { fill: mix('--muted-foreground', 16) },
  green: { fill: mix('--ok', 14) },
  parking: { fill: mix('--muted-foreground', 6), pattern: 'url(#pl-bays)' },
  building: { fill: 'var(--card-solid, var(--card))', stroke: mix('--foreground', 45) },
  void: { fill: 'var(--background)', stroke: mix('--muted-foreground', 30), dash: '2 2' },
}

function hash(s: string) {
  let h = 2166136261
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  return h
}
function seeded(s: string) {
  let a = hash(s)
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

/** Where to draw a sighting: its recorded position, or a stable spot in its room when only the room is known. */
export function positionOf(p: Presence, zone: Zone | undefined): { pt: Pt; accuracy: number; roomLevel: boolean } | null {
  if (p.x !== undefined && p.y !== undefined) return { pt: [p.x, p.y], accuracy: p.accuracy ?? 2, roomLevel: false }
  if (!zone?.shape?.length) return null
  const b = bbox(zone.shape)
  return { pt: randomInside(zone.shape, seeded(p.id)), accuracy: Math.max(b.w, b.h) / 2, roomLevel: true }
}

export function PlanDefs() {
  return (
    <defs>
      <pattern id="pl-grid" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M1 0H0V1" fill="none" stroke="var(--grid-line, var(--border))" strokeWidth={0.6} vectorEffect="non-scaling-stroke" opacity={0.35} /></pattern>
      <pattern id="pl-grid5" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M5 0H0V5" fill="none" stroke="var(--grid-line, var(--border))" strokeWidth={0.8} vectorEffect="non-scaling-stroke" opacity={0.7} /></pattern>
      <pattern id="pl-hatch" width="0.8" height="0.8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="0.8" stroke="var(--muted-foreground)" strokeWidth={0.12} opacity={0.5} /></pattern>
      <pattern id="pl-stairs" width="0.6" height="0.6" patternUnits="userSpaceOnUse"><line x1="0" y1="0" x2="0.6" y2="0" stroke="var(--muted-foreground)" strokeWidth={0.08} opacity={0.6} /></pattern>
      <pattern id="pl-bays" width="2.5" height="6" patternUnits="userSpaceOnUse"><line x1="0" y1="0" x2="0" y2="6" stroke="var(--muted-foreground)" strokeWidth={0.1} opacity={0.55} /></pattern>
      <pattern id="pl-lock" width="1" height="1" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><line x1="0" y1="0" x2="0" y2="1" stroke="var(--danger)" strokeWidth={0.18} opacity={0.5} /></pattern>
      <filter id="pl-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="0.35" /></filter>
    </defs>
  )
}

/** Grid, the client's drawing, the building outline and its non-zone shapes. */
export function PlanBase({ plan, showBackdrop = true, showGrid = true, outline, features, backdrop }: { plan: Pick<FloorPlan, 'width' | 'height' | 'outline' | 'features' | 'backdrop'>; showBackdrop?: boolean; showGrid?: boolean; outline?: Pt[]; features?: PlanFeature[]; backdrop?: FloorPlan['backdrop'] }) {
  const ol = outline ?? plan.outline
  const fs = features ?? plan.features
  const bd = backdrop === undefined ? plan.backdrop : backdrop
  return (
    <g>
      {showGrid && <><rect x={-200} y={-200} width={plan.width + 400} height={plan.height + 400} fill="url(#pl-grid)" /><rect x={-200} y={-200} width={plan.width + 400} height={plan.height + 400} fill="url(#pl-grid5)" /></>}
      {showBackdrop && bd && <image href={bd.src} x={bd.x} y={bd.y} width={bd.w} height={bd.h} opacity={bd.opacity} preserveAspectRatio="none" />}
      <polygon points={pointsAttr(ol)} style={{ fill: bd && showBackdrop ? 'transparent' : 'var(--card-solid, var(--card))', stroke: mix('--foreground', 55) }} strokeWidth={2.2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      {fs.map((f) => {
        const st = FEATURE_STYLE[f.kind]
        return (
          <g key={f.id}>
            <polygon points={pointsAttr(f.points)} style={{ fill: st.fill, stroke: st.stroke ?? 'none' }} strokeWidth={1} strokeDasharray={st.dash} vectorEffect="non-scaling-stroke" />
            {st.pattern && <polygon points={pointsAttr(f.points)} fill={st.pattern} />}
          </g>
        )
      })}
    </g>
  )
}

/** Labels for non-zone shapes, drawn above zones so they stay readable. */
export function FeatureLabels({ features, mpp }: { features: PlanFeature[]; mpp: number }) {
  return (
    <g pointerEvents="none">
      {features.filter((f) => f.label && f.kind !== 'corridor').map((f) => {
        const b = bbox(f.points)
        const [cx, cy] = centroid(f.points)
        const fsz = Math.min(11 * mpp, b.h / 2.2, b.w / Math.max(4, f.label!.length * 0.62))
        if (fsz < 4.5 * mpp) return null
        return <text key={f.id} x={cx} y={cy} fontSize={fsz} textAnchor="middle" dominantBaseline="middle" fill="var(--muted-foreground)" fontWeight={f.kind === 'building' ? 600 : 500} letterSpacing={0.02}>{f.label}</text>
      })}
    </g>
  )
}

export function ZoneShapes({ zones, counts, mpp, selectedId, onZoneClick, hoverable = true }: { zones: Zone[]; counts?: Map<string, number>; mpp: number; selectedId?: string | null; onZoneClick?: (z: Zone) => void; hoverable?: boolean }) {
  return (
    <g>
      {zones.filter((z) => z.shape?.length).map((z) => {
        const tone = ZONE_TONE[z.classification]
        const locked = z.status === 'locked_down'
        const sel = selectedId === z.id
        return (
          <g key={z.id} className={hoverable ? 'group cursor-pointer' : undefined} onClick={onZoneClick ? (e) => { e.stopPropagation(); onZoneClick(z) } : undefined}>
            <polygon points={pointsAttr(z.shape!)} style={{ fill: mix(tone, sel ? 26 : 13), stroke: locked ? 'var(--danger)' : mix(tone, 75) }} strokeWidth={sel ? 2.4 : 1.3} strokeDasharray={locked ? '6 4' : undefined} vectorEffect="non-scaling-stroke" className={hoverable ? 'transition-[fill] group-hover:[fill:color-mix(in_oklab,var(--foreground)_8%,transparent)]' : undefined} />
            {locked && <polygon points={pointsAttr(z.shape!)} fill="url(#pl-lock)" pointerEvents="none" />}
            <ZoneLabel z={z} n={counts?.get(z.id)} mpp={mpp} />
          </g>
        )
      })}
    </g>
  )
}

function ZoneLabel({ z, n, mpp }: { z: Zone; n?: number; mpp: number }) {
  const b = bbox(z.shape!)
  const fsz = Math.min(12.5 * mpp, b.h / 3.2, b.w / Math.max(5, z.name.length * 0.6))
  if (fsz < 4 * mpp) return null
  const x = b.x + Math.min(0.8, b.w * 0.05) + 0.2, y = b.y + Math.min(0.8, b.h * 0.08) + fsz
  const tone = ZONE_TONE[z.classification]
  return (
    <g pointerEvents="none">
      <text x={x} y={y} fontSize={fsz} fontWeight={600} fill="var(--foreground)" opacity={0.85}>{z.name}</text>
      {n !== undefined && <text x={b.x + b.w - 0.6} y={y} fontSize={fsz} fontWeight={700} textAnchor="end" style={{ fill: `var(${tone})` }}>{z.classification === 'private' ? `${n} · count only` : n}</text>}
      {z.status === 'locked_down' && <text x={x} y={y + fsz * 1.25} fontSize={fsz * 0.8} fontWeight={700} fill="var(--danger)">LOCKED DOWN</text>}
    </g>
  )
}

const DOOR_TONE: Record<AccessPoint['status'], string> = { online: 'var(--ok)', offline: 'var(--muted-foreground)', forced_open: 'var(--danger)', held_open: 'var(--warn)' }

export function DoorMarks({ doors, mpp, onClick, selectedId }: { doors: AccessPoint[]; mpp: number; onClick?: (a: AccessPoint) => void; selectedId?: string | null }) {
  const r = Math.max(0.35, 4.5 * mpp)
  return (
    <g>
      {doors.filter((a) => a.pos).map((a) => {
        const [x, y] = a.pos!
        const locked = a.mode === 'locked'
        return (
          <g key={a.id} className={onClick ? 'cursor-pointer' : undefined} onClick={onClick ? (e) => { e.stopPropagation(); onClick(a) } : undefined}>
            <title>{`${a.name} · ${a.status.replace('_', ' ')}${a.mode !== 'normal' ? ` · ${a.mode}` : ''}`}</title>
            {selectedId === a.id && <circle cx={x} cy={y} r={r * 2.2} fill="none" stroke="var(--primary)" strokeWidth={2} vectorEffect="non-scaling-stroke" />}
            <rect x={x - r} y={y - r} width={r * 2} height={r * 2} rx={r * 0.35} style={{ fill: 'var(--card-solid, var(--card))', stroke: locked ? 'var(--danger)' : DOOR_TONE[a.status] }} strokeWidth={1.8} vectorEffect="non-scaling-stroke" />
            <rect x={x - r * 0.45} y={y - r * 0.45} width={r * 0.9} height={r * 0.9} rx={r * 0.2} style={{ fill: locked ? 'var(--danger)' : DOOR_TONE[a.status] }} />
          </g>
        )
      })}
    </g>
  )
}

const CAM_TONE = (c: Camera) => (c.status === 'online' ? 'var(--info)' : c.status === 'offline' ? 'var(--muted-foreground)' : 'var(--danger)')

export function CameraMarks({ cameras, zones = [], mpp, onClick, selectedId, showCones = true }: { cameras: Camera[]; zones?: Zone[]; mpp: number; onClick?: (c: Camera) => void; selectedId?: string | null; showCones?: boolean }) {
  const r = Math.max(0.3, 4 * mpp)
  // A camera sees only its own room: cones are clipped to the room's outline.
  const rooms = zones.filter((z) => z.shape?.length && cameras.some((c) => c.zoneId === z.id))
  const clipped = new Set(rooms.map((z) => z.id))
  return (
    <g>
      <defs>{rooms.map((z) => <clipPath key={z.id} id={`pl-cc-${z.id}`}><polygon points={pointsAttr(z.shape!)} /></clipPath>)}</defs>
      {cameras.filter((c) => c.pos).map((c) => {
        const [x, y] = c.pos!
        const h = ((c.heading ?? 0) * Math.PI) / 180
        const range = c.kind === 'anpr' ? 9 : 6, half = (35 * Math.PI) / 180
        const a: Pt = [x + range * Math.cos(h - half), y + range * Math.sin(h - half)]
        const b: Pt = [x + range * Math.cos(h + half), y + range * Math.sin(h + half)]
        const tone = CAM_TONE(c)
        return (
          <g key={c.id} className={onClick ? 'cursor-pointer' : undefined} onClick={onClick ? (e) => { e.stopPropagation(); onClick(c) } : undefined}>
            <title>{`${c.name} · ${c.kind.toUpperCase()} · ${c.status}`}</title>
            {showCones && <path clipPath={c.zoneId && clipped.has(c.zoneId) ? `url(#pl-cc-${c.zoneId})` : undefined} d={`M${x} ${y} L${a[0]} ${a[1]} A${range} ${range} 0 0 1 ${b[0]} ${b[1]} Z`} style={{ fill: c.status === 'online' ? mix('--info', 9) : mix('--danger', 7) }} pointerEvents="none" />}
            {selectedId === c.id && <circle cx={x} cy={y} r={r * 2.4} fill="none" stroke="var(--primary)" strokeWidth={2} vectorEffect="non-scaling-stroke" />}
            <circle cx={x} cy={y} r={r} style={{ fill: tone }} stroke="var(--card-solid, var(--card))" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
            <line x1={x} y1={y} x2={x + r * 1.9 * Math.cos(h)} y2={y + r * 1.9 * Math.sin(h)} style={{ stroke: tone }} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinecap="round" />
          </g>
        )
      })}
    </g>
  )
}

export interface Dot { p: Presence; pt: Pt; accuracy: number; roomLevel: boolean }

const DOT_TONE = (p: Presence) => (p.visitId ? '--violet' : p.confidence === 'confirmed' ? '--chart-1' : p.confidence === 'detected' ? '--chart-2' : '--muted-foreground')

/** People. Private rooms never show dots. Positions glide when they change. */
export function PeopleDots({ dots, mpp, highlightId, showAccuracy, onClick, label }: { dots: Dot[]; mpp: number; highlightId?: string | null; showAccuracy?: boolean; onClick?: (p: Presence) => void; label?: string }) {
  const r = Math.max(0.25, 4 * mpp)
  const hl = dots.find((d) => d.p.personId && d.p.personId === highlightId)
  return (
    <g>
      {dots.filter((d) => d !== hl).map(({ p, pt, accuracy, roomLevel }) => {
        const tone = DOT_TONE(p)
        return (
          <g key={p.id} style={{ transform: `translate(${pt[0]}px, ${pt[1]}px)`, transition: 'transform 1.4s cubic-bezier(.3,.7,.2,1)' }} className={onClick && p.personId ? 'cursor-pointer' : undefined} onClick={onClick && p.personId ? (e) => { e.stopPropagation(); onClick(p) } : undefined}>
            <title>{`${p.visitId ? 'Visitor' : 'Person'} · ${p.confidence} · ${p.source}${roomLevel ? ' · room only' : ` · ±${distance(accuracy)}`}`}</title>
            {showAccuracy && !roomLevel && <circle r={accuracy} style={{ fill: mix(tone, 8), stroke: mix(tone, 35) }} strokeWidth={0.8} strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />}
            <circle r={r * 2.6} fill="transparent" />
            <circle r={r} style={{ fill: `var(${tone})` }} opacity={p.confidence === 'estimated' ? 0.5 : 0.95} stroke="var(--card-solid, var(--card))" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          </g>
        )
      })}
      {hl && (
        <g style={{ transform: `translate(${hl.pt[0]}px, ${hl.pt[1]}px)`, transition: 'transform 1.4s cubic-bezier(.3,.7,.2,1)' }} pointerEvents="none">
          {!hl.roomLevel && <circle r={hl.accuracy} style={{ fill: mix('--warn', 14), stroke: 'var(--warn)' }} strokeWidth={1.2} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />}
          <circle r={r * 2.4} fill="none" stroke="var(--warn)" strokeWidth={2} vectorEffect="non-scaling-stroke">
            <animate attributeName="r" values={`${r * 1.6};${r * 4};${r * 1.6}`} dur="1.8s" repeatCount="indefinite" />
            <animate attributeName="opacity" values="0.9;0;0.9" dur="1.8s" repeatCount="indefinite" />
          </circle>
          <circle r={r * 1.5} fill="var(--warn)" stroke="var(--card-solid, var(--card))" strokeWidth={2} vectorEffect="non-scaling-stroke" />
          {label && (
            <g transform={`translate(${r * 2.2}, ${-r * 2.2})`}>
              <rect x={0} y={-11 * mpp} width={(label.length * 6.4 + 14) * mpp} height={18 * mpp} rx={5 * mpp} fill="var(--warn)" />
              <text x={7 * mpp} y={2.5 * mpp} fontSize={11 * mpp} fontWeight={700} fill="#1a1200">{label}</text>
            </g>
          )}
        </g>
      )}
    </g>
  )
}
