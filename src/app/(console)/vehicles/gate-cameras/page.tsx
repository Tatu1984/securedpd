'use client'

import * as React from 'react'
import { Webcam } from '@/securedpd/ui/webcam'
import { dts } from '@/securedpd/lib/format'
import Link from 'next/link'
import { Camera, CarFront, ImagePlus, Images, Loader2, ScanFace, Send, X, ExternalLink, PlayCircle, MonitorSmartphone, Video } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useDB } from '@/securedpd/data/store'
import { Meter, ModuleNav, PageHeader, PersonCell, Pill, StatusBadge } from '@/securedpd/ui/kit'
import { cn } from '@/lib/utils'
import { openGateStation } from '@/securedpd/ui/gate-station'

// POC gate cameras: in production the gate camera (plate) and the driver camera (face) stream video to the gate
// agent. For the POC the officer uploads one captured image from each, here, where the camera views would be.
// The images go through the real plate reader, face service, matching and gate decision.

type Slot = { url: string; data: string; name: string } | null
interface Sample { file: string; label: string }
interface Scenario { id: string; title: string; car: string; driver: string | null; expect: string }
interface Samples { scenarios: Scenario[]; cars: Sample[]; drivers: Sample[]; source?: { faces: string; plates: string } }
interface Result {
  sent: boolean
  reason?: string
  plates: { text: string; confidence: number; box: { x1: number; y1: number; x2: number; y2: number } | null }[]
  face: { quality: number; liveness: number; box: { x: number; y: number; w: number; h: number } } | null
  direction?: 'in' | 'out'
  session?: { id: string; plate: string; status: string; reasons: string[]; bay: string | null; driver: { personId: string | null; status: string; confidence: number } | null; enteredAt?: string | null; exitAt?: string; matched?: boolean }
}

const sampleUrl = (f: string) => `/api/v1/gate-camera/samples/${f.split('/').map(encodeURIComponent).join('/')}`

/** A JPEG data URL no larger than `max` px on the long side (the original is never sent as-is). */
async function toJpeg(blob: Blob, max: number): Promise<string> {
  const bmp = await createImageBitmap(blob)
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.9)
}

