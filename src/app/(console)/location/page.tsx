'use client'

import * as React from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Search, MapPin, Users, DoorOpen, ShieldAlert, X, Crosshair, Video, Layers, Navigation, Building2 } from 'lucide-react'
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useDB } from '@/securedpd/data/store'
import { Avatar, CardTitle, Glass, Kpi, PageHeader, Pill } from '@/securedpd/ui/kit'
import { logSensitiveView } from '@/securedpd/services/audit-admin'
import { ago, distance } from '@/securedpd/lib/format'
import { cn } from '@/lib/utils'
import { floorLabel } from '@/securedpd/data/floorplans'
import { dist } from '@/securedpd/data/geometry'
import { PlanCanvas, FloorPicker, useFloor, usePlanIndex, type PlanCanvasHandle } from '@/securedpd/ui/plan/plan-canvas'
import { positionOf } from '@/securedpd/ui/plan/plan-layers'
import { Legend } from '@/securedpd/ui/floor-map'
import type { Pt } from '@/securedpd/data/types'

const CONF = { confirmed: { tone: 'ok', label: 'Confirmed presence', hint: 'Verified at an access point or by face match' }, detected: { tone: 'info', label: 'Detected in zone', hint: 'Seen by a camera or beacon, not at a door' }, estimated: { tone: 'muted', label: 'Estimated location', hint: 'Inferred from Wi-Fi — least reliable' } } as const

