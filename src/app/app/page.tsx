'use client'

import * as React from 'react'
import { QrCode, ShieldCheck, Send, IdCard, Bell, UserRound, Fingerprint, Loader2, DoorOpen, Check, X, Smartphone, LogOut, AlertOctagon, ScanFace, Car, Siren, Lock, KeyRound, ChevronRight, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp'
import { useStore, useDB, nowIso, patch, insert, recordAudit, uid } from '@/securedpd/data/store'
import { Splash } from '@/securedpd/ui/shell/console-shell'
import { QR, registerVisitDialog } from '@/securedpd/ui/visitor-actions'
import { Avatar, Pill, StatusBadge, Meter } from '@/securedpd/ui/kit'
import { DialogHost, askReason, run, openForm } from '@/securedpd/ui/dialogs'
import { evaluateAccess, effectivePermissions, submitAccessRequest, cancelAccessRequest } from '@/securedpd/services/access'
import { bindDevice, markDeviceLost } from '@/securedpd/services/people'
import { approveVisit } from '@/securedpd/services/ops'
import { manualDecision, seatLabel } from '@/securedpd/services/vehicles'
import { raiseIncident } from '@/securedpd/services/incidents'
import { ago, time } from '@/securedpd/lib/format'
import { cn } from '@/lib/utils'

type Tab = 'pass' | 'zones' | 'requests' | 'visitors' | 'inbox' | 'me' | 'gate' | 'verify'
const APP_KEY = 'securedpd-app'

function useAppState() {
  const [s, set] = React.useState<{ userId: string | null; deviceId: string | null; officer: boolean }>(() => { try { return JSON.parse(localStorage.getItem(APP_KEY) ?? 'null') ?? { userId: null, deviceId: null, officer: false } } catch { return { userId: null, deviceId: null, officer: false } } })
  const update = (p: Partial<typeof s>) => set((x) => { const n = { ...x, ...p }; localStorage.setItem(APP_KEY, JSON.stringify(n)); return n })
  return [s, update] as const
}

export default function EmployeeApp() {
  const hydrated = useStore((st) => st.hydrated)
  const db = useStore((st) => st.db)
  const [app, setApp] = useAppState()
  const [tab, setTab] = React.useState<Tab>('pass')
  if (!hydrated || !db) return <Splash />
  const me = db.employees.find((e) => e.id === app.userId)
  const device = db.devices.find((d) => d.id === app.deviceId)
  const bound = me && device && device.status === 'active'
  const isOfficer = me && ['security_officer', 'security_supervisor', 'cso'].includes(me.role)

  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_top,#fff4ec,#f6f5f2)] py-0 sm:py-8">
      <div className="mx-auto flex h-[100dvh] w-full max-w-[400px] flex-col overflow-hidden bg-background sm:h-[820px] sm:rounded-[44px] sm:border-[10px] sm:border-slate-900 sm:shadow-2xl">
        <div className="flex items-center justify-between px-5 pt-3 pb-1 text-[11px] font-semibold"><span>{time(nowIso())}</span><span className="h-5 w-24 rounded-full bg-slate-900 max-sm:hidden" /><span>5G · 92%</span></div>
        {!bound ? <BindScreen onBound={(userId, deviceId) => setApp({ userId, deviceId })} device={device} /> : (
          <>
            <div className="flex items-center gap-3 px-5 pt-2 pb-3">
              <Avatar name={me.name} hue={me.avatarHue} size={36} />
              <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{me.name}</div><div className="truncate text-xs text-muted-foreground">{me.designation}</div></div>
              {isOfficer && <button onClick={() => { setApp({ officer: !app.officer }); setTab(app.officer ? 'pass' : 'gate') }} className={cn('rounded-full px-2.5 py-1 text-[11px] font-semibold', app.officer ? 'bg-danger-bg text-danger' : 'bg-muted text-muted-foreground')}>{app.officer ? 'Officer mode' : 'Employee'}</button>}
            </div>
            <div className="flex-1 overflow-y-auto px-5 pb-4 scrollbar-thin">
              {tab === 'pass' && <PassTab meId={me.id} />}
              {tab === 'zones' && <ZonesTab meId={me.id} />}
              {tab === 'requests' && <RequestsTab meId={me.id} />}
              {tab === 'visitors' && <VisitorsTab meId={me.id} />}
              {tab === 'inbox' && <InboxTab />}
              {tab === 'me' && <MeTab meId={me.id} deviceId={device.id} onSignOut={() => setApp({ userId: null, deviceId: null, officer: false })} />}
              {tab === 'gate' && <GateTab />}
              {tab === 'verify' && <VerifyTab />}
            </div>
            <nav className="grid grid-cols-5 border-t bg-card-solid px-2 pt-2 pb-5">
              {(app.officer ? [['gate', Car, 'Gate'], ['verify', ScanFace, 'Verify'], ['pass', QrCode, 'Pass'], ['inbox', Bell, 'Inbox'], ['me', UserRound, 'Me']] : [['pass', QrCode, 'Pass'], ['zones', ShieldCheck, 'Zones'], ['visitors', IdCard, 'Visitors'], ['inbox', Bell, 'Inbox'], ['me', UserRound, 'Me']]).map(([id, I, l]) => {
                const Icon = I as typeof QrCode
                return <button key={id as string} onClick={() => setTab(id as Tab)} className={cn('flex flex-col items-center gap-0.5 text-[10.5px] font-medium', tab === id ? 'text-primary' : 'text-muted-foreground')}><Icon className="size-5" />{l as string}</button>
              })}
            </nav>
          </>
        )}
      </div>
      <DialogHost />
    </div>
  )
}