export default function GateCamerasPage() {
  const aps = useDB((d) => d.accessPoints)
  const gates = React.useMemo(() => aps.filter((a) => !a.deletedAt && (a.kind === 'barrier' || a.kind === 'gate')), [aps])
  const [chosenGate, setGateId] = React.useState('ap-g-2-1')
  const gateId = gates.some((g) => g.id === chosenGate) ? chosenGate : gates[0]?.id ?? chosenGate
  const [plate, setPlate] = React.useState<Slot>(null)
  const [driver, setDriver] = React.useState<Slot>(null)
  const [busy, setBusy] = React.useState(false)
  const [dir, setDir] = React.useState<'in' | 'out'>('in')
  const [result, setResult] = React.useState<Result | null>(null)
  const [expect, setExpect] = React.useState<string | null>(null)
  const [samples, setSamples] = React.useState<Samples | null>(null)
  const [picker, setPicker] = React.useState<'plate' | 'driver' | null>(null)

  React.useEffect(() => {
    fetch('/api/v1/gate-camera/samples').then((r) => (r.ok ? r.json() : null)).then(setSamples).catch(() => setSamples(null))
  }, [])

  const load = async (which: 'plate' | 'driver', blob: Blob, name: string) => {
    try {
      const data = await toJpeg(blob, which === 'plate' ? 1600 : 800)
      ;(which === 'plate' ? setPlate : setDriver)({ url: data, data, name })
      setResult(null); setExpect(null)
    } catch {
      toast.error('That file is not an image we can read')
    }
  }
  const loadSample = async (which: 'plate' | 'driver', s: Sample) => {
    const r = await fetch(sampleUrl(s.file))
    if (!r.ok) return toast.error('Demo capture not found')
    await load(which, await r.blob(), s.label)
  }
  const runScenario = async (sc: Scenario) => {
    await loadSample('plate', { file: sc.car, label: sc.title })
    if (sc.driver) await loadSample('driver', { file: sc.driver, label: sc.title })
    else setDriver(null)
    setExpect(sc.expect)
  }

  const send = async () => {
    if (!plate) return
    setBusy(true)
    try {
      const r = await fetch('/api/v1/gate-camera/capture', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gateId, direction: dir, plateImage: plate.data, driverImage: dir === 'in' ? driver?.data ?? null : null }) })
      const body = await r.json()
      if (!r.ok) throw new Error(body.error ?? 'The gate could not read the images')
      setResult(body)
    } catch (e) {
      toast.error('Gate capture failed', { description: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="Gate cameras"
        description="Proof of concept: upload what the gate camera (number plate) and the driver camera (face) captured. SecuredPD reads the plate, matches the face against enrolled people and makes the gate decision, exactly as with live cameras."
        actions={
          <div className="flex gap-2">
            <Select value={gateId} onValueChange={setGateId}>
              <SelectTrigger className="w-64"><SelectValue placeholder="Gate" /></SelectTrigger>
              <SelectContent>{gates.map((g) => <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>)}</SelectContent>
            </Select>
            <div className="flex rounded-lg border p-0.5" role="group" aria-label="Lane">
              {(['in', 'out'] as const).map((k) => <button key={k} onClick={() => { setDir(k); setResult(null); setExpect(null) }} className={cn('rounded-md px-3 text-sm', dir === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}>{k === 'in' ? 'Entry' : 'Exit'}</button>)}
            </div>
            <Button onClick={() => openGateStation(gateId)}><MonitorSmartphone className="size-4" />Open gate station</Button>
          </div>
        }
      >
        <ModuleNav base="/vehicles" />
      </PageHeader>

      <div className="grid gap-4 lg:grid-cols-2">
        <CameraView title="Gate camera · number plate" icon={CarFront} slot={plate} onClear={() => { setPlate(null); setResult(null) }} onFile={(f) => load('plate', f, f.name)} onDemo={samples?.cars.length ? () => setPicker('plate') : undefined}
          boxes={result?.plates.filter((p) => p.box).map((p) => ({ x: p.box!.x1, y: p.box!.y1, w: p.box!.x2 - p.box!.x1, h: p.box!.y2 - p.box!.y1, label: `${p.text} · ${Math.round(p.confidence * 100)}%` })) ?? []} />
        <CameraView title="Driver camera · face" icon={ScanFace} slot={driver} optional webcam onClear={() => { setDriver(null); setResult(null) }} onFile={(f) => load('driver', f, f.name)} onDemo={samples?.drivers.length ? () => setPicker('driver') : undefined}
          boxes={result?.face ? [{ ...result.face.box, label: `Quality ${Math.round(result.face.quality * 100)}% · liveness ${Math.round(result.face.liveness * 100)}%` }] : []} />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button size="lg" onClick={send} disabled={!plate || busy}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}Send to gate</Button>
        <span className="text-xs text-muted-foreground">{!plate ? 'Add the gate camera image first. The driver image is optional (without it the car is held for review).' : busy ? 'Reading plate and face… the first read after start-up takes a few seconds longer.' : 'Images are read and then discarded. Only an unverified face is kept, for the officer’s review.'}</span>
      </div>

      {result && (result.direction === 'out' ? <ExitCard result={result} /> : <ResultCard result={result} expect={expect} />)}

      {samples && samples.scenarios.length > 0 && (
        <div className="mt-6 rounded-2xl border bg-card p-4">
          <div className="mb-1 flex items-center gap-2 font-semibold"><PlayCircle className="size-4" />Demo scenarios</div>
          <p className="mb-3 text-xs text-muted-foreground">Each one fills both camera views with demo captures. Then press Send to gate. Faces: {samples.source?.faces}.</p>
          <div className="grid gap-2 md:grid-cols-2">
            {samples.scenarios.map((sc) => (
              <button key={sc.id} onClick={() => runScenario(sc)} className="flex items-center gap-3 rounded-xl border p-2 text-left text-sm hover:bg-muted/60">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={sampleUrl(sc.car)} alt="" className="h-10 w-14 shrink-0 rounded-md object-cover" />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {sc.driver ? <img src={sampleUrl(sc.driver)} alt="" className="size-10 shrink-0 rounded-md object-cover" /> : <span className="grid size-10 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"><X className="size-4" /></span>}
                <span className="min-w-0 flex-1">{sc.title}</span>
                <StatusBadge status={sc.expect} label={`expect ${sc.expect.replace('_', ' ')}`} />
              </button>
            ))}
          </div>
        </div>
      )}

      <Dialog open={!!picker} onOpenChange={(o) => !o && setPicker(null)}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{picker === 'plate' ? 'Demo gate camera captures' : 'Demo driver camera captures'}</DialogTitle>
            <DialogDescription>{picker === 'plate' ? samples?.source?.plates : `${samples?.source?.faces}. These are photos that were not used for enrolment.`}</DialogDescription>
          </DialogHeader>
          <div className="grid max-h-[60vh] grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
            {(picker === 'plate' ? samples?.cars : samples?.drivers)?.map((s) => (
              <button key={s.file} className="overflow-hidden rounded-lg border text-left hover:ring-2 hover:ring-primary" onClick={() => { loadSample(picker!, s); setPicker(null) }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={sampleUrl(s.file)} alt={s.label} loading="lazy" className={cn('w-full object-cover', picker === 'plate' ? 'aspect-video' : 'aspect-square')} />
                <span className="block truncate px-2 py-1 text-[11px]">{s.label}</span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function CameraView({ title, icon: Icon, slot, optional, onFile, onDemo, onClear, boxes, webcam }: {
  title: string; icon: typeof Camera; slot: Slot; optional?: boolean; onFile: (f: File) => void; onDemo?: () => void; onClear: () => void
  /** Offer this computer's webcam as the live camera (the driver camera). */
  webcam?: boolean
  boxes: { x: number; y: number; w: number; h: number; label: string }[]
}) {
  const input = React.useRef<HTMLInputElement>(null)
  const img = React.useRef<HTMLImageElement>(null)
  const [dims, setDims] = React.useState<{ w: number; h: number } | null>(null)
  const [drag, setDrag] = React.useState(false)
  const [cam, setCam] = React.useState(false)
  return (
    <div className="overflow-hidden rounded-2xl border bg-card">
      <div className="flex items-center justify-between border-b px-4 py-2.5">
        <div className="flex items-center gap-2 text-sm font-semibold"><Icon className="size-4" />{title}{optional && <span className="text-xs font-normal text-muted-foreground">(optional)</span>}</div>
        <Pill tone="info">POC · uploaded capture</Pill>
      </div>
      <div
        className={cn('relative aspect-video bg-gradient-to-br from-slate-900 to-slate-800', drag && 'ring-2 ring-primary ring-inset')}
        onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) onFile(f) }}
      >
        {cam ? (
          <Webcam className="absolute inset-0" captureLabel="Capture driver" onClose={() => setCam(false)} onCapture={(_u, blob) => { setCam(false); onFile(new File([blob], 'Webcam capture.jpg', { type: 'image/jpeg' })) }} />
        ) : slot ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img ref={img} src={slot.url} alt={title} className="h-full w-full object-contain" onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
            {dims && <BoxLayer dims={dims} boxes={boxes} />}
            <div className="absolute top-2 left-2 flex items-center gap-1.5 rounded-md bg-black/60 px-2 py-1 text-[11px] text-white"><span className="size-1.5 rounded-full bg-red-500" />{slot.name}</div>
            <Button size="icon" variant="outline" className="absolute top-2 right-2 size-8 border-white/30 bg-black/60 text-white hover:bg-black/80 hover:text-white" aria-label="Remove image" onClick={onClear}><X className="size-4" /></Button>
          </>
        ) : (
          <div className="absolute inset-0 grid place-items-center text-slate-300">
            <div className="text-center">
              <Camera className="mx-auto size-9 opacity-70" />
              <div className="mt-2 text-sm">No capture yet</div>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <Button size="sm" onClick={() => input.current?.click()}><ImagePlus className="size-4" />Upload captured image</Button>
                {webcam && <Button size="sm" variant="outline" className="border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white" onClick={() => setCam(true)}><Video className="size-4" />Use webcam</Button>}
                {onDemo && <Button size="sm" variant="outline" className="border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white" onClick={onDemo}><Images className="size-4" />Use a demo capture</Button>}
              </div>
              <div className="mt-2 text-[11px] text-slate-400">or drop an image here</div>
            </div>
          </div>
        )}
        <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f) }} />
      </div>
    </div>
  )
}

