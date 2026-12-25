'use client'

import * as React from 'react'
import { timeS } from '@/securedpd/lib/format'
import { Webcam } from '@/securedpd/ui/webcam'
import { Camera, CarFront, ImagePlus, Loader2, ScanFace, X, ShieldCheck, ShieldAlert, ShieldX, Wifi, WifiOff, Send, RotateCcw, Video } from 'lucide-react'
import { cn } from '@/lib/utils'

// The gate station: the screen at the vehicle gate (POC). It stands in for the gate's ANPR camera and driver
// camera: one image from each is uploaded here, read by SecuredPD, and the barrier display shows the decision.
// Officers see every capture live in the console (Vehicles → Gate sessions). Like a real gate device it
// authenticates with its own device key (gates:write) and never learns who was recognised.

const STORE = 'spd-gate-station'
type Pairing = { key: string; gateId: string }
type Slot = { data: string; name: string } | null
type Box = { x: number; y: number; w: number; h: number }
interface Scenario { id: string; title: string; car: string; driver: string | null; expect: string }
interface Result {
  sent: boolean
  reason?: string
  plates: { text: string; confidence: number; box: { x1: number; y1: number; x2: number; y2: number } | null }[]
  face: { quality: number; liveness: number; box: Box } | null
  direction?: 'in' | 'out'
  session?: { id: string; plate: string; status: string; reasons: string[]; bay: string | null; driver: { status: string } | null; matched?: boolean }
}

async function toJpeg(blob: Blob, max: number): Promise<string> {
  const bmp = await createImageBitmap(blob)
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.9)
}

function readPairing(): Pairing | null {
  if (typeof window === 'undefined') return null
  const h = new URLSearchParams(window.location.hash.slice(1))
  if (h.get('k') && h.get('gate')) {
    const p = { key: h.get('k')!, gateId: h.get('gate')! }
    localStorage.setItem(STORE, JSON.stringify(p))
    return p
  }
  try { return JSON.parse(localStorage.getItem(STORE) ?? 'null') } catch { return null }
}

export default function GateStation() {
  const [pairing, setPairing] = React.useState<Pairing | null>(readPairing)
  // The key never stays in the address bar (or the history).
  React.useEffect(() => { if (window.location.hash.includes('k=')) history.replaceState(null, '', window.location.pathname) }, [])
  if (!pairing) return <NotPaired />
  return <Station pairing={pairing} onUnpair={() => { localStorage.removeItem(STORE); setPairing(null) }} />
}

function NotPaired() {
  return (
    <div className="grid min-h-screen place-items-center bg-[#05070b] p-8 text-slate-200">
      <div className="max-w-md text-center">
        <CarFront className="mx-auto size-12 text-slate-500" />
        <h1 className="mt-4 text-2xl font-semibold">Gate station not paired</h1>
        <p className="mt-2 text-sm text-slate-400">In the SecuredPD console, go to <b>Vehicles &amp; Parking → Gate cameras</b>, choose the gate and press <b>Open gate station</b>. This screen then becomes that gate.</p>
      </div>
    </div>
  )
}

