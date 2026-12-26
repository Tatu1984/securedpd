'use client'

import * as React from 'react'
import { create } from 'zustand'
import { Webcam } from '@/securedpd/ui/webcam'
import { QrCode, ShieldCheck, Send, IdCard, Bell, UserRound, Fingerprint, Loader2, DoorOpen, Check, X, Smartphone, LogOut, AlertOctagon, ScanFace, Car, Siren, Lock, KeyRound, ChevronRight, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp'
import { useStore, useDB, nowIso, recordAudit, uid } from '@/securedpd/data/store'
import { apiFetch, setDeviceAuth } from '@/securedpd/data/action'
import { bindPhone, demoBindPhone, deviceToken, describeThisDevice, forgetDevice, getBinding, DeviceRevoked, type Binding } from '@/securedpd/data/device-key'
import { approveChallenge, denyChallenge } from '@/securedpd/services/ops'
import { Splash } from '@/securedpd/ui/shell/console-shell'
import { tapAccess, markNotificationRead } from '@/securedpd/services/misc'
import { QR, registerVisitDialog } from '@/securedpd/ui/visitor-actions'
import { Avatar, Pill, StatusBadge, Meter } from '@/securedpd/ui/kit'
import { DialogHost, askReason, run, openForm } from '@/securedpd/ui/dialogs'
import { effectivePermissions, submitAccessRequest, cancelAccessRequest } from '@/securedpd/services/access'
import { markDeviceLost } from '@/securedpd/services/people'
import { approveVisit } from '@/securedpd/services/ops'
import { manualDecision, seatLabel } from '@/securedpd/services/vehicles'
import { raiseIncident } from '@/securedpd/services/incidents'
import { ago, time } from '@/securedpd/lib/format'
import { cn } from '@/lib/utils'
import { PortalContainerContext } from '@/components/ui/portal-container'
import { Toaster } from '@/components/ui/sonner'

type Tab = 'pass' | 'zones' | 'requests' | 'visitors' | 'inbox' | 'me' | 'gate' | 'verify'

// The phone's binding is read once at load: identity comes from its key, so set the auth hook before the store loads.
if (typeof window !== 'undefined' && getBinding()) setDeviceAuth(deviceToken)

export default function EmployeeApp() {
  const hydrated = useStore((st) => st.hydrated)
  const db = useStore((st) => st.db)
  const [binding, setB] = React.useState<Binding | null>(() => (typeof window === 'undefined' ? null : getBinding()))
  const [revoked, setRevoked] = React.useState<string | null>(null)
  const [officer, setOfficer] = React.useState(false)
  const [tab, setTab] = React.useState<Tab>('pass')
  React.useEffect(() => {
    if (!binding) { useStore.setState({ hydrated: true }); return }
    setDeviceAuth(deviceToken)
    useStore.getState().bootstrap().catch((e) => { if (e instanceof DeviceRevoked) setRevoked(e.message) })
    const t = setInterval(() => { if (!document.hidden) useStore.getState().refresh().catch((e) => { if (e instanceof DeviceRevoked) setRevoked(e.message) }) }, 20_000)
    return () => clearInterval(t)
  }, [binding])
  // A revoked or replaced phone loses its credential: show the binding screen again.
  const dev = binding && db ? db.devices.find((d) => d.id === binding.deviceId) : undefined
  const lostCredential = revoked ?? (dev && dev.status !== 'active' ? `This phone was ${dev.status === 'revoked' ? 'revoked or replaced' : dev.status}` : null)
  const unbind = async () => { setDeviceAuth(null); await forgetDevice(); useStore.setState({ db: null, version: 0, signedIn: false }); setB(null); setRevoked(null) }

  if (binding && !lostCredential && (!hydrated || !db)) return <Splash />
  const me = binding && db ? db.employees.find((e) => e.id === binding.userId) : undefined
  const isOfficer = me && ['security_officer', 'security_supervisor', 'cso'].includes(me.role)

  return (
    <PhoneFrame>
        <div className="flex items-center justify-between px-7 pt-3.5 pb-1 text-[12px] font-semibold"><StatusClock /><span className="h-[26px] w-[110px] rounded-full bg-black max-sm:hidden" /><span className="flex items-center gap-1">5G <span className="inline-block h-2.5 w-5 rounded-[3px] border border-current p-[1px]"><span className="block h-full w-4/5 rounded-[1px] bg-current" /></span></span></div>
        {!binding || lostCredential || !me ? <BindScreen revoked={lostCredential} onBound={(b) => { setRevoked(null); setB(b) }} onReset={unbind} /> : (
          <>
            <div className="flex items-center gap-3 px-5 pt-2 pb-3">
              <Avatar name={me.name} hue={me.avatarHue} size={36} />
              <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{me.name}</div><div className="truncate text-xs text-muted-foreground">{me.designation}</div></div>
              {isOfficer && <button onClick={() => { setOfficer(!officer); setTab(officer ? 'pass' : 'gate') }} className={cn('rounded-full px-2.5 py-1 text-[11px] font-semibold', officer ? 'bg-danger-bg text-danger' : 'bg-muted text-muted-foreground')}>{officer ? 'Officer mode' : 'Officer'}</button>}
            </div>
            <div className="flex-1 overflow-y-auto px-5 pb-4 scrollbar-thin">
              {tab === 'pass' && <PassTab meId={me.id} />}
              {tab === 'zones' && <ZonesTab meId={me.id} />}
              {tab === 'requests' && <RequestsTab meId={me.id} />}
              {tab === 'visitors' && <VisitorsTab meId={me.id} />}
              {tab === 'inbox' && <InboxTab />}
              {tab === 'me' && <MeTab meId={me.id} deviceId={binding.deviceId} onSignOut={unbind} />}
              {tab === 'gate' && <GateTab />}
              {tab === 'verify' && <VerifyTab />}
            </div>
            <nav className="grid grid-cols-5 border-t bg-card-solid px-2 pt-2 pb-5">
              {(officer ? [['gate', Car, 'Gate'], ['verify', ScanFace, 'Verify'], ['pass', QrCode, 'Pass'], ['inbox', Bell, 'Inbox'], ['me', UserRound, 'Me']] : [['pass', QrCode, 'Pass'], ['zones', ShieldCheck, 'Zones'], ['visitors', IdCard, 'Visitors'], ['requests', Send, 'Requests'], ['me', UserRound, 'Me']]).map(([id, I, l]) => {
                const Icon = I as typeof QrCode
                return <button key={id as string} onClick={() => setTab(id as Tab)} className={cn('flex flex-col items-center gap-0.5 text-[10.5px] font-medium', tab === id ? 'text-primary' : 'text-muted-foreground')}><Icon className="size-5" />{l as string}</button>
              })}
            </nav>
            <SignInRequests meId={me.id} deviceId={binding.deviceId} />
            <FaceIdSheet />
          </>
        )}
    </PhoneFrame>
  )
}

/** The status bar clock: live, in the demo region's format. */
function StatusClock() {
  const region = useStore((st) => (st.db?.settings?.region as string | undefined) ?? st.region)
  const [now, setNow] = React.useState(() => nowIso())
  React.useEffect(() => { const t = setInterval(() => setNow(nowIso()), 15_000); return () => clearInterval(t) }, [])
  return <span suppressHydrationWarning data-region={region}>{time(now).replace(/\s?[AP]M$/i, '')}</span>
}

/**
 * The phone, kiosk style: a device drawn at its design size (420 × 880) and scaled to fit the window, with every
 * dialog, menu and message rendered inside its screen. On a real phone the screen simply fills the window.
 */
function PhoneFrame({ children }: { children: React.ReactNode }) {
  const [screen, setScreen] = React.useState<HTMLDivElement | null>(null)
  const [fit, setFit] = React.useState<{ scale: number; framed: boolean }>({ scale: 1, framed: true })
  React.useEffect(() => {
    const measure = () => setFit({ framed: window.innerWidth >= 520, scale: Math.min(1, (window.innerHeight - 40) / 880, (window.innerWidth - 40) / 440) })
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  const inner = (
    <div ref={setScreen} className="relative flex h-full w-full flex-col overflow-hidden bg-background" style={{ transform: 'translateZ(0)', borderRadius: fit.framed ? 46 : 0 }}>
      <PortalContainerContext.Provider value={screen}>
        {children}
        <DialogHost />
        <Toaster position="top-center" closeButton toastOptions={{ classNames: { toast: '!rounded-2xl !border !shadow-xl' } }} />
      </PortalContainerContext.Provider>
    </div>
  )
  if (!fit.framed) return <div className="h-[100dvh] w-full">{inner}</div>
  return (
    <div className="grid h-[100dvh] w-full place-items-center overflow-hidden bg-[radial-gradient(ellipse_at_top,#fff4ec,#efece7_55%,#e4e0d9)]">
      <div className="relative shrink-0" style={{ width: 420, height: 880, zoom: fit.scale }}>
        {/* side buttons */}
        <span className="absolute top-[150px] -left-[3px] h-8 w-[4px] rounded-l bg-slate-700" />
        <span className="absolute top-[205px] -left-[3px] h-14 w-[4px] rounded-l bg-slate-700" />
        <span className="absolute top-[275px] -left-[3px] h-14 w-[4px] rounded-l bg-slate-700" />
        <span className="absolute top-[230px] -right-[3px] h-20 w-[4px] rounded-r bg-slate-700" />
        <div className="absolute inset-0 rounded-[58px] bg-gradient-to-b from-slate-800 to-slate-950 p-[12px] shadow-[0_40px_80px_-20px_rgba(0,0,0,0.45),inset_0_0_0_2px_rgba(255,255,255,0.08)]">
          {inner}
        </div>
      </div>
    </div>
  )
}

// ---------- Face ID: the phone checks its owner's face before a door tap or a sign-in approval ----------
const useFaceId = create<{ purpose: string | null; resolve: ((ok: boolean) => void) | null }>(() => ({ purpose: null, resolve: null }))
/** Whether this phone's owner has real face templates on the server (asked once per app start). */
let faceIdAvailable: Promise<boolean> | null = null
function hasFaceId() {
  faceIdAvailable ??= apiFetch('/api/v1/biometrics/self-status').then((r) => (r.ok ? r.json() : { faceId: false })).then((b) => !!b.faceId).catch(() => false)
  return faceIdAvailable
}
/** Resolves true when the phone's owner was verified by face (or has no face enrolled: the phone key alone). */
async function requireFace(purpose: string): Promise<boolean> {
  if (!(await hasFaceId())) { toast.info('Face ID not set up', { description: 'Approved with this phone’s key only. Enrol your face to add the face check.' }); return Promise.resolve(true) }
  return new Promise((resolve) => useFaceId.setState({ purpose, resolve }))
}
function FaceIdSheet() {
  const { purpose, resolve } = useFaceId()
  const [state, setState] = React.useState<'look' | 'checking' | 'ok' | 'fail'>('look')
  const [msg, setMsg] = React.useState('')
  const [attempt, setAttempt] = React.useState(0)
  if (!purpose || !resolve) return null
  const done = (ok: boolean) => { useFaceId.setState({ purpose: null, resolve: null }); setState('look'); setMsg(''); resolve(ok) }
  const check = async (image: string) => {
    setState('checking')
    try {
      const r = await apiFetch('/api/v1/biometrics/verify-self', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image, purpose }) })
      const b = await r.json()
      if (!r.ok) throw new Error(b.error ?? 'Face check failed')
      if (b.verified) { setState('ok'); setMsg(`Match ${Math.round(b.confidence * 100)}% · live`); setTimeout(() => done(true), 700) }
      else { setState('fail'); setMsg(b.reason) }
    } catch (e) { setState('fail'); setMsg((e as Error).message) }
  }
  return (
    <div className="absolute inset-0 z-30 flex items-end bg-black/50 backdrop-blur-[2px]">
      <div className="w-full rounded-t-3xl bg-background p-5 pb-8 shadow-2xl">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-muted" />
        <div className="flex items-center gap-2 text-sm font-semibold"><ScanFace className="size-5 text-primary" />Face ID</div>
        <p className="mt-0.5 text-xs text-muted-foreground">{purpose}</p>
        {state === 'look' && <Webcam key={attempt} round autoMs={1600} className="mt-3 aspect-[3/4] w-full rounded-2xl" onCapture={(u) => check(u)} />}
        {state !== 'look' && (
          <div className={cn('mt-3 grid aspect-[3/4] w-full place-items-center rounded-2xl', state === 'ok' ? 'bg-ok-bg text-ok' : state === 'fail' ? 'bg-danger-bg text-danger' : 'bg-muted text-muted-foreground')}>
            <div className="text-center">{state === 'checking' ? <Loader2 className="mx-auto size-10 animate-spin" /> : state === 'ok' ? <Check className="mx-auto size-12" /> : <X className="mx-auto size-12" />}<div className="mt-2 text-sm font-semibold">{state === 'checking' ? 'Checking your face…' : state === 'ok' ? 'Verified' : 'Not verified'}</div><div className="mt-1 px-6 text-xs">{msg}</div></div>
          </div>
        )}
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={() => done(false)}>Cancel</Button>
          <Button disabled={state === 'checking' || state === 'ok'} onClick={() => { setState('look'); setAttempt((a) => a + 1) }}>Try again</Button>
        </div>
      </div>
    </div>
  )
}