/** Boxes in image pixels, drawn over an object-contain image. */
function BoxLayer({ dims, boxes }: { dims: { w: number; h: number }; boxes: { x: number; y: number; w: number; h: number; label: string }[] }) {
  if (!boxes.length) return null
  return (
    <svg viewBox={`0 0 ${dims.w} ${dims.h}`} preserveAspectRatio="xMidYMid meet" className="pointer-events-none absolute inset-0 h-full w-full">
      {boxes.map((b, i) => (
        <g key={i}>
          <rect x={Math.max(0, b.x)} y={Math.max(0, b.y)} width={b.w} height={b.h} fill="none" stroke="#4ade80" strokeWidth={Math.max(2, dims.w / 300)} rx={4} />
          <text x={Math.max(4, b.x)} y={Math.max(dims.h * 0.05, b.y - dims.h * 0.015)} fill="#4ade80" fontSize={Math.max(12, dims.w / 40)} fontWeight={700} stroke="#000" strokeWidth={Math.max(1, dims.w / 900)} paintOrder="stroke">{b.label}</text>
        </g>
      ))}
    </svg>
  )
}

function ResultCard({ result, expect }: { result: Result; expect: string | null }) {
  const s = result.session
  return (
    <div className={cn('mt-4 rounded-2xl border p-4', s?.status === 'allowed' ? 'border-ok/40 bg-ok-bg/40' : s?.status === 'denied' ? 'border-danger/40 bg-danger-bg/40' : 'border-warn/40 bg-warn-bg/40')}>
      {!result.sent || !s ? (
        <div className="text-sm"><Pill tone="warn">Not sent</Pill> <span className="ml-2">{result.reason}</span></div>
      ) : (
        <div className="grid gap-4 md:grid-cols-[1.2fr_1fr_1fr]">
          <div>
            <div className="text-xs text-muted-foreground">Gate decision</div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <StatusBadge status={s.status} label={s.status === 'manual_review' ? 'Held for review' : undefined} />
              {s.bay && <Pill tone="ok">Bay {s.bay}</Pill>}
              {expect && <span className="text-xs text-muted-foreground">expected {expect.replace('_', ' ')} {expect === s.status ? '✓' : '✗'}</span>}
            </div>
            {s.reasons.length > 0 ? <ul className="mt-2 list-disc pl-5 text-sm">{s.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : <div className="mt-2 text-sm">Plate registered, driver verified and mapped to the vehicle.</div>}
            <Link href={`/vehicles/sessions/${s.id}`} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Open gate session<ExternalLink className="size-3" /></Link>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Number plate</div>
            <div className="mt-1"><span className="mono rounded-md border bg-white px-2 py-1 text-sm font-bold text-black">{s.plate}</span></div>
            <div className="mt-2 text-xs text-muted-foreground">Read confidence {Math.round((result.plates[0]?.confidence ?? 0) * 100)}%</div>
            <Meter value={result.plates[0]?.confidence ?? 0} tone={(result.plates[0]?.confidence ?? 0) >= 0.85 ? 'ok' : 'warn'} />
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Driver</div>
            <div className="mt-1">{s.driver?.personId ? <PersonCell id={s.driver.personId} sub={`Match ${Math.round(s.driver.confidence * 100)}%`} /> : <span className="text-sm">{result.face ? 'Not recognised' : 'No face captured'}</span>}</div>
            {result.face && (
              <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
                <div>Quality {Math.round(result.face.quality * 100)}%<Meter value={result.face.quality} tone={result.face.quality >= 0.6 ? 'ok' : 'danger'} /></div>
                <div>Liveness {Math.round(result.face.liveness * 100)}%<Meter value={result.face.liveness} tone={result.face.liveness >= 0.7 ? 'ok' : 'danger'} /></div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function ExitCard({ result }: { result: Result }) {
  const s = result.session
  if (!result.sent || !s) return <div className="mt-4 rounded-2xl border border-warn/40 bg-warn-bg/40 p-4 text-sm"><Pill tone="warn">Not sent</Pill> <span className="ml-2">{result.reason}</span></div>
  const mins = s.enteredAt && s.exitAt ? Math.max(0, Math.round((new Date(s.exitAt).getTime() - new Date(s.enteredAt).getTime()) / 60000)) : null
  return (
    <div className={cn('mt-4 grid gap-4 rounded-2xl border p-4 md:grid-cols-[1.2fr_1fr_1fr]', s.matched ? 'border-ok/40 bg-ok-bg/40' : 'border-warn/40 bg-warn-bg/40')}>
      <div>
        <div className="text-xs text-muted-foreground">Exit</div>
        <div className="mt-1 flex flex-wrap items-center gap-2"><StatusBadge status="exited" label="Exit recorded" />{s.bay && <Pill tone="ok">Bay {s.bay} freed</Pill>}</div>
        <div className="mt-2 text-sm">{s.matched ? 'The vehicle’s entry is closed.' : 'No entry on record for this plate: the exit is recorded and flagged.'}</div>
        <Link href={`/vehicles/sessions/${s.id}`} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Open gate session<ExternalLink className="size-3" /></Link>
      </div>
      <div>
        <div className="text-xs text-muted-foreground">Number plate</div>
        <div className="mt-1"><span className="mono rounded-md border bg-white px-2 py-1 text-sm font-bold text-black">{s.plate}</span></div>
        <div className="mt-2 text-xs text-muted-foreground">Read confidence {Math.round((result.plates[0]?.confidence ?? 0) * 100)}%</div>
      </div>
      <div className="text-sm">
        <div className="text-xs text-muted-foreground">Entered · left</div>
        <div className="mt-1">{s.enteredAt ? dts(s.enteredAt) : '—'}</div>
        <div>{s.exitAt ? dts(s.exitAt) : '—'}</div>
        {mins !== null && <div className="mt-1 text-xs text-muted-foreground">Stayed {mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`}</div>}
      </div>
    </div>
  )
}
