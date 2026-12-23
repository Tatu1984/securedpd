'use client'

import * as React from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Camera, ImagePlus, Loader2, PlayCircle, ScanSearch, Users, X, ExternalLink, BadgeCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useDB } from '@/securedpd/data/store'
import { ModuleNav, PageHeader, PersonCell, Pill, StatusBadge } from '@/securedpd/ui/kit'
import { cn } from '@/lib/utils'

// Phase 2 in POC image mode: an operator uploads a snapshot from a CCTV camera (in production, frames sampled
// from the live stream). People, faces and image health are read by the vision service; SecuredPD then runs
// sightings, tailgating, people count and camera health, exactly as for live video.

interface Scenario { id: string; camera: string; title: string; credentials: number | null; image: string; expect: string; health: string; people: number }
interface Box { x: number; y: number; w: number; h: number }
interface Result {
  people: { box: Box; score: number }[]
  faces: { box: Box; quality: number; liveness: number; personId: string | null; confidence: number; identifiable: boolean }[]
  health: { status: string; reason: string | null; brightness: number; sharpness: number }
  credentials: number | null
  result: { health: string; people: number; sightings: { personId: string | null; result: string }[]; incidents: string[]; tailgating: boolean }
}

const sampleUrl = (f: string) => `/api/v1/camera-snapshot/samples/${encodeURIComponent(f)}`

async function toJpeg(blob: Blob, max = 1600): Promise<string> {
  const bmp = await createImageBitmap(blob)
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.9)
}

