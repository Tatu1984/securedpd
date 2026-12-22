'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { cn } from '@/lib/utils'
import { useDB } from '../data/store'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Presence, Zone } from '../data/types'

function layoutZones(zones: Zone[], W: number, H: number) {
  const n = zones.length
  const cols = n <= 2 ? n : n <= 4 ? 2 : 3
  const rows = Math.ceil(n / cols)
  const gap = 6
  const cw = (W - gap * (cols + 1)) / cols
  const ch = (H - gap * (rows + 1)) / rows
  return zones.map((z, i) => ({ z, x: gap + (i % cols) * (cw + gap), y: gap + Math.floor(i / cols) * (ch + gap), w: cw, h: ch }))
}

function hash(s: string) {
  let h = 0
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return h
}

export function FloorMap({ height = 240, building: b0, floor: f0, highlightPersonId, onZoneClick, selectable = true }: { height?: number; building?: string; floor?: string; highlightPersonId?: string | null; onZoneClick?: (z: Zone) => void; selectable?: boolean }) {
  const router = useRouter()
  const zones = useDB((d) => d.zones.filter((z) => !z.deletedAt))
  const presence = useDB((d) => d.presence.filter((p) => !p.deletedAt))
  const buildings = React.useMemo(() => [...new Set(zones.map((z) => z.building))], [zones])
  const [building, setBuilding] = React.useState(b0 ?? 'Tower A')
  const floors = React.useMemo(() => [...new Set(zones.filter((z) => z.building === building).map((z) => z.floor))], [zones, building])
  const [floor, setFloor] = React.useState(f0 ?? '3')
  React.useEffect(() => { if (b0) setBuilding(b0) }, [b0])
  React.useEffect(() => { if (f0) setFloor(f0) }, [f0])
  React.useEffect(() => { if (!floors.includes(floor) && floors.length) setFloor(floors[0]) }, [floors, floor])
  const fz = zones.filter((z) => z.building === building && z.floor === floor)
  const W = 300, H = 150
  const boxes = layoutZones(fz, W, H)
  const byZone = (id: string) => presence.filter((p) => p.zoneId === id)

  return (
    <div>
      {selectable && (
        <div className="mb-2 flex gap-2">
          <Select value={building} onValueChange={setBuilding}><SelectTrigger className="h-8 flex-1 text-xs"><SelectValue /></SelectTrigger><SelectContent>{buildings.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}</SelectContent></Select>
          <Select value={floor} onValueChange={setFloor}><SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger><SelectContent>{floors.map((f) => <SelectItem key={f} value={f}>{f === 'G' ? 'Ground' : `Floor ${f}`}</SelectItem>)}</SelectContent></Select>
        </div>
      )}
      <svg viewBox={`0 0 ${W} ${H}`} style={{ height }} className="w-full">
        {boxes.map(({ z, x, y, w, h }) => {
          const ps = byZone(z.id)
          const isPrivate = z.classification === 'private'
          const hot = z.classification === 'high_security' || z.status === 'locked_down'
          return (
            <g key={z.id} className="cursor-pointer" onClick={() => (onZoneClick ? onZoneClick(z) : router.push(`/zones/${z.id}`))}>
              <rect x={x} y={y} width={w} height={h} rx={8} fill={hot ? 'var(--danger-bg)' : isPrivate ? 'var(--violet-bg)' : 'var(--muted)'} stroke={hot ? 'var(--danger)' : 'var(--border)'} strokeDasharray={hot ? '4 3' : undefined} strokeWidth={1.2} />
              <text x={x + 6} y={y + 12} fontSize={7.5} fill="var(--muted-foreground)">{z.name.length > 22 ? z.name.slice(0, 21) + '…' : z.name}</text>
              <text x={x + w - 6} y={y + 12} fontSize={7.5} textAnchor="end" fill="var(--foreground)" fontWeight={600}>{ps.length}</text>
              {isPrivate ? (
                <text x={x + w / 2} y={y + h / 2 + 6} fontSize={8} textAnchor="middle" fill="var(--violet)">{ps.length} present · count only</text>
              ) : (
                ps.slice(0, 18).map((p: Presence) => {
                  const k = hash(p.id)
                  const cx = x + 8 + (k % 1000) / 1000 * (w - 16)
                  const cy = y + 18 + ((k >> 10) % 1000) / 1000 * (h - 24)
                  const me = highlightPersonId && p.personId === highlightPersonId
                  const color = me ? 'var(--warn)' : p.visitId ? 'var(--violet)' : p.confidence === 'confirmed' ? 'var(--chart-1)' : p.confidence === 'detected' ? 'var(--chart-2)' : 'var(--muted-foreground)'
                  return (
                    <circle key={p.id} cx={cx} cy={cy} r={me ? 4.5 : 3} fill={color} opacity={p.confidence === 'estimated' ? 0.5 : 0.95}>
                      <animate attributeName="r" values={me ? '4;7;4' : '2.6;4.2;2.6'} dur={`${1.4 + (k % 4) * 0.3}s`} repeatCount="indefinite" />
                    </circle>
                  )
                })
              )}
            </g>
          )
        })}
        {!boxes.length && <text x={W / 2} y={H / 2} textAnchor="middle" fontSize={9} fill="var(--muted-foreground)">No zones on this floor</text>}
      </svg>
      <div className={cn('mt-1 flex flex-wrap gap-3 text-[10.5px] text-muted-foreground')}>
        <span className="flex items-center gap-1"><i className="size-2 rounded-full bg-[var(--chart-1)]" />confirmed</span>
        <span className="flex items-center gap-1"><i className="size-2 rounded-full bg-[var(--chart-2)]" />detected</span>
        <span className="flex items-center gap-1"><i className="size-2 rounded-full bg-muted-foreground/50" />estimated</span>
        <span className="flex items-center gap-1"><i className="size-2 rounded-full bg-violet" />visitor</span>
      </div>
    </div>
  )
}