function Station({ pairing, onUnpair }: { pairing: Pairing; onUnpair: () => void }) {
  const auth = React.useMemo(() => ({ Authorization: `Bearer ${pairing.key}` }), [pairing.key])
  const [gate, setGate] = React.useState<{ name: string } | null>(null)
  const [online, setOnline] = React.useState<boolean | null>(null)
  const [plate, setPlate] = React.useState<Slot>(null)
  const [driver, setDriver] = React.useState<Slot>(null)
  const [busy, setBusy] = React.useState(false)
  const [res, setRes] = React.useState<Result | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [scenarios, setScenarios] = React.useState<(Scenario & { carUrl: string; driverUrl: string | null; carBlob: Blob; driverBlob: Blob | null })[]>([])
  const [clock, setClock] = React.useState(() => new Date())
  React.useEffect(() => { const t = setInterval(() => setClock(new Date()), 1000); return () => clearInterval(t) }, [])

  React.useEffect(() => {
    let stop = false
    const ping = async () => {
      try {
        const r = await fetch(`/api/v1/gate-camera/station/${encodeURIComponent(pairing.gateId)}`, { headers: auth })
        if (r.status === 401) { if (!stop) { setOnline(false); setError('This station’s key was revoked. Pair it again from the console.') } return }
        const b = await r.json()
        if (!stop && r.ok) { setGate(b.gate); setOnline(true) }
      } catch { if (!stop) setOnline(false) }
    }
    ping()
    const t = setInterval(ping, 15_000)
    return () => { stop = true; clearInterval(t) }
  }, [pairing.gateId, auth])

  // Demo arrivals (the demo dataset), fetched with the station key.
  React.useEffect(() => {
    let urls: string[] = []
    ;(async () => {
      const r = await fetch('/api/v1/gate-camera/samples', { headers: auth }).catch(() => null)
      if (!r?.ok) return
      const { scenarios: list } = (await r.json()) as { scenarios: Scenario[] }
      const get = async (f: string) => { const x = await fetch(`/api/v1/gate-camera/samples/${f.split('/').map(encodeURIComponent).join('/')}`, { headers: auth }); const blob = await x.blob(); const url = URL.createObjectURL(blob); urls.push(url); return { blob, url } }
      const out = await Promise.all(list.map(async (s) => {
        const car = await get(s.car)
        const drv = s.driver ? await get(s.driver) : null
        return { ...s, carUrl: car.url, carBlob: car.blob, driverUrl: drv?.url ?? null, driverBlob: drv?.blob ?? null }
      }))
      setScenarios(out)
    })()
    return () => { urls.forEach((u) => URL.revokeObjectURL(u)); urls = [] }
  }, [auth])

  const [lane, setLane] = React.useState<'in' | 'out'>('in')
  const reset = () => { setPlate(null); setDriver(null); setRes(null); setError(null) }
  const load = async (which: 'plate' | 'driver', blob: Blob, name: string) => {
    try {
      const data = await toJpeg(blob, which === 'plate' ? 1600 : 800)
      ;(which === 'plate' ? setPlate : setDriver)({ data, name })
      setRes(null); setError(null)
    } catch { setError('That file is not an image') }
  }
  const arrive = async (s: { carBlob: Blob; driverBlob: Blob | null }) => {
    reset()
    await load('plate', s.carBlob, 'ANPR capture')
    if (s.driverBlob) await load('driver', s.driverBlob, 'Driver capture')
  }
  const send = async () => {
    if (!plate) return
    setBusy(true); setError(null)
    try {
      const r = await fetch('/api/v1/gate-camera/capture', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ gateId: pairing.gateId, direction: lane, plateImage: plate.data, driverImage: lane === 'in' ? driver?.data ?? null : null }) })
      const b = await r.json()
      if (!r.ok) throw new Error(b.error ?? 'The gate could not process the vehicle')
      setRes(b)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  const status = res?.session?.status
  return (
    <div className="flex min-h-screen flex-col bg-[#05070b] text-slate-100">
      <header className="flex items-center gap-4 border-b border-white/10 px-6 py-3">
        <div className="grid size-9 place-items-center rounded-lg bg-gradient-to-br from-orange-500 to-rose-600 font-bold">S</div>
        <div><div className="text-xs tracking-[0.2em] text-slate-400 uppercase">SecuredPD · Gate station</div><div className="text-lg font-semibold">{gate?.name ?? pairing.gateId}</div></div>
        <span className="ml-3 rounded-full border border-sky-400/30 bg-sky-400/10 px-2.5 py-0.5 text-[11px] font-medium text-sky-300">POC · cameras replaced by uploaded captures</span>
        <div className="ml-6 flex rounded-lg border border-white/15 p-0.5 text-sm" role="group" aria-label="Lane">
          {(['in', 'out'] as const).map((k) => <button key={k} onClick={() => { setLane(k); reset() }} className={cn('rounded-md px-3 py-1', lane === k ? 'bg-orange-600 text-white' : 'text-slate-400 hover:text-slate-200')}>{k === 'in' ? 'Entry lane' : 'Exit lane'}</button>)}
        </div>
        <div className="ml-auto flex items-center gap-4 text-sm">
          <span className={cn('flex items-center gap-1.5', online ? 'text-emerald-400' : online === false ? 'text-rose-400' : 'text-slate-400')}>{online === false ? <WifiOff className="size-4" /> : <Wifi className="size-4" />}{online ? 'Connected' : online === false ? 'Offline' : 'Connecting…'}</span>
          <span className="font-mono text-lg tabular-nums">{timeS(clock.toISOString())}</span>
          <button onClick={() => { if (confirm('Unpair this screen? It will need to be paired again from the console.')) onUnpair() }} className="text-xs text-slate-500 hover:text-slate-300">Unpair</button>
        </div>
      </header>

      <main className="grid flex-1 gap-5 p-5 xl:grid-cols-[1fr_420px]">
        <section className="flex flex-col gap-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Feed title="ANPR camera" icon={CarFront} slot={plate} onFile={(f) => load('plate', f, f.name)} onClear={() => { setPlate(null); setRes(null) }}
              boxes={res?.plates.filter((p) => p.box).map((p) => ({ x: p.box!.x1, y: p.box!.y1, w: p.box!.x2 - p.box!.x1, h: p.box!.y2 - p.box!.y1, label: `${p.text} ${Math.round(p.confidence * 100)}%` })) ?? []} />
            <Feed title="Driver camera" webcam icon={ScanFace} slot={driver} onFile={(f) => load('driver', f, f.name)} onClear={() => { setDriver(null); setRes(null) }}
              boxes={res?.face ? [{ ...res.face.box, label: 'Face captured' }] : []} />
          </div>
          <div className="flex items-center gap-3">
            <button onClick={send} disabled={!plate || busy} className="flex items-center gap-2 rounded-xl bg-orange-600 px-6 py-3 text-base font-semibold hover:bg-orange-500 disabled:opacity-40">{busy ? <Loader2 className="size-5 animate-spin" /> : <Send className="size-5" />}Capture &amp; send</button>
            <button onClick={reset} className="flex items-center gap-2 rounded-xl border border-white/15 px-4 py-3 text-sm hover:bg-white/5"><RotateCcw className="size-4" />Next vehicle</button>
            <span className="text-sm text-slate-400">{!plate ? 'Upload the ANPR capture (number plate) and the driver capture (face).' : busy ? 'Reading plate and face…' : 'Ready.'}</span>
          </div>
          {scenarios.length > 0 && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
              <div className="mb-2 text-xs tracking-wider text-slate-400 uppercase">Simulate an arrival (demo captures)</div>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {scenarios.map((s) => (
                  <button key={s.id} onClick={() => arrive(s)} title={s.title} className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 p-1.5 hover:border-orange-400/60">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={s.carUrl} alt="" className="h-10 w-16 rounded object-cover" />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {s.driverUrl ? <img src={s.driverUrl} alt="" className="size-10 rounded object-cover" /> : <span className="grid size-10 place-items-center rounded bg-white/5 text-slate-500"><X className="size-4" /></span>}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        <BarrierDisplay status={status} res={res} busy={busy} error={error} lane={lane} />
      </main>
    </div>
  )
}

function Feed({ title, icon: Icon, slot, onFile, onClear, boxes, webcam }: { title: string; icon: typeof Camera; slot: Slot; onFile: (f: File) => void; onClear: () => void; boxes: (Box & { label: string })[]; webcam?: boolean }) {
  const input = React.useRef<HTMLInputElement>(null)
  const [dims, setDims] = React.useState<{ w: number; h: number } | null>(null)
  const [cam, setCam] = React.useState(false)
  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-black">
      <div className="flex items-center justify-between px-3 py-2 text-sm"><span className="flex items-center gap-2 font-medium"><Icon className="size-4 text-slate-400" />{title}</span><span className="flex items-center gap-1.5 text-[11px] text-slate-400"><span className={cn('size-2 rounded-full', slot ? 'bg-red-500' : 'bg-slate-600')} />{slot ? 'CAPTURED' : 'STANDBY'}</span></div>
      <div className="relative aspect-video bg-gradient-to-br from-slate-900 to-black" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) onFile(f) }}>
        {cam ? (
          <Webcam className="absolute inset-0" captureLabel="Capture" onClose={() => setCam(false)} onCapture={(_u, blob) => { setCam(false); onFile(new File([blob], 'Webcam capture.jpg', { type: 'image/jpeg' })) }} />
        ) : slot ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={slot.data} alt={title} className="h-full w-full object-contain" onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
            {dims && boxes.length > 0 && (
              <svg viewBox={`0 0 ${dims.w} ${dims.h}`} preserveAspectRatio="xMidYMid meet" className="pointer-events-none absolute inset-0 h-full w-full">
                {boxes.map((b, i) => <g key={i}><rect x={Math.max(0, b.x)} y={Math.max(0, b.y)} width={b.w} height={b.h} fill="none" stroke="#4ade80" strokeWidth={Math.max(2, dims.w / 300)} rx={4} /><text x={Math.max(4, b.x)} y={Math.max(dims.h * 0.05, b.y - dims.h * 0.015)} fill="#4ade80" fontSize={Math.max(12, dims.w / 40)} fontWeight={700} stroke="#000" strokeWidth={Math.max(1, dims.w / 900)} paintOrder="stroke">{b.label}</text></g>)}
              </svg>
            )}
            <button onClick={onClear} aria-label="Remove capture" className="absolute right-2 bottom-2 grid size-8 place-items-center rounded-md border border-white/20 bg-black/60 hover:bg-black/80"><X className="size-4" /></button>
          </>
        ) : (
          <div className="absolute inset-0 grid place-items-center text-center text-slate-400">
            <div><Camera className="mx-auto size-9 opacity-60" /><div className="mt-3 flex flex-wrap justify-center gap-2"><button onClick={() => input.current?.click()} className="inline-flex items-center gap-2 rounded-lg bg-white/10 px-3 py-2 text-sm text-slate-100 hover:bg-white/15"><ImagePlus className="size-4" />Upload capture</button>{webcam && <button onClick={() => setCam(true)} className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-3 py-2 text-sm text-white hover:bg-orange-500"><Video className="size-4" />Live webcam</button>}</div><div className="mt-2 text-[11px] text-slate-500">or drop an image here</div></div>
          </div>
        )}
        <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f) }} />
      </div>
    </div>
  )
}

