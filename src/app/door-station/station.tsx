'use client'

import * as React from 'react'
import { timeS } from '@/securedpd/lib/format'
import { Webcam } from '@/securedpd/ui/webcam'
import { DoorClosed, DoorOpen, Wifi, WifiOff, ShieldCheck, ShieldAlert, Nfc, Search, Camera, ImagePlus, Loader2, Users, ScanFace } from 'lucide-react'
import { cn } from '@/lib/utils'

// The door station: a door controller and its reader (POC). Online, SecuredPD decides each tap. Offline, the
// station decides from its signed permission cache and queues the taps; on reconnect each queued tap is sent
// once, in order. Suspensions, lockdown, door modes and manual opens arrive by polling (every 4 s).

const STORE = 'spd-door-station'
const POLL_MS = 4000
type Pairing = { key: string; doorId: string }
interface Entry { personId: string; name: string; empId: string; allow: boolean; reason: string }
interface Cache { doorId: string; door: string; zone: string; mode: 'normal' | 'locked' | 'unlocked'; zoneLockedDown: boolean; cameraId: string | null; entries: Entry[]; version: string; issuedAt: string; validUntil: string }
interface Stored { payload: string; signature: string; publicKey: JsonWebKey }
interface Ev { eventId: string; personId: string; name: string; at: string; allow: boolean; reason: string; mode: 'online' | 'offline'; synced: boolean }

const load = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') ?? d } catch { return d } }
const save = (k: string, v: unknown) => localStorage.setItem(k, JSON.stringify(v))

function readPairing(): Pairing | null {
  if (typeof window === 'undefined') return null
  const h = new URLSearchParams(window.location.hash.slice(1))
  if (h.get('k') && h.get('door')) {
    const p = { key: h.get('k')!, doorId: h.get('door')! }
    if (load<Pairing | null>(STORE, null)?.doorId !== p.doorId) { localStorage.removeItem(`${STORE}:cache`); localStorage.removeItem(`${STORE}:queue`); localStorage.removeItem(`${STORE}:pin`) }
    save(STORE, p)
    return p
  }
  return load<Pairing | null>(STORE, null)
}

/** Verifies the server's ECDSA P-256 signature over the cache before trusting it. */
async function verify(s: Stored): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('jwk', s.publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    const sig = Uint8Array.from(atob(s.signature), (c) => c.charCodeAt(0))
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, new TextEncoder().encode(s.payload))
  } catch { return false }
}

async function toJpeg(blob: Blob, max = 1600): Promise<string> {
  const bmp = await createImageBitmap(blob)
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.9)
}

export default function DoorStation() {
  const [pairing, setPairing] = React.useState<Pairing | null>(readPairing)
  React.useEffect(() => { if (window.location.hash.includes('k=')) history.replaceState(null, '', window.location.pathname) }, [])
  if (!pairing) return (
    <div className="grid min-h-screen place-items-center bg-[#05070b] p-8 text-center text-slate-200">
      <div className="max-w-md"><DoorClosed className="mx-auto size-12 text-slate-500" /><h1 className="mt-4 text-2xl font-semibold">Door station not paired</h1>
        <p className="mt-2 text-sm text-slate-400">In the SecuredPD console, open <b>Zones &amp; Access</b>, pick a zone, and in <b>Access points</b> choose <b>⋮ → Open door station</b>.</p></div>
    </div>
  )
  return <Station pairing={pairing} onUnpair={() => { [STORE, `${STORE}:cache`, `${STORE}:queue`, `${STORE}:pin`, `${STORE}:log`].forEach((k) => localStorage.removeItem(k)); setPairing(null) }} />
}