function BindScreen({ onBound, device }: { onBound: (u: string, d: string) => void; device?: { status: string } }) {
  const employees = useDB((d) => d.employees.filter((e) => !e.deletedAt && e.status === 'active'))
  const [who, setWho] = React.useState('emp-011')
  const [code, setCode] = React.useState('')
  const [stage, setStage] = React.useState<'idle' | 'attest' | 'done'>('idle')
  const bind = () => {
    setStage('attest')
    setTimeout(() => {
      const d = bindDevice(who, 'iPhone 15 Pro', 'iOS 18.2')
      setStage('done')
      toast.success('Phone bound', { description: 'Hardware key created · attestation passed · recorded in the audit trail' })
      setTimeout(() => onBound(who, d.id), 600)
    }, 1800)
  }
  return (
    <div className="flex flex-1 flex-col px-6 py-6">
      <div className="mx-auto grid size-16 place-items-center rounded-3xl brand-gradient text-white"><Smartphone className="size-8" /></div>
      <h1 className="mt-4 text-center text-xl font-semibold">Set up SecuredPD</h1>
      <p className="mt-1 text-center text-sm text-muted-foreground">This phone becomes your security credential for gates, doors and computers.</p>
      {device && device.status !== 'active' && <div className="mt-3 rounded-xl bg-danger-bg p-3 text-center text-sm text-danger">This phone was {device.status}. Bind it again with a new code.</div>}
      {stage === 'idle' ? (
        <div className="mt-6 space-y-4">
          <div className="space-y-1.5"><label className="text-sm font-medium">Who are you? (demo)</label><Select value={who} onValueChange={setWho}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent className="max-h-72">{employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.name} · {e.empId}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1.5"><label className="text-sm font-medium">One-time binding code</label><InputOTP maxLength={6} value={code} onChange={setCode}><InputOTPGroup className="w-full justify-between">{Array.from({ length: 6 }, (_, i) => <InputOTPSlot key={i} index={i} className="size-11 text-lg" />)}</InputOTPGroup></InputOTP><p className="text-xs text-muted-foreground">From your administrator (People › Issue binding code). Any 6 digits work in the demo.</p></div>
          <Button className="h-11 w-full" disabled={code.length !== 6} onClick={bind}><Fingerprint className="size-4" />Bind this phone</Button>
        </div>
      ) : (
        <div className="mt-10 flex flex-col items-center gap-3 text-center">
          {stage === 'attest' ? <Loader2 className="size-8 animate-spin text-primary" /> : <Check className="size-8 text-ok" />}
          <div className="font-semibold">{stage === 'attest' ? 'Creating hardware key & checking device integrity…' : 'Phone bound'}</div>
          <div className="text-xs text-muted-foreground">Secure Enclave key · App Attest · MDM compliance</div>
        </div>
      )}
    </div>
  )
}

function PassTab({ meId }: { meId: string }) {
  const zones = useDB((d) => d.zones.filter((z) => !z.deletedAt && z.classification !== 'private'))
  const aps = useDB((d) => d.accessPoints.filter((a) => !a.deletedAt))
  const [left, setLeft] = React.useState(30)
  const [token, setToken] = React.useState(() => uid('tok'))
  const [door, setDoor] = React.useState('ap-ta-fin-1')
  const [result, setResult] = React.useState<{ allow: boolean; reason: string; zone: string } | null>(null)
  React.useEffect(() => { const t = setInterval(() => setLeft((l) => { if (l <= 1) { setToken(uid('tok')); return 30 } return l - 1 }), 1000); return () => clearInterval(t) }, [])
  const tap = () => {
    const ap = aps.find((a) => a.id === door)!
    const z = zones.find((x) => x.id === ap.zoneId)
    const d = evaluateAccess(meId, ap.zoneId)
    recordAudit({ action: d.allow ? 'ACCESS_GRANTED' : 'ACCESS_DENIED', entity: { type: 'access_point', id: ap.id, label: ap.name }, reason: d.reason, result: d.allow ? 'success' : 'denied' })
    if (d.allow) {
      const p = useStore.getState().db!.presence.find((x) => x.personId === meId)
      if (p) patch('presence', p.id, { zoneId: ap.zoneId, at: nowIso(), confidence: 'confirmed', source: 'Access point' }, { type: 'presence', silent: true })
      else insert('presence', { id: uid('pr'), createdAt: nowIso(), updatedAt: nowIso(), personId: meId, visitId: null, zoneId: ap.zoneId, at: nowIso(), confidence: 'confirmed', source: 'Access point' }, { type: 'presence', label: 'Entered zone', action: 'PRESENCE' })
    }
    setResult({ allow: d.allow, reason: d.reason, zone: z?.name ?? '' })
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
  return <div className="space-y-2">{notifs.map((n) => <button key={n.id} onClick={() => patch('notifications', n.id, { read: true }, { type: 'notification', silent: true })} className={cn('w-full rounded-xl border p-3 text-left text-sm', !n.read && 'bg-accent/50')}><div className="flex justify-between"><b>{n.title}</b><span className="text-[11px] text-muted-foreground">{ago(n.createdAt)}</span></div><div className="text-xs text-muted-foreground">{n.body}</div></button>)}</div>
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
      <Button variant="ghost" className="w-full" onClick={() => { recordAudit({ action: 'APP_SIGN_OUT', entity: { type: 'device', id: deviceId, label: dev.model } }); onSignOut() }}><LogOut className="size-4" />Unbind & sign out (demo)</Button>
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
          <div className="mt-2 space-y-1">{s.occupants.map((o, i) => <div key={i} className="flex items-center justify-between text-xs"><span>{seatLabel(o.seat)}</span><StatusBadge status={o.status} /></div>)}</div>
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