function BarrierDisplay({ status, res, busy, error, lane }: { status?: string; res: Result | null; busy: boolean; error: string | null; lane: 'in' | 'out' }) {
  const s = res?.session
  const look = busy ? { tone: 'border-sky-400/40 bg-sky-500/10', icon: Loader2, spin: true, title: 'Checking vehicle…', text: lane === 'out' ? 'Reading the number plate.' : 'Reading the number plate and the driver’s face.' }
    : error ? { tone: 'border-rose-400/40 bg-rose-500/10', icon: ShieldX, spin: false, title: 'Gate error', text: error }
    : res && !res.sent ? { tone: 'border-amber-400/40 bg-amber-500/10', icon: ShieldAlert, spin: false, title: 'Plate not readable', text: res.reason ?? '' }
    : status === 'exited' ? (s?.matched ? { tone: 'border-emerald-400/50 bg-emerald-500/15', icon: ShieldCheck, spin: false, title: 'Goodbye', text: s?.bay ? `Barrier opening. Bay ${s.bay} is now free. Drive safely.` : 'Barrier opening. Drive safely.' } : { tone: 'border-amber-400/50 bg-amber-500/15', icon: ShieldAlert, spin: false, title: 'Exit recorded', text: 'No entry on record for this vehicle: Security has been notified in the gate log.' })
    : status === 'allowed' ? { tone: 'border-emerald-400/50 bg-emerald-500/15', icon: ShieldCheck, spin: false, title: 'Welcome', text: s?.bay ? `Barrier opening. Please proceed to bay ${s.bay}.` : 'Barrier opening. Please proceed.' }
    : status === 'denied' ? { tone: 'border-rose-400/50 bg-rose-500/15', icon: ShieldX, spin: false, title: 'Entry refused', text: 'Please reverse safely and contact Security.' }
    : status === 'manual_review' ? { tone: 'border-amber-400/50 bg-amber-500/15', icon: ShieldAlert, spin: false, title: 'Please wait', text: 'A security officer is checking your vehicle.' }
    : { tone: 'border-white/10 bg-white/[0.03]', icon: CarFront, spin: false, title: 'Waiting for vehicle', text: lane === 'out' ? 'Exit lane: stop at the barrier.' : 'Stop at the barrier.' }
  const Icon = look.icon
  const open = (status === 'allowed' || status === 'exited') && !busy
  return (
    <aside className={cn('flex flex-col rounded-3xl border p-6 transition-colors', look.tone)}>
      <div className="text-xs tracking-[0.2em] text-slate-400 uppercase">Barrier display</div>
      <Barrier open={open} />
      <div className="mt-6 flex items-center gap-3"><Icon className={cn('size-9', look.spin && 'animate-spin')} /><div className="text-4xl font-bold">{look.title}</div></div>
      <p className="mt-2 text-lg text-slate-300">{look.text}</p>
      {s && !busy && (
        <div className="mt-6 space-y-3">
          <div><div className="text-xs text-slate-400">Number plate</div><span className="mt-1 inline-block rounded-md border-2 border-black bg-white px-3 py-1 font-mono text-2xl font-bold tracking-wider text-black">{s.plate}</span></div>
          {s.reasons.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-sm text-slate-300">{s.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
          <div className="text-xs text-slate-500">Recorded in SecuredPD · session {s.id}</div>
        </div>
      )}
    </aside>
  )
}

function Barrier({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 320 120" className="mt-6 w-full">
      <rect x="18" y="40" width="30" height="76" rx="4" fill="#334155" />
      <circle cx="33" cy="54" r="7" fill={open ? '#22c55e' : '#ef4444'} />
      <g style={{ transformOrigin: '40px 64px', transform: `rotate(${open ? -70 : 0}deg)`, transition: 'transform 1.2s ease' }}>
        <rect x="40" y="58" width="270" height="12" rx="6" fill="#f8fafc" />
        {[0, 1, 2, 3, 4, 5].map((k) => <rect key={k} x={60 + k * 42} y="58" width="20" height="12" fill="#ef4444" />)}
      </g>
      <rect x="0" y="114" width="320" height="6" fill="#1e293b" />
    </svg>
  )
}