function Station({ pairing, onUnpair }: { pairing: Pairing; onUnpair: () => void }) {
  const auth = React.useMemo(() => ({ Authorization: `Bearer ${pairing.key}` }), [pairing.key])
  const [stored, setStored] = React.useState<Stored | null>(() => load(`${STORE}:cache`, null))
  const [cache, setCache] = React.useState<Cache | null>(() => { const s = load<Stored | null>(`${STORE}:cache`, null); try { return s ? JSON.parse(s.payload) : null } catch { return null } })
  const [verified, setVerified] = React.useState<boolean | null>(null)
  const [simOffline, setSimOffline] = React.useState(false)
  const [reachable, setReachable] = React.useState<boolean | null>(null)
  const online = !simOffline && reachable === true
  const [queue, setQueue] = React.useState<Ev[]>(() => load(`${STORE}:queue`, []))
  const [log, setLog] = React.useState<Ev[]>(() => load(`${STORE}:log`, []))
  const [last, setLast] = React.useState<{ allow: boolean; reason: string; name: string; mode: 'online' | 'offline' | 'manual' } | null>(null)
  const [openUntil, setOpenUntil] = React.useState(0)
  const [clock, setClock] = React.useState(() => Date.now())
  const [syncNote, setSyncNote] = React.useState<string | null>(null)
  const seenPulse = React.useRef<string | null>(null)
  React.useEffect(() => { const t = setInterval(() => setClock(Date.now()), 500); return () => clearInterval(t) }, [])
  React.useEffect(() => { save(`${STORE}:queue`, queue) }, [queue])
  React.useEffect(() => { save(`${STORE}:log`, log.slice(0, 30)) }, [log])

  // Verify whatever cache we hold (also the one restored from storage after a reload).
  React.useEffect(() => { if (stored) verify(stored).then(setVerified) }, [stored])

  // Poll: new signed cache when it changed; manual opens; and sync queued offline taps once back online.
  React.useEffect(() => {
    if (simOffline) return
    let stop = false
    const tick = async () => {
      try {
        const v = cache?.version ?? ''
        const r = await fetch(`/api/v1/door-station/state/${encodeURIComponent(pairing.doorId)}?v=${v}`, { headers: auth })
        if (stop) return
        if (!r.ok) { setReachable(r.status >= 500 ? false : true); if (r.status === 401) setSyncNote('This station’s key was revoked. Pair it again from the console.'); return }
        setReachable(true)
        const b = await r.json()
        if (b.payload) {
          const s = { payload: b.payload, signature: b.signature, publicKey: b.publicKey } as Stored
          // Trust on first use: the server key is pinned; a cache signed by another key is refused.
          const pin = load<JsonWebKey | null>(`${STORE}:pin`, null)
          if (pin && (pin.x !== s.publicKey.x || pin.y !== s.publicKey.y)) { setVerified(false); return }
          if (await verify(s)) {
            if (!pin) save(`${STORE}:pin`, s.publicKey)
            save(`${STORE}:cache`, s); setStored(s); setCache(JSON.parse(s.payload)); setVerified(true)
          } else setVerified(false)
        }
        if (b.pulseAt && b.pulseAt !== seenPulse.current) {
          if (seenPulse.current !== null && Date.now() - Date.parse(b.pulseAt) < 60_000) { setLast({ allow: true, reason: b.pulseReason ?? 'Opened by Security', name: 'Security control room', mode: 'manual' }); setOpenUntil(Date.now() + 5000) }
          seenPulse.current = b.pulseAt
        } else if (seenPulse.current === null) seenPulse.current = b.pulseAt ?? ''
      } catch { if (!stop) setReachable(false) }
    }
    tick()
    const t = setInterval(tick, POLL_MS)
    return () => { stop = true; clearInterval(t) }
  }, [simOffline, pairing.doorId, auth, cache?.version])

  React.useEffect(() => {
    if (!online || !queue.length) return
    let cancelled = false
    ;(async () => {
      try {
        const r = await fetch('/api/v1/door-station/sync', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ accessPointId: pairing.doorId, events: queue }) })
        if (!r.ok || cancelled) return
        const b = await r.json()
        const ids = new Set(queue.map((e) => e.eventId))
        setQueue((q) => q.filter((e) => !ids.has(e.eventId)))
        setLog((l) => l.map((e) => (ids.has(e.eventId) ? { ...e, synced: true } : e)))
        setSyncNote(`Back online: ${b.recorded} offline tap${b.recorded === 1 ? '' : 's'} sent to SecuredPD${b.duplicates ? ` (${b.duplicates} already recorded, skipped)` : ''}.`)
      } catch { /* try again on the next change */ }
    })()
    return () => { cancelled = true }
  }, [online, queue, auth, pairing.doorId])

  const decideOffline = (personId: string): { allow: boolean; reason: string } => {
    if (!cache || !verified) return { allow: false, reason: 'No verified permission cache — fail-secure' }
    if (Date.parse(cache.validUntil) < Date.now()) return { allow: false, reason: 'Permission cache expired — fail-secure' }
    if (cache.zoneLockedDown) return { allow: false, reason: 'Zone is locked down' }
    if (cache.mode === 'locked') return { allow: false, reason: 'Door is locked by Security' }
    if (cache.mode === 'unlocked') return { allow: true, reason: 'Door held unlocked' }
    const e = cache.entries.find((x) => x.personId === personId)
    return e ? { allow: e.allow, reason: e.reason } : { allow: false, reason: 'Unknown credential' }
  }

  const tap = async (p: Entry) => {
    const ev = { eventId: crypto.randomUUID(), personId: p.personId, name: p.name, at: new Date().toISOString() }
    let out: { allow: boolean; reason: string } | null = null
    let mode: 'online' | 'offline' = 'offline'
    if (online) {
      try {
        const r = await fetch('/api/v1/door-station/tap', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ accessPointId: pairing.doorId, personId: p.personId }) })
        if (r.ok) { out = await r.json(); mode = 'online' } else if (r.status >= 500) setReachable(false)
      } catch { setReachable(false) }
    }
    if (!out) out = decideOffline(p.personId)
    const full: Ev = { ...ev, allow: out.allow, reason: out.reason, mode, synced: mode === 'online' }
    if (mode === 'offline') setQueue((q) => [...q, full])
    setLog((l) => [full, ...l].slice(0, 30))
    setLast({ allow: out.allow, reason: out.reason, name: p.name, mode })
    setOpenUntil(out.allow ? Date.now() + 5000 : 0) // a refusal relocks at once
  }

  // The face reader: a live face instead of a tap; SecuredPD matches it and makes the same decision.
  const faceResult = (out: { allow: boolean; reason: string; name: string | null }) => {
    const full: Ev = { eventId: crypto.randomUUID(), personId: '', name: out.name ?? 'Unknown face', at: new Date().toISOString(), allow: out.allow, reason: `Face · ${out.reason}`, mode: 'online', synced: true }
    setLog((l) => [full, ...l].slice(0, 30))
    setLast({ allow: out.allow, reason: `Face · ${out.reason}`, name: out.name ?? 'Unknown face', mode: 'online' })
    setOpenUntil(out.allow ? Date.now() + 5000 : 0)
  }

  const isOpen = clock < openUntil || cache?.mode === 'unlocked'
  const locked = cache?.mode === 'locked' || cache?.zoneLockedDown
  return (
    <div className="flex min-h-screen flex-col bg-[#05070b] text-slate-100">
      <header className="flex flex-wrap items-center gap-4 border-b border-white/10 px-6 py-3">
        <div className="grid size-9 place-items-center rounded-lg bg-gradient-to-br from-violet-500 to-indigo-600 font-bold">S</div>
        <div><div className="text-xs tracking-[0.2em] text-slate-400 uppercase">SecuredPD · Door station</div><div className="text-lg font-semibold">{cache?.door ?? pairing.doorId}</div></div>
        <span className="rounded-full border border-sky-400/30 bg-sky-400/10 px-2.5 py-0.5 text-[11px] font-medium text-sky-300">POC · reader and controller simulated</span>
        <div className="ml-auto flex items-center gap-3 text-sm">
          <span className={cn('flex items-center gap-1.5', online ? 'text-emerald-400' : 'text-amber-400')}>{online ? <Wifi className="size-4" /> : <WifiOff className="size-4" />}{online ? 'Online' : simOffline ? 'Offline (simulated network loss)' : reachable === null ? 'Connecting…' : 'Offline'}</span>
          <button onClick={() => setSimOffline((v) => !v)} className={cn('rounded-lg border px-3 py-1.5 text-xs font-medium', simOffline ? 'border-emerald-400/40 text-emerald-300 hover:bg-emerald-400/10' : 'border-amber-400/40 text-amber-300 hover:bg-amber-400/10')}>{simOffline ? 'Restore network' : 'Simulate network loss'}</button>
          <span className="font-mono text-lg tabular-nums">{timeS(new Date(clock).toISOString())}</span>
          <button onClick={() => { if (confirm('Unpair this door station?')) onUnpair() }} className="text-xs text-slate-500 hover:text-slate-300">Unpair</button>
        </div>
      </header>

      <main className="grid flex-1 gap-5 p-5 xl:grid-cols-[400px_1fr_380px]">
        <Reader entries={cache?.entries ?? []} onTap={tap} />

        <section className="flex flex-col gap-4">
          <div className={cn('flex flex-1 flex-col items-center justify-center rounded-3xl border p-6 transition-colors', !last ? 'border-white/10 bg-white/[0.03]' : last.allow ? 'border-emerald-400/50 bg-emerald-500/10' : 'border-rose-400/50 bg-rose-500/10')}>
            <div className="relative">
              {isOpen ? <DoorOpen className="size-40 text-emerald-400" strokeWidth={1.2} /> : <DoorClosed className={cn('size-40', locked ? 'text-rose-400' : 'text-slate-300')} strokeWidth={1.2} />}
              <span className={cn('absolute -right-3 top-6 size-5 rounded-full ring-4 ring-black', isOpen ? 'bg-emerald-400' : last && !last.allow && clock - Date.parse(log[0]?.at ?? '0') < 5000 ? 'bg-rose-500' : 'bg-slate-600')} />
            </div>
            <div className="mt-4 text-4xl font-bold">{isOpen ? (cache?.mode === 'unlocked' ? 'Held unlocked' : 'Door unlocked') : locked ? 'Locked by Security' : 'Locked'}</div>
            {isOpen && cache?.mode !== 'unlocked' && <div className="mt-1 text-slate-300">Relocks in {Math.min(5, Math.max(0, Math.ceil((openUntil - clock) / 1000)))} s</div>}
            {last && (
              <div className="mt-6 text-center">
                <div className="flex items-center justify-center gap-2 text-xl font-semibold">{last.allow ? <ShieldCheck className="size-6 text-emerald-400" /> : <ShieldAlert className="size-6 text-rose-400" />}{last.mode === 'manual' ? 'Opened by Security' : last.allow ? 'Access granted' : 'Access denied'}</div>
                <div className="mt-1 text-slate-300">{last.mode === 'manual' ? last.reason : `${last.name} · ${last.reason}`}</div>
                <div className="mt-1 text-xs text-slate-500">{last.mode === 'online' ? 'Decided by SecuredPD' : last.mode === 'offline' ? 'Decided locally from the signed cache — queued for sync' : 'Remote release from the console'}</div>
              </div>
            )}
          </div>
          <FaceReader auth={auth} doorId={pairing.doorId} online={online} onResult={faceResult} />
          <DoorCamera auth={auth} cameraId={cache?.cameraId ?? null} online={online} />
        </section>

        <aside className="flex flex-col gap-4">
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm">
            <div className="mb-2 text-xs tracking-wider text-slate-400 uppercase">Permission cache</div>
            {cache ? (
              <div className="space-y-1">
                <div className="flex justify-between"><span className="text-slate-400">Signature</span><span className={verified ? 'text-emerald-400' : verified === false ? 'text-rose-400' : 'text-slate-400'}>{verified ? 'Verified (ECDSA P-256)' : verified === false ? 'INVALID — not trusted' : 'Checking…'}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Version</span><span className="font-mono">{cache.version}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">People</span><span>{cache.entries.filter((e) => e.allow).length} allowed of {cache.entries.length}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Door mode</span><span>{cache.zoneLockedDown ? 'zone locked down' : cache.mode}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Valid until</span><span>{timeS(new Date(cache.validUntil).toISOString())}</span></div>
              </div>
            ) : <div className="text-slate-400">No cache yet.</div>}
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm">
            <div className="mb-2 flex items-center justify-between text-xs tracking-wider text-slate-400 uppercase"><span>Offline queue</span>{queue.length > 0 && <span className="rounded-full bg-amber-400/15 px-2 text-amber-300 normal-case">{queue.length} waiting</span>}</div>
            {syncNote && <div className="mb-2 rounded-lg bg-emerald-400/10 px-2 py-1.5 text-xs text-emerald-300">{syncNote}</div>}
            <div className="max-h-[40vh] space-y-1 overflow-y-auto">
              {log.length === 0 && <div className="text-slate-500">No taps yet.</div>}
              {log.map((e) => (
                <div key={e.eventId} className="flex items-center gap-2 text-xs">
                  <span className={cn('size-2 shrink-0 rounded-full', e.allow ? 'bg-emerald-400' : 'bg-rose-400')} />
                  <span className="w-16 shrink-0 font-mono text-slate-400">{timeS(new Date(e.at).toISOString())}</span>
                  <span className="min-w-0 flex-1 truncate">{e.name}</span>
                  <span className={cn('shrink-0', e.mode === 'online' ? 'text-slate-500' : e.synced ? 'text-emerald-400' : 'text-amber-300')}>{e.mode === 'online' ? 'online' : e.synced ? 'synced' : 'queued'}</span>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </main>
    </div>
  )
}

function Reader({ entries, onTap }: { entries: Entry[]; onTap: (e: Entry) => void }) {
  const [q, setQ] = React.useState('')
  // Demo credentials: a mix of people this door allows and refuses (a real reader sends a card or phone id).
  const list = React.useMemo(() => {
    if (q.trim()) return entries.filter((e) => `${e.name} ${e.empId}`.toLowerCase().includes(q.toLowerCase())).slice(0, 12)
    return [...entries.filter((e) => e.allow).slice(0, 7), ...entries.filter((e) => !e.allow).slice(0, 5)]
  }, [entries, q])
  return (
    <section className="flex flex-col rounded-3xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex items-center gap-2 text-xs tracking-wider text-slate-400 uppercase"><Nfc className="size-4" />Reader · present a credential</div>
      <div className="relative mt-3"><Search className="absolute top-2.5 left-2.5 size-4 text-slate-500" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a person…" className="w-full rounded-lg border border-white/10 bg-black/40 py-2 pr-3 pl-8 text-sm outline-none focus:border-violet-400/60" /></div>
      <div className="mt-3 space-y-1.5 overflow-y-auto">
        {list.map((e) => (
          <button key={e.personId} onClick={() => onTap(e)} className="flex w-full items-center gap-3 rounded-xl border border-white/10 px-3 py-2 text-left hover:border-violet-400/60 hover:bg-violet-500/10">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/10 text-xs font-semibold">{e.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-sm">{e.name}</span><span className="block text-[11px] text-slate-500">{e.empId}</span></span>
            <Nfc className="size-4 text-slate-500" />
          </button>
        ))}
        {!list.length && <div className="py-6 text-center text-sm text-slate-500">No credentials.</div>}
      </div>
      <p className="mt-3 text-[11px] text-slate-500">Each button is one tap of that person’s phone or badge at this reader.</p>
    </section>
  )
}

function DoorCamera({ auth, cameraId, online }: { auth: Record<string, string>; cameraId: string | null; online: boolean }) {
  const input = React.useRef<HTMLInputElement>(null)
  const [img, setImg] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [res, setRes] = React.useState<{ people: number; credentials: number | null; tailgating: boolean; health: string; reason: string | null } | null>(null)
  const [err, setErr] = React.useState<string | null>(null)
  const check = async (data: string) => {
    if (!cameraId) return
    setBusy(true); setErr(null); setRes(null)
    try {
      const r = await fetch('/api/v1/camera-snapshot/analyze', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ cameraId, image: data, credentials: null }) })
      const b = await r.json()
      if (!r.ok) throw new Error(b.error ?? 'Check failed')
      setRes({ people: b.result.people, credentials: b.credentials, tailgating: b.result.tailgating, health: b.result.health, reason: b.health.reason })
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
      <div className="mb-2 flex items-center justify-between text-xs tracking-wider text-slate-400 uppercase"><span className="flex items-center gap-2"><Camera className="size-4" />Door camera {cameraId ? `· ${cameraId}` : '(none)'}</span>
        <button disabled={!cameraId || !online || busy} onClick={() => input.current?.click()} className="flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-medium normal-case tracking-normal text-slate-100 hover:bg-white/15 disabled:opacity-40">{busy ? <Loader2 className="size-3.5 animate-spin" /> : <ImagePlus className="size-3.5" />}Upload snapshot &amp; check</button></div>
      <input ref={input} type="file" accept="image/*" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; const d = await toJpeg(f); setImg(d); check(d) }} />
      <div className="flex gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {img ? <img src={img} alt="Door camera snapshot" className="h-24 w-40 rounded-lg object-cover" /> : <div className="grid h-24 w-40 place-items-center rounded-lg bg-black/40 text-slate-600"><Camera className="size-6" /></div>}
        <div className="text-sm">
          {!cameraId && <div className="text-slate-500">No camera watches this door.</div>}
          {cameraId && !online && <div className="text-amber-300">Camera checks need the network.</div>}
          {err && <div className="text-rose-400">{err}</div>}
          {res && (
            <div className="space-y-1">
              <div className="flex items-center gap-2"><Users className="size-4 text-slate-400" />{res.health === 'obstructed' ? 'View blocked' : `${res.people} ${res.people === 1 ? 'person' : 'people'} in view`} · {res.credentials ?? 0} credential{res.credentials === 1 ? '' : 's'} in the last 2 min</div>
              {res.tailgating ? <div className="font-semibold text-rose-400">Tailgating — Security alerted</div> : <div className="text-emerald-400">No tailgating</div>}
              {res.reason && <div className="text-xs text-amber-300">{res.reason}</div>}
            </div>
          )}
          {!res && !err && cameraId && online && <div className="text-slate-500">After people go through, upload what the door camera saw. More people than credentials raises a tailgating incident.</div>}
        </div>
      </div>
    </div>
  )
}