type WebRequest = { id: string; choices: number[]; ip: string; geo: { city: string; country: string }; deviceLabel: string; createdAt: string }

/** Sign-in approvals: web console sign-ins (number matching) and workstation sign-ins, shown over any tab. */
function SignInRequests({ meId, deviceId }: { meId: string; deviceId: string }) {
  const [web, setWeb] = React.useState<WebRequest[]>([])
  const [busy, setBusy] = React.useState(false)
  const ws = useDB((d) => d.challenges.filter((c) => c.status === 'pending' && c.targetId === meId && Date.now() - new Date(c.createdAt).getTime() < 3 * 60_000))
  const workstations = useDB((d) => d.workstations)
  React.useEffect(() => {
    let stop = false
    const poll = async () => {
      if (document.hidden) return // a phone app in a background tab does not poll
      try {
        const r = await apiFetch('/api/v1/device/requests')
        if (r.ok && !stop) setWeb(await r.json())
      } catch { /* offline: try again */ }
    }
    poll()
    const t = setInterval(poll, 4000)
    return () => { stop = true; clearInterval(t) }
  }, [])
  const answer = async (id: string, approve: boolean, number: number | null) => {
    if (approve && !(await requireFace('Approve the sign-in'))) return
    setBusy(true)
    try {
      const r = await apiFetch(`/api/v1/device/requests/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ approve, number }) })
      const body = await r.json()
      if (!r.ok) throw new Error(body.error)
      setWeb((w) => w.filter((x) => x.id !== id))
      if (body.status === 'approved') toast.success('Sign-in approved', { description: 'Recorded with this phone and the requesting IP' })
      else toast.error(approve ? 'Sign-in refused' : 'Sign-in denied', { description: body.reason })
    } catch (e) {
      toast.error('Could not answer', { description: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }
  const req = web[0]
  const ch = ws[0]
  if (!req && !ch) return null
  return (
    <div className="absolute inset-0 z-20 flex items-end bg-black/40 backdrop-blur-[2px]">
      <div className="w-full rounded-t-3xl bg-background p-5 pb-8 shadow-2xl">
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-muted" />
        {req ? (
          <>
            <div className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="size-5 text-primary" />Are you signing in?</div>
            <p className="mt-1 text-sm text-muted-foreground">{req.deviceLabel} · {req.ip} · {req.geo.city}</p>
            <p className="mt-4 text-sm font-medium">Tap the number shown on that screen</p>
            <div className="mt-2 grid grid-cols-3 gap-2">{req.choices.map((n) => <Button key={n} disabled={busy} variant="outline" className="h-14 font-mono text-2xl font-semibold" onClick={() => answer(req.id, true, n)}>{n}</Button>)}</div>
            <Button variant="ghost" disabled={busy} className="mt-3 w-full text-danger" onClick={() => answer(req.id, false, null)}><X className="size-4" />It wasn&apos;t me — deny</Button>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2 text-sm font-semibold"><Smartphone className="size-5 text-primary" />Sign in to {workstations.find((w) => w.id === ch.workstationId)?.name ?? 'a workstation'}?</div>
            <p className="mt-1 text-sm text-muted-foreground">Someone typed your username at this computer.</p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Button variant="outline" disabled={busy} className="text-danger" onClick={() => { setBusy(true); run(() => denyChallenge(ch.id), { success: 'Sign-in denied' }).finally(() => setBusy(false)) }}><X className="size-4" />Deny</Button>
              <Button disabled={busy} onClick={async () => { if (!(await requireFace('Unlock the workstation'))) return; setBusy(true); run(() => approveChallenge(ch.id, meId), { success: 'Workstation unlocked', description: `Approved with this phone (${deviceId})` }).finally(() => setBusy(false)) }}><Fingerprint className="size-4" />Approve</Button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function BindScreen({ onBound, onReset, revoked }: { onBound: (b: Binding) => void; onReset: () => void; revoked: string | null }) {
  const [email, setEmail] = React.useState('')
  const [code, setCode] = React.useState('')
  const [stage, setStage] = React.useState<'idle' | 'attest' | 'done'>('idle')
  const [error, setError] = React.useState<string | null>(null)
  const [people, setPeople] = React.useState<{ empId: string; name: string; designation: string; faceEnrolled: boolean; avatarHue: number }[] | null>(null)
  const [withCode, setWithCode] = React.useState(false)
  React.useEffect(() => { fetch('/api/v1/device/demo-people').then((r) => (r.ok ? r.json() : [])).then(setPeople).catch(() => setPeople([])) }, [])
  const openAs = async (empId: string) => {
    setStage('attest'); setError(null)
    try {
      const d = describeThisDevice()
      const b = await demoBindPhone(empId, d.model, d.os)
      setDeviceAuth(deviceToken)
      setStage('done')
      setTimeout(() => onBound(b), 400)
    } catch (e) {
      setStage('idle')
      setError((e as Error).message)
    }
  }
  const bind = async () => {
    setStage('attest'); setError(null)
    try {
      const d = describeThisDevice()
      const b = await bindPhone(email.trim(), code, d.model, d.os)
      setDeviceAuth(deviceToken)
      setStage('done')
      toast.success('Phone bound', { description: 'Device key created on this phone · recorded in the audit trail' })
      setTimeout(() => onBound(b), 500)
    } catch (e) {
      setStage('idle'); setCode('')
      setError((e as Error).message)
    }
  }
  return (
    <div className="flex flex-1 flex-col px-6 py-6">
      <div className="mx-auto grid size-16 place-items-center rounded-3xl brand-gradient text-white"><Smartphone className="size-8" /></div>
      <h1 className="mt-4 text-center text-xl font-semibold">Set up SecuredPD</h1>
      <p className="mt-1 text-center text-sm text-muted-foreground">This phone becomes your security credential for the console, gates, doors and computers.</p>
      {revoked && <div className="mt-3 rounded-xl bg-danger-bg p-3 text-center text-sm text-danger">{revoked}. Bind it again with a new code.<button className="mt-1 block w-full text-xs underline" onClick={onReset}>Clear this phone</button></div>}
      {stage === 'idle' && !withCode && people && people.length > 0 ? (
        <div className="mt-5 flex min-h-0 flex-1 flex-col">
          <div className="text-sm font-medium">Demo: open the app as</div>
          <div className="mt-2 min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1 scrollbar-thin">
            {people.map((p) => (
              <button key={p.empId} onClick={() => openAs(p.empId)} className="flex w-full items-center gap-3 rounded-2xl border bg-card px-3 py-2.5 text-left hover:border-primary/60 hover:bg-primary/5">
                <Avatar name={p.name} hue={p.avatarHue} size={34} />
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{p.name}</span><span className="block truncate text-[11px] text-muted-foreground">{p.designation} · {p.empId}</span></span>
                {p.faceEnrolled && <ScanFace className="size-4 text-ok" aria-label="Face enrolled" />}
              </button>
            ))}
          </div>
          {error && <div className="mt-2 rounded-xl bg-danger-bg p-3 text-sm text-danger">{error}</div>}
          <button className="mt-3 text-center text-xs text-muted-foreground underline" onClick={() => setWithCode(true)}>Set up with a binding code instead</button>
        </div>
      ) : stage === 'idle' ? (
        <form className="mt-6 space-y-4" onSubmit={(e) => { e.preventDefault(); if (code.length === 6 && email.trim()) bind() }}>
          <div className="space-y-1.5"><label htmlFor="bind-email" className="text-sm font-medium">Work email</label><Input id="bind-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@hqcampus.in" /></div>
          <div className="space-y-1.5"><label className="text-sm font-medium">One-time binding code</label><InputOTP maxLength={6} value={code} onChange={setCode}><InputOTPGroup className="w-full justify-between">{Array.from({ length: 6 }, (_, i) => <InputOTPSlot key={i} index={i} className="size-11 rounded-lg border text-lg" />)}</InputOTPGroup></InputOTP><p className="text-xs text-muted-foreground">An administrator issues it from your profile (People → you → Devices). It works once, for 15 minutes.</p></div>
          {error && <div className="rounded-xl bg-danger-bg p-3 text-sm text-danger">{error}</div>}
          <Button type="submit" className="h-11 w-full" disabled={code.length !== 6 || !email.trim()}><Fingerprint className="size-4" />Bind this phone</Button>
        </form>
      ) : (
        <div className="mt-10 flex flex-col items-center gap-3 text-center">
          {stage === 'attest' ? <Loader2 className="size-8 animate-spin text-primary" /> : <Check className="size-8 text-ok" />}
          <div className="font-semibold">{stage === 'attest' ? 'Creating this phone’s key and checking the code…' : 'Phone bound'}</div>
          <div className="text-xs text-muted-foreground">Private key stays on this phone · only its public half is sent</div>
        </div>
      )}
    </div>
  )
}

function PassTab({ meId }: { meId: string }) {
  const aps = useDB((d) => d.accessPoints.filter((a) => !a.deletedAt))
  const [left, setLeft] = React.useState(30)
  const [token, setToken] = React.useState(() => uid('tok'))
  const [door, setDoor] = React.useState('ap-ta-fin-1')
  const [result, setResult] = React.useState<{ allow: boolean; reason: string; zone: string } | null>(null)
  React.useEffect(() => { const t = setInterval(() => setLeft((l) => { if (l <= 1) { setToken(uid('tok')); return 30 } return l - 1 }), 1000); return () => clearInterval(t) }, [])
  const tap = async () => {
    const name = aps.find((a) => a.id === door)?.name ?? 'the door'
    if (!(await requireFace(`Open ${name}`))) return
    try { setResult(await tapAccess(meId, door)) } catch (e) { toast.error('Tap failed', { description: (e as Error).message }) }
  }
  return (
    <div className="space-y-4">
      <div className="rounded-3xl brand-gradient p-5 text-white">
        <div className="text-xs opacity-80">Access pass · HQ Campus</div>
        <div className="mt-3 flex justify-center"><QR value={`spd:${meId}:${token}`} size={190} /></div>
        <div className="mt-3 flex items-center justify-between text-xs"><span>Signed · single use</span><span className="mono">refreshes in {left}s</span></div>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/30"><div className="h-full bg-white transition-all" style={{ width: `${(left / 30) * 100}%` }} /></div>
      </div>
      <div className="rounded-2xl border p-4">
        <div className="text-sm font-semibold">Tap at a door (simulate)</div>
        <Select value={door} onValueChange={(v) => { setDoor(v); setResult(null) }}><SelectTrigger className="mt-2 w-full"><SelectValue /></SelectTrigger><SelectContent className="max-h-72">{aps.filter((a) => a.kind !== 'barrier').map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}</SelectContent></Select>
        <Button className="mt-3 w-full" onClick={tap}><DoorOpen className="size-4" />Tap phone</Button>
        {result && <div className={cn('mt-3 flex items-start gap-2 rounded-xl p-3 text-sm', result.allow ? 'bg-ok-bg text-ok' : 'bg-danger-bg text-danger')}>{result.allow ? <Check className="mt-0.5 size-4" /> : <Lock className="mt-0.5 size-4" />}<div><b>{result.allow ? 'Door opened' : 'Access denied'}</b> · {result.zone}<div className="text-xs opacity-80">{result.reason}</div></div></div>}
      </div>
    </div>
  )
}

function ZonesTab({ meId }: { meId: string }) {
  useDB((d) => d.rules)
  const perms = effectivePermissions(meId)
  return (
    <div className="space-y-2">
      <div className="text-sm font-semibold">My zones right now</div>
      {perms.map(({ zone, decision }) => <div key={zone.id} className="flex items-center justify-between rounded-xl border p-3 text-sm"><span><span className="block font-medium">{zone.name}</span><span className="text-xs text-muted-foreground">{decision.reason}</span></span><Pill tone={decision.allow ? 'ok' : 'muted'}>{decision.allow ? 'Allowed' : 'No'}</Pill></div>)}
    </div>
  )
}

function RequestsTab({ meId }: { meId: string }) {
  const reqs = useDB((d) => d.accessRequests.filter((r) => r.personId === meId))
  const zones = useDB((d) => d.zones)
  return (
    <div className="space-y-3">
      <Button className="w-full" onClick={() => { const now = new Date(); const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); openForm({ title: 'Request access', fields: [{ name: 'z', label: 'Zone', type: 'select', required: true, options: zones.filter((z) => !z.deletedAt && z.classification !== 'private').map((z) => ({ value: z.id, label: z.name })) }, { name: 'from', label: 'From', type: 'datetime-local', required: true }, { name: 'to', label: 'To', type: 'datetime-local', required: true }, { name: 'why', label: 'Why do you need it?', type: 'textarea', required: true }], initial: { from: iso(now), to: iso(new Date(now.getTime() + 3 * 3600_000)) }, onSubmit: (v) => run(() => submitAccessRequest({ personId: meId, zoneId: v.z, from: v.from, to: v.to, justification: v.why }), { success: 'Request sent', description: 'You will be notified of the decision' }) }) }}><Plus className="size-4" />Request access</Button>
      {reqs.map((r) => <div key={r.id} className="rounded-xl border p-3 text-sm"><div className="flex items-center justify-between"><b>{zones.find((z) => z.id === r.zoneId)?.name}</b><StatusBadge status={r.status} /></div><div className="mt-1 text-xs text-muted-foreground">{r.justification}</div>{r.decisionNote && <div className="mt-1 text-xs">“{r.decisionNote}”</div>}{r.status === 'pending' && <Button size="sm" variant="ghost" className="mt-1 h-7 px-2 text-xs" onClick={() => run(() => cancelAccessRequest(r.id), { success: 'Request cancelled' })}>Cancel request</Button>}</div>)}
      {!reqs.length && <p className="text-center text-sm text-muted-foreground">No requests yet.</p>}
    </div>
  )
}

function VisitorsTab({ meId }: { meId: string }) {
  const visits = useDB((d) => d.visits.filter((v) => v.hostId === meId && !v.deletedAt))
  const visitors = useDB((d) => d.visitors)
  return (
    <div className="space-y-3">
      <Button className="w-full" onClick={() => registerVisitDialog(undefined, { hostId: meId })}><Send className="size-4" />Invite a visitor</Button>
      {visits.map((v) => <div key={v.id} className="rounded-xl border p-3 text-sm"><div className="flex items-center justify-between"><b>{visitors.find((x) => x.id === v.visitorId)?.name}</b><StatusBadge status={v.status} /></div><div className="text-xs text-muted-foreground">{v.date} {v.start}–{v.end} · {v.purpose}</div>{v.status === 'pending' && <Button size="sm" className="mt-2 h-7" onClick={() => run(() => approveVisit(v.id), { success: 'Visit approved' })}>Approve</Button>}</div>)}
      {!visits.length && <p className="text-center text-sm text-muted-foreground">No visitors yet.</p>}
    </div>
  )
}

function InboxTab() {
  const notifs = useDB((d) => d.notifications.filter((n) => !n.deletedAt).slice(0, 25))
  return <div className="space-y-2">{notifs.map((n) => <button key={n.id} onClick={() => { if (!n.read) markNotificationRead([n.id]).then(undefined, () => {}) }} className={cn('w-full rounded-xl border p-3 text-left text-sm', !n.read && 'bg-accent/50')}><div className="flex justify-between"><b>{n.title}</b><span className="text-[11px] text-muted-foreground">{ago(n.createdAt)}</span></div><div className="text-xs text-muted-foreground">{n.body}</div></button>)}</div>
}

function MeTab({ meId, deviceId, onSignOut }: { meId: string; deviceId: string; onSignOut: () => void }) {
  const me = useDB((d) => d.employees.find((e) => e.id === meId)!)
  const dev = useDB((d) => d.devices.find((d) => d.id === deviceId)!)
  return (
    <div className="space-y-3">
      <div className="rounded-2xl border p-4 text-sm"><div className="font-semibold">This phone</div><div className="mt-1 text-muted-foreground">{dev.model} · {dev.os} · app {dev.appVersion}</div><div className="mt-2 flex gap-1.5"><Pill tone="ok">attested</Pill><Pill tone="ok">MDM</Pill><Pill tone="info">hardware key</Pill></div></div>
      <div className="rounded-2xl border p-4 text-sm"><div className="font-semibold">My identity</div><div className="mt-1 text-muted-foreground">{me.empId} · biometrics {me.biometricStatus}</div></div>
      <Button variant="outline" className="w-full justify-between" onClick={() => toast('Biometric unlock enabled', { description: 'Face ID required to show the pass' })}><span className="flex items-center gap-2"><KeyRound className="size-4" />App lock: Face ID</span><ChevronRight className="size-4" /></Button>
      <Button variant="outline" className="w-full justify-between text-danger" onClick={async () => { const r = await askReason({ title: 'Report this phone lost?', description: 'It stops working as a credential immediately.', confirmText: 'Report lost', destructive: true, reasonLabel: 'What happened?' }); if (r) { await run(() => markDeviceLost(deviceId, r), { success: 'Phone reported lost' }); onSignOut() } }}><span className="flex items-center gap-2"><AlertOctagon className="size-4" />Report phone lost</span><ChevronRight className="size-4" /></Button>
      <Button variant="ghost" className="w-full" onClick={() => { recordAudit({ action: 'APP_SIGN_OUT', entity: { type: 'device', id: deviceId, label: dev.model } }); onSignOut() }}><LogOut className="size-4" />Unbind this phone</Button>
    </div>
  )
}

function GateTab() {
  const held = useDB((d) => d.vehicleSessions.filter((v) => v.status === 'manual_review'))
  return (
    <div className="space-y-3">
      <div className="text-sm font-semibold">Vehicles held at the gate ({held.length})</div>
      {held.map((s) => (
        <div key={s.id} className="rounded-2xl border p-3">
          <div className="flex items-center justify-between"><span className="mono rounded border bg-white px-1.5 font-bold text-black">{s.plate}</span><span className="text-[11px] text-muted-foreground">{ago(s.at)}</span></div>
          <div className="mt-2 space-y-1">{s.occupants.map((o, i) => <div key={i}><div className="flex items-center justify-between text-xs"><span>{seatLabel(o.seat)}</span><StatusBadge status={o.status} /></div>{o.captureId && <PhoneCapture id={o.captureId} />}</div>)}</div>
          <div className="mt-1 text-xs text-warn">{s.reasons.join(' · ')}</div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Button size="sm" onClick={async () => { const r = await askReason({ title: `Approve ${s.plate}?`, confirmText: 'Approve', reasonLabel: 'How did you verify?' }); if (r) run(() => manualDecision(s.id, true, r), { success: `${s.plate} approved` }) }}><Check className="size-4" />Approve</Button>
            <Button size="sm" variant="outline" className="text-danger" onClick={async () => { const r = await askReason({ title: `Refuse ${s.plate}?`, confirmText: 'Refuse', destructive: true }); if (r) run(() => manualDecision(s.id, false, r), { success: `${s.plate} refused` }) }}><X className="size-4" />Refuse</Button>
          </div>
        </div>
      ))}
      {!held.length && <p className="py-8 text-center text-sm text-muted-foreground">No vehicles waiting.</p>}
      <Button variant="outline" className="w-full" onClick={() => openForm({ title: 'Raise incident', fields: [{ name: 't', label: 'What happened?', required: true }, { name: 's', label: 'Severity', type: 'select', required: true, options: ['critical', 'high', 'medium', 'low'].map((x) => ({ value: x, label: x })) }], initial: { s: 'medium' }, onSubmit: (v) => run(() => raiseIncident({ title: v.t, description: `Reported from officer handheld: ${v.t}`, type: 'other', severity: v.s, zoneId: 'zn-g-2', cameraId: null, personIds: [], source: 'Officer handheld' }), { success: (i) => `Incident #${i.number} raised` }) })}><Siren className="size-4" />Raise incident</Button>
    </div>
  )
}

function VerifyTab() {
  const employees = useDB((d) => d.employees.filter((e) => !e.deletedAt))
  const t = useDB((d) => d.settings.thresholds)
  const [claimed, setClaimed] = React.useState('emp-011')
  const [busy, setBusy] = React.useState(false)
  const [res, setRes] = React.useState<{ score: number; live: number; quality: number } | null>(null)
  const e = employees.find((x) => x.id === claimed)!
  const verify = () => {
    setBusy(true); setRes(null)
    setTimeout(() => {
      const roll = Math.random()
      const r = { score: e.biometricStatus !== 'enrolled' ? 0.3 : roll < 0.15 ? 0.6 + Math.random() * 0.15 : 0.86 + Math.random() * 0.13, live: 0.75 + Math.random() * 0.24, quality: roll > 0.9 ? 0.45 : 0.8 + Math.random() * 0.18 }
      setRes(r); setBusy(false)
      const outcome = r.quality < t.quality || r.live < t.liveness ? 'MANUAL_REVIEW' : r.score >= t.faceMatch ? 'MATCH' : 'NO_MATCH'
      recordAudit({ action: `FACE_VERIFY_${outcome}`, entity: { type: 'employee', id: e.id, label: e.name }, reason: `score ${(r.score * 100).toFixed(0)}% · liveness ${(r.live * 100).toFixed(0)}% · quality ${(r.quality * 100).toFixed(0)}%`, sensitive: true })
    }, 1300)
  }
  const verdict = !res ? null : res.quality < t.quality || res.live < t.liveness ? { tone: 'warn' as const, label: 'Unreliable capture — check ID manually' } : res.score >= t.faceMatch ? { tone: 'ok' as const, label: `Match · ${e.name}` } : { tone: 'danger' as const, label: 'No match — do not admit on face alone' }
  return (
    <div className="space-y-3">
      <div className="text-sm font-semibold">Face verification (1:1)</div>
      <Select value={claimed} onValueChange={(v) => { setClaimed(v); setRes(null) }}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent className="max-h-72">{employees.map((x) => <SelectItem key={x.id} value={x.id}>{x.name} · {x.empId}</SelectItem>)}</SelectContent></Select>
      <div className="relative grid aspect-[4/5] place-items-center overflow-hidden rounded-3xl bg-slate-900 text-white">{busy ? <Loader2 className="size-8 animate-spin" /> : <ScanFace className="size-14 opacity-60" />}<div className="absolute inset-[16%_20%] rounded-[45%] border-2 border-dashed border-white/50" /></div>
      <Button className="h-11 w-full" onClick={verify} disabled={busy}><ScanFace className="size-4" />Capture & verify</Button>
      {res && verdict && (
        <div className={cn('space-y-2 rounded-2xl p-4', verdict.tone === 'ok' ? 'bg-ok-bg' : verdict.tone === 'warn' ? 'bg-warn-bg' : 'bg-danger-bg')}>
          <div className={cn('font-semibold', verdict.tone === 'ok' ? 'text-ok' : verdict.tone === 'warn' ? 'text-warn' : 'text-danger')}>{verdict.label}</div>
          {([['Match', res.score, t.faceMatch], ['Liveness', res.live, t.liveness], ['Quality', res.quality, t.quality]] as const).map(([l, v, th]) => <div key={l} className="text-xs">{l} {Math.round(v * 100)}% (min {Math.round(th * 100)}%)<Meter value={v} tone={v >= th ? 'ok' : 'danger'} /></div>)}
          <p className="text-[11px] text-muted-foreground">A failed match never establishes wrongdoing on its own (BR-012).</p>
        </div>
      )}
    </div>
  )
}

/** The face the gate camera captured, fetched with this phone's token only when the officer asks (audited). */
function PhoneCapture({ id }: { id: string }) {
  const [url, setUrl] = React.useState<string | null>(null)
  const [state, setState] = React.useState<'idle' | 'loading' | 'gone'>('idle')
  React.useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  if (state === 'gone') return <div className="mt-1 text-[11px] text-muted-foreground">The captured face is no longer kept.</div>
  if (url) return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="Face captured at the gate" className="mt-1.5 size-24 rounded-lg border object-cover" />
  )
  return <button className="mt-1 text-[11px] font-medium text-primary" disabled={state === 'loading'} onClick={async () => {
    setState('loading')
    const r = await apiFetch(`/api/v1/biometrics/capture/${id}`).catch(() => null)
    if (!r || !r.ok) { setState('gone'); return }
    setUrl(URL.createObjectURL(await r.blob()))
  }}>{state === 'loading' ? 'Loading…' : 'Show captured face'}</button>
}