export default function LocationPage() {
  const router = useRouter()
  const presence = useDB((d) => d.presence.filter((p) => !p.deletedAt))
  const employees = useDB((d) => d.employees)
  const zones = useDB((d) => d.zones.filter((z) => !z.deletedAt))
  const departments = useDB((d) => d.departments)
  const accessPoints = useDB((d) => d.accessPoints.filter((a) => !a.deletedAt))
  const cameras = useDB((d) => d.cameras.filter((c) => !c.deletedAt))
  const index = usePlanIndex()
  const zoneById = React.useMemo(() => new Map(zones.map((z) => [z.id, z])), [zones])
  const restricted = presence.filter((p) => ['restricted', 'high_security'].includes(zoneById.get(p.zoneId)?.classification ?? ''))

  const [q, setQ] = React.useState('')
  const [sel, setSel] = React.useState<string | null>(null)
  const [follow, setFollow] = React.useState(true)
  const [floorSel, setFloorSel] = React.useState({ building: 'Tower A', floor: 'G' })
  const [layers, setLayers] = React.useState({ cameras: true, doors: true, accuracy: false })
  const canvas = React.useRef<PlanCanvasHandle>(null)

  const results = q.trim().length > 1 ? employees.filter((e) => !e.deletedAt && e.name.toLowerCase().includes(q.toLowerCase())).slice(0, 6) : []
  const selP = sel ? presence.find((p) => p.personId === sel) : undefined
  const selE = sel ? employees.find((e) => e.id === sel) : undefined
  const selZ = selP ? zoneById.get(selP.zoneId) : undefined
  const selPos = selP ? positionOf(selP, selZ) : null

  // The floor on screen: the selected person's while following, otherwise the one picked.
  const shown = follow && selZ ? { building: selZ.building, floor: selZ.floor } : floorSel
  const f = useFloor(shown.building, shown.floor)

  // Glide to the person whenever their position changes (live), while following.
  const lastFocus = React.useRef<string>('')
  React.useEffect(() => {
    if (!follow || !selPos || !f.plan || selZ?.building !== f.plan.building || selZ?.floor !== f.plan.floor) return
    const key = `${sel}:${selPos.pt.join(',')}:${f.plan.id}`
    if (key === lastFocus.current) return
    lastFocus.current = key
    const t = setTimeout(() => canvas.current?.focusOn(selPos.pt, 32), 60)
    return () => clearTimeout(t)
  }, [follow, sel, selPos, f.plan, selZ])

  const counts = React.useMemo(() => {
    const m = new Map<string, number>()
    for (const p of presence) { const z = zoneById.get(p.zoneId); if (z) m.set(`${z.building}::${z.floor}`, (m.get(`${z.building}::${z.floor}`) ?? 0) + 1) }
    return m
  }, [presence, zoneById])
  // Red marker on a floor only when something there needs attention now: a locked-down zone.
  const alerts = React.useMemo(() => new Set(zones.filter((z) => z.status === 'locked_down').map((z) => `${z.building}::${z.floor}`)), [zones])

  const byDept = departments.filter((d) => !d.parentId && !d.deletedAt).map((d) => ({ name: d.code, count: presence.filter((p) => employees.find((e) => e.id === p.personId)?.departmentId === d.id).length }))
  const rooms = zones.filter((z) => z.name.startsWith('Conference') || z.name === 'Board Room' || z.classification === 'private')

  const locate = (id: string) => {
    const e = employees.find((x) => x.id === id)
    if (!e) return
    logSensitiveView('location', id, `Located ${e.name}`).then(undefined, () => {})
    lastFocus.current = ''
    setSel(id); setQ(''); setFollow(true)
  }
  const clear = () => { setSel(null); canvas.current?.fit() }

  // Nearest door and camera to where the person is.
  const near = (() => {
    if (!selPos || !selZ) return null
    const pt = selPos.pt
    const doors = accessPoints.filter((a) => a.zoneId === selZ.id && a.pos).map((a) => ({ a, d: dist(pt, a.pos as Pt) })).sort((x, y) => x.d - y.d)
    const cams = cameras.filter((c) => c.zoneId === selZ.id && c.pos).map((c) => ({ c, d: dist(pt, c.pos as Pt) })).sort((x, y) => x.d - y.d)
    return { door: doors[0], cam: cams[0] }
  })()

  return (
    <div>
      <PageHeader title="Live location" description="Where people are on each floor, drawn to scale. Every dot carries how it was seen — confirmed, detected or estimated — and how far off it may be. Washrooms and private rooms show counts only; every person lookup is logged." />
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="People tracked on site" value={presence.filter((p) => p.personId).length} icon={Users} tone="info" />
        <Kpi label="Visitors on site" value={presence.filter((p) => p.visitId).length} icon={Users} tone="violet" />
        <Kpi label="In restricted zones" value={restricted.length} icon={ShieldAlert} tone="warn" />
        <Kpi label="Confirmed at a door" value={presence.filter((p) => p.confidence === 'confirmed').length} icon={DoorOpen} tone="ok" />
      </div>

      <div className="grid gap-4 xl:grid-cols-[320px_1fr]">
        <Glass className="p-4">
          <CardTitle icon={Crosshair}>Find a person</CardTitle>
          <div className="relative"><Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a name…" className="pl-9" /></div>
          {results.length > 0 && <div className="mt-2 space-y-1">{results.map((e) => <button key={e.id} onClick={() => locate(e.id)} className="flex w-full items-center gap-2 rounded-lg p-2 text-left text-sm hover:bg-muted"><Avatar name={e.name} size={26} />{e.name}<span className="ml-auto text-xs text-muted-foreground">{e.empId}</span></button>)}</div>}
          {selE ? (
            <div className="mt-4 rounded-xl border p-3">
              <div className="flex items-center gap-2"><Avatar name={selE.name} size={36} /><div className="flex-1"><Link href={`/people/${selE.id}`} className="font-semibold hover:underline">{selE.name}</Link><div className="text-xs text-muted-foreground">{selE.designation}</div></div><Button size="icon" variant="ghost" className="size-7" onClick={clear} aria-label="Clear"><X className="size-4" /></Button></div>
              {selP && selZ ? (
                <div className="mt-3 space-y-2.5">
                  <div className="flex items-center gap-1 text-xs text-muted-foreground"><Building2 className="size-3.5" />{selZ.building === 'Perimeter' ? 'Campus grounds' : selZ.building}<span>›</span><b className="text-foreground">{floorLabel(selZ.floor)}</b></div>
                  <div className="flex items-center gap-1.5 text-sm"><MapPin className="size-4 text-warn" /><b>{selZ.classification === 'private' ? 'Private area (not shown by name)' : selZ.name}</b></div>
                  {selZ.classification !== 'private' && selPos && (
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-lg bg-muted/60 p-2"><div className="text-muted-foreground">Accuracy</div><b className="text-sm">{selPos.roomLevel ? 'Room only' : `± ${distance(selPos.accuracy)}`}</b></div>
                      <div className="rounded-lg bg-muted/60 p-2"><div className="text-muted-foreground">Last seen</div><b className="text-sm">{ago(selP.at)}</b></div>
                      {near?.door && <div className="col-span-2 rounded-lg bg-muted/60 p-2"><div className="text-muted-foreground">Nearest door</div><b>{near.door.a.name.split(' · ').pop()}</b> · {distance(near.door.d, 1)} away</div>}
                    </div>
                  )}
                  <div className="text-xs text-muted-foreground">via {selP.source}</div>
                  <div className="space-y-1">{(['confirmed', 'detected', 'estimated'] as const).map((c) => <div key={c} className={cn('flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs', selP.confidence === c ? 'bg-accent font-semibold' : 'opacity-50')}><Pill tone={CONF[c].tone}>{CONF[c].label}</Pill><span className="truncate">{CONF[c].hint}</span></div>)}</div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button size="sm" variant="outline" onClick={() => { setFollow(true); lastFocus.current = ''; if (selPos) canvas.current?.focusOn(selPos.pt, 32) }}><Navigation className="size-3.5" />Show on map</Button>
                    {near?.cam && <Button size="sm" variant="outline" onClick={() => router.push(`/cameras/${near.cam!.c.id}`)}><Video className="size-3.5" />Nearest camera</Button>}
                  </div>
                </div>
              ) : <p className="mt-3 text-sm text-muted-foreground">Not on site — last exit recorded at the gate.</p>}
              <p className="mt-3 text-[11px] text-muted-foreground">This lookup was recorded in the sensitive-access log.</p>
            </div>
          ) : <p className="mt-4 text-xs text-muted-foreground">Search for a name, or click a dot on the plan. Every lookup is logged.</p>}
          <div className="mt-5"><div className="mb-2 text-xs font-semibold text-muted-foreground uppercase">In restricted zones now</div><div className="max-h-56 space-y-1 overflow-y-auto scrollbar-thin">{restricted.filter((p) => p.personId).slice(0, 20).map((p) => { const z = zoneById.get(p.zoneId); return <button key={p.id} onClick={() => locate(p.personId!)} className="flex w-full items-center gap-2 rounded-lg p-1.5 text-left text-xs hover:bg-muted"><Avatar name={employees.find((e) => e.id === p.personId)?.name ?? '?'} size={20} /><span className="flex-1 truncate">{employees.find((e) => e.id === p.personId)?.name}</span><span className="truncate text-muted-foreground">{z?.name} · {z ? floorLabel(z.floor) : ''}</span></button> })}</div></div>
        </Glass>

        <Glass className="p-4">
          <CardTitle icon={Layers} action={
            <div className="flex flex-wrap items-center gap-3 text-xs">
              {(['doors', 'cameras', 'accuracy'] as const).map((k) => <label key={k} className="flex items-center gap-1.5 capitalize"><Switch checked={layers[k]} onCheckedChange={(v) => setLayers((l) => ({ ...l, [k]: v }))} />{k}</label>)}
              {sel && <label className="flex items-center gap-1.5"><Switch checked={follow} onCheckedChange={setFollow} />Follow</label>}
            </div>
          }>{f.plan?.label ?? 'Floor plan'}</CardTitle>
          <div className="flex gap-3">
            <FloorPicker building={shown.building} floor={shown.floor} counts={counts} alerts={alerts} onChange={(building, floor) => { setFollow(false); setFloorSel({ building, floor }) }} className="w-[92px] shrink-0" />
            <div className="min-w-0 flex-1">
              {f.plan ? (
                <PlanCanvas
                  ref={canvas}
                  plan={f.plan}
                  zones={f.zones}
                  doors={f.doors}
                  cameras={f.cameras}
                  presence={f.presence}
                  style={{ height: 'min(68vh, 640px)' }}
                  highlightPersonId={sel}
                  highlightLabel={selE && selZ?.classification !== 'private' ? selE.name : undefined}
                  selectedZoneId={selZ?.id}
                  layers={{ cameras: layers.cameras, doors: layers.doors, accuracy: layers.accuracy }}
                  onPersonClick={(p) => p.personId && locate(p.personId)}
                  onCameraClick={(c) => router.push(`/cameras/${c.id}`)}
                  onZoneClick={(z) => router.push(`/zones/${z.id}`)}
                />
              ) : (
                <div className="grid h-[420px] place-items-center rounded-xl border border-dashed text-sm text-muted-foreground">{index.length ? 'No plan for this floor yet' : 'No floor plans yet'} — <Link href="/settings/floor-plans" className="text-primary hover:underline">add one in Settings</Link></div>
              )}
              <Legend extra={<><span className="mx-1 h-3 w-px bg-border" /><span className="flex items-center gap-1"><i className="size-2 rounded-[2px] border-2 border-ok" />door</span><span className="flex items-center gap-1"><i className="size-2 rounded-full bg-info" />camera</span></>} />
            </div>
          </div>
        </Glass>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Glass className="p-4">
          <CardTitle icon={Users}>Occupancy by department</CardTitle>
          <div className="h-52"><ResponsiveContainer width="100%" height="100%"><BarChart data={byDept} layout="vertical" margin={{ left: 0, right: 10 }}><XAxis type="number" hide /><YAxis dataKey="name" type="category" width={40} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} /><Tooltip contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 12, fontSize: 12 }} /><Bar dataKey="count" fill="var(--chart-1)" radius={[0, 6, 6, 0]} /></BarChart></ResponsiveContainer></div>
        </Glass>
        <Glass className="p-4">
          <CardTitle>Rooms & private areas</CardTitle>
          <div className="grid gap-1.5 sm:grid-cols-2">{rooms.map((z) => { const n = presence.filter((p) => p.zoneId === z.id).length; return <button key={z.id} onClick={() => { setFollow(false); setFloorSel({ building: z.building, floor: z.floor }) }} className="flex items-center justify-between rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted"><span><span className="block">{z.name}</span><span className="text-[11px] text-muted-foreground">{z.building} · {floorLabel(z.floor)}</span></span>{z.classification === 'private' ? <Pill tone="violet">{n} · count only</Pill> : <Pill tone={n ? 'warn' : 'ok'}>{n ? `In use · ${n}` : 'Free'}</Pill>}</button> })}</div>
        </Glass>
      </div>
    </div>
  )
}