function FaceReader({ auth, doorId, online, onResult }: { auth: Record<string, string>; doorId: string; online: boolean; onResult: (r: { allow: boolean; reason: string; name: string | null }) => void }) {
  const [on, setOn] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const check = async (image: string) => {
    setBusy(true)
    try {
      const r = await fetch('/api/v1/door-station/face', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ accessPointId: doorId, image }) })
      const b = await r.json()
      if (!r.ok) throw new Error(b.error ?? 'The face reader could not check')
      onResult({ allow: !!b.allow, reason: b.allow ? `${b.reason} (match ${Math.round((b.confidence ?? 0) * 100)}%)` : b.reason, name: b.name ?? null })
    } catch (e) {
      onResult({ allow: false, reason: (e as Error).message, name: null })
    } finally { setBusy(false) }
  }
  return (
    <section className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs tracking-wider text-slate-400 uppercase"><ScanFace className="size-4" />Face reader</div>
        {!on && <button disabled={!online} onClick={() => setOn(true)} className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium hover:bg-violet-500 disabled:opacity-40">{online ? 'Start face reader' : 'Needs the network'}</button>}
      </div>
      {on && <Webcam className="mt-3 aspect-video rounded-2xl" captureLabel="Check face" busy={busy} onClose={() => setOn(false)} onCapture={(u) => check(u)} />}
      {!on && <p className="mt-2 text-xs text-slate-500">Look at the camera instead of tapping: a live face (not a photo or a screen) of someone allowed at this door opens it.</p>}
    </section>
  )
}