export default function SnapshotsPage() {
  const sp = useSearchParams()
  const cameras = useDB((d) => d.cameras.filter((c) => !c.deletedAt && c.kind !== 'anpr'))
  const zones = useDB((d) => d.zones)
  const aps = useDB((d) => d.accessPoints)
  const employees = useDB((d) => d.employees)
  const incidents = useDB((d) => d.incidents)
  const [cameraId, setCameraId] = React.useState(sp.get('camera') ?? 'cam-04')
  const cam = cameras.find((c) => c.id === cameraId)
  const zone = zones.find((z) => z.id === cam?.zoneId)
  const ap = aps.find((a) => a.id === cam?.accessPointId)
  const tailgatingDoor = !!(zone?.tailgatingDetection && ap)
  const [image, setImage] = React.useState<{ data: string; name: string } | null>(null)
  const [credentials, setCredentials] = React.useState<string>('')
  const [busy, setBusy] = React.useState(false)
  const [res, setRes] = React.useState<Result | null>(null)
  const [expect, setExpect] = React.useState<string | null>(null)
  const [scenarios, setScenarios] = React.useState<Scenario[]>([])
  const [dims, setDims] = React.useState<{ w: number; h: number } | null>(null)
  const input = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => { fetch('/api/v1/camera-snapshot/samples').then((r) => (r.ok ? r.json() : { scenarios: [] })).then((d) => setScenarios(d.scenarios)).catch(() => {}) }, [])

  const load = async (blob: Blob, name: string) => {
    try { setImage({ data: await toJpeg(blob), name }); setRes(null); setExpect(null) } catch { toast.error('That file is not an image we can read') }
  }
  const runScenario = async (s: Scenario) => {
    const r = await fetch(sampleUrl(s.image))
    if (!r.ok) return toast.error('Demo snapshot not found')
    setCameraId(s.camera)
    setCredentials(s.credentials === null ? '' : String(s.credentials))
    await load(await r.blob(), s.title)
    setExpect(s.expect)
  }
  const analyse = async () => {
    if (!image) return
    setBusy(true)
    try {
      const r = await fetch('/api/v1/camera-snapshot/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cameraId, image: image.data, credentials: tailgatingDoor && credentials !== '' ? Number(credentials) : null }) })
      const body = await r.json()
      if (!r.ok) throw new Error(body.error ?? 'Analysis failed')
      setRes(body)
    } catch (e) {
      toast.error('Snapshot analysis failed', { description: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }
  const nameOf = (id: string | null) => (id ? employees.find((e) => e.id === id)?.name ?? 'Employee' : 'Unknown')

  return (
    <div>
      <PageHeader
        title="Camera snapshots"
        description="Proof of concept: upload a snapshot from a camera. SecuredPD counts people, identifies faces (Live Location), raises incidents for unknown or unauthorised people in restricted zones and for tailgating, and checks whether the view is covered, dark or blurred — the same analytics live video will run."
        actions={
          <Select value={cameraId} onValueChange={(v) => { setCameraId(v); setRes(null) }}>
            <SelectTrigger className="w-72"><SelectValue placeholder="Camera" /></SelectTrigger>
            <SelectContent>{cameras.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
          </Select>
        }
      >
        <ModuleNav base="/cameras" />
      </PageHeader>

      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <div className="overflow-hidden rounded-2xl border bg-card">
          <div className="flex items-center justify-between border-b px-4 py-2.5">
            <div className="flex items-center gap-2 text-sm font-semibold"><Camera className="size-4" />{cam?.name ?? 'Camera'}{cam && <StatusBadge status={cam.status} />}</div>
            <Pill tone="info">POC · uploaded snapshot</Pill>
          </div>
          <div className="relative aspect-video bg-gradient-to-br from-slate-900 to-slate-800"
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) load(f, f.name) }}>
            {image ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={image.data} alt="Camera snapshot" className="h-full w-full object-contain" onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
                {dims && res && (
                  <svg viewBox={`0 0 ${dims.w} ${dims.h}`} preserveAspectRatio="xMidYMid meet" className="pointer-events-none absolute inset-0 h-full w-full">
                    {res.people.map((p, i) => <rect key={`p${i}`} x={p.box.x} y={p.box.y} width={p.box.w} height={p.box.h} fill="none" stroke="#60a5fa" strokeWidth={Math.max(2, dims.w / 400)} strokeDasharray="8 5" rx={4} />)}
                    {res.faces.map((f, i) => {
                      const color = !f.identifiable ? '#94a3b8' : f.personId ? '#4ade80' : '#f87171'
                      return <g key={`f${i}`}><rect x={f.box.x} y={f.box.y} width={f.box.w} height={f.box.h} fill="none" stroke={color} strokeWidth={Math.max(2, dims.w / 350)} rx={4} />
                        <text x={f.box.x} y={Math.max(dims.h * 0.04, f.box.y - 6)} fill={color} fontSize={Math.max(12, dims.w / 55)} fontWeight={700} stroke="#000" strokeWidth={Math.max(1, dims.w / 1000)} paintOrder="stroke">{!f.identifiable ? 'Too small / unclear' : f.personId ? `${nameOf(f.personId)} ${Math.round(f.confidence * 100)}%` : 'Unknown'}</text></g>
                    })}
                  </svg>
                )}
                <div className="absolute bottom-2 left-2 flex items-center gap-1.5 rounded-md bg-black/60 px-2 py-1 text-[11px] text-white"><span className="size-1.5 rounded-full bg-red-500" />{image.name}</div>
                <Button size="icon" variant="outline" className="absolute right-2 bottom-2 size-8 border-white/30 bg-black/60 text-white hover:bg-black/80 hover:text-white" aria-label="Remove snapshot" onClick={() => { setImage(null); setRes(null) }}><X className="size-4" /></Button>
              </>
            ) : (
              <div className="absolute inset-0 grid place-items-center text-slate-300">
                <div className="text-center">
                  <Camera className="mx-auto size-9 opacity-70" />
                  <div className="mt-2 text-sm">No snapshot yet</div>
                  <Button size="sm" className="mt-3" onClick={() => input.current?.click()}><ImagePlus className="size-4" />Upload camera snapshot</Button>
                  <div className="mt-2 text-[11px] text-slate-400">or drop an image here, or pick a demo scenario below</div>
                </div>
              </div>
            )}
            <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) load(f, f.name) }} />
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t p-3">
            <Button onClick={analyse} disabled={!image || busy}>{busy ? <Loader2 className="size-4 animate-spin" /> : <ScanSearch className="size-4" />}Analyse snapshot</Button>
            {tailgatingDoor && (
              <label className="flex items-center gap-2 text-sm"><BadgeCheck className="size-4 text-muted-foreground" />Credentials presented at {ap!.name.split(' · ').pop()}
                <Input type="number" min={0} max={50} value={credentials} onChange={(e) => setCredentials(e.target.value)} placeholder="auto" className="h-8 w-20" />
              </label>
            )}
            <span className="text-xs text-muted-foreground">{tailgatingDoor ? 'Leave blank to use the badges accepted at this door in the last 2 minutes.' : zone ? `${zone.name} · ${zone.classification.replace('_', ' ')}` : ''}</span>
          </div>
        </div>

        <ResultPanel res={res} expect={expect} incidents={incidents} />
      </div>

      {scenarios.length > 0 && (
        <div className="mt-6 rounded-2xl border bg-card p-4">
          <div className="mb-1 flex items-center gap-2 font-semibold"><PlayCircle className="size-4" />Demo scenarios</div>
          <p className="mb-3 text-xs text-muted-foreground">Rendered corridor views with people from the demo dataset (enrolled employees’ held-out photos and strangers). Each one picks its camera and loads the snapshot; then press Analyse snapshot.</p>
          <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {scenarios.map((s) => (
              <button key={s.id} onClick={() => runScenario(s)} className="flex items-center gap-3 rounded-xl border p-2 text-left text-sm hover:bg-muted/60">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={sampleUrl(s.image)} alt="" className="h-12 w-20 shrink-0 rounded-md object-cover" />
                <span className="min-w-0 flex-1"><span className="block font-medium">{s.title}</span><span className="block text-xs text-muted-foreground">{s.expect}</span></span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function ResultPanel({ res, expect, incidents }: { res: Result | null; expect: string | null; incidents: { id: string; number: number; title: string; status: string }[] }) {
  if (!res) return (
    <div className="grid place-items-center rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
      <div><ScanSearch className="mx-auto mb-2 size-8 opacity-60" />Upload or pick a snapshot, then analyse it.<div className="mt-2 text-xs">Boxes: <span className="text-sky-500">people</span> · <span className="text-emerald-500">recognised</span> · <span className="text-red-500">unknown</span> · <span className="text-slate-400">too small to identify</span></div></div>
    </div>
  )
  const r = res.result
  const located = r.sightings.filter((s) => s.result === 'located')
  return (
    <div className="space-y-3 rounded-2xl border bg-card p-4">
      {expect && <div className="rounded-lg bg-muted/60 px-3 py-2 text-xs"><b>Expected:</b> {expect}</div>}
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border p-3"><div className="text-xs text-muted-foreground">Camera view</div><div className="mt-1"><StatusBadge status={r.health} /></div>{res.health.reason && <div className="mt-1 text-xs">{res.health.reason}</div>}</div>
        <div className="rounded-xl border p-3"><div className="text-xs text-muted-foreground">People in view</div><div className="mt-1 flex items-center gap-2 text-2xl font-semibold"><Users className="size-5 text-muted-foreground" />{r.health === 'obstructed' ? '—' : r.people}</div>{res.credentials !== null && <div className="text-xs text-muted-foreground">{res.credentials} credential{res.credentials === 1 ? '' : 's'} presented</div>}</div>
      </div>
      {r.tailgating && <div className="rounded-lg border border-danger/40 bg-danger-bg/50 px-3 py-2 text-sm font-medium text-danger">Tailgating: {r.people} people on {res.credentials} credential{res.credentials === 1 ? '' : 's'}</div>}
      <div>
        <div className="mb-1.5 text-xs text-muted-foreground">Faces ({res.faces.length})</div>
        {res.faces.length === 0 ? <div className="text-sm text-muted-foreground">No faces found.</div> : (
          <div className="space-y-1.5">{res.faces.map((f, i) => (
            <div key={i} className="flex items-center justify-between gap-2 text-sm">
              {f.personId && f.identifiable ? <PersonCell id={f.personId} sub={`Match ${Math.round(f.confidence * 100)}%`} /> : <span className={cn(!f.identifiable && 'text-muted-foreground')}>{f.identifiable ? 'Unknown person' : 'Too small or unclear to identify'}</span>}
              <span className="text-xs text-muted-foreground">quality {Math.round(f.quality * 100)}%</span>
            </div>
          ))}</div>
        )}
        {located.length > 0 && <div className="mt-2 text-xs text-muted-foreground">{located.length} located near this camera — see <Link href="/location" className="text-primary hover:underline">Live Location</Link>.</div>}
      </div>
      <div>
        <div className="mb-1.5 text-xs text-muted-foreground">Incidents raised ({r.incidents.length})</div>
        {r.incidents.length === 0 ? <div className="text-sm text-muted-foreground">None.</div> : r.incidents.map((id) => {
          const inc = incidents.find((x) => x.id === id)
          return <Link key={id} href={`/incidents/${id}`} className="mb-1.5 flex items-center justify-between gap-2 rounded-lg border p-2 text-sm hover:bg-muted">{inc ? `#${inc.number} ${inc.title}` : id}<span className="flex items-center gap-1">{inc && <StatusBadge status={inc.status} />}<ExternalLink className="size-3" /></span></Link>
        })}
        {r.incidents.length > 0 && <div className="text-xs text-muted-foreground">The snapshot is attached to each incident as evidence (encrypted; every view is logged).</div>}
      </div>
    </div>
  )
}
