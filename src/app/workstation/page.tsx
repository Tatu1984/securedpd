'use client'

import * as React from 'react'
import { localeString } from '@/securedpd/lib/format'
import { regionInfo } from '@/securedpd/data/locale'
import { useSearchParams } from 'next/navigation'
import { Smartphone, KeyRound, Lock, Loader2, X, Monitor, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useStore } from '@/securedpd/data/store'
import { Splash, useBootstrap } from '@/securedpd/ui/shell/console-shell'
import { QR } from '@/securedpd/ui/visitor-actions'
import { Avatar } from '@/securedpd/ui/kit'
import { createChallenge, denyChallenge, passwordSignIn, lockWorkstation } from '@/securedpd/services/ops'
import { ValidationError, PermissionError } from '@/securedpd/data/store'

export default function WorkstationPage() {
  return <React.Suspense fallback={<Splash />}><Sim /></React.Suspense>
}

function Sim() {
  const sp = useSearchParams()
  const hydrated = useStore((s) => s.hydrated)
  const db = useStore((s) => s.db)
  const [wsId, setWsId] = React.useState(sp.get('ws') ?? 'ws-002')
  const [mode, setMode] = React.useState<'lock' | 'phone' | 'password'>('lock')
  const [chId, setChId] = React.useState<string | null>(null)
  const [username, setUsername] = React.useState('')
  const [clock, setClock] = React.useState(new Date())
  React.useEffect(() => { const t = setInterval(() => setClock(new Date()), 1000); return () => clearInterval(t) }, [])
  const signedIn = useStore((s) => s.signedIn)
  useBootstrap()
  React.useEffect(() => { if (hydrated && !signedIn) location.href = new URL('/login?next=/workstation', location.origin).href }, [hydrated, signedIn])
  React.useEffect(() => { const t = setInterval(() => { const s = useStore.getState(); if (s.signedIn && !document.hidden) s.refresh().catch(() => {}) }, 20_000); return () => clearInterval(t) }, [])
  // When the phone approves, the workstation unlocks (its status turns in_use); say so once.
  const approvedCh = useStore((st) => (chId ? st.db?.challenges.find((c) => c.id === chId && c.status === 'approved') : undefined))
  const announced = React.useRef<string | null>(null)
  React.useEffect(() => {
    if (!approvedCh || announced.current === approvedCh.id) return
    announced.current = approvedCh.id
    toast.success('Signed in with phone approval', { description: 'Recorded with IP and device' })
  }, [approvedCh])
  if (!hydrated || !db) return <Splash />
  const ws = db.workstations.find((w) => w.id === wsId) ?? db.workstations[0]
  const ch = db.challenges.find((c) => c.id === chId)
  const user = db.employees.find((e) => e.id === ws.currentUserId)
  const target = ch?.targetId ? db.employees.find((e) => e.id === ch.targetId) : undefined

  // The user types who they are; the request goes to that person's bound phone only.
  const startPhone = async (e?: React.FormEvent) => {
    e?.preventDefault()
    const u = username.trim().toLowerCase()
    const emp = db.employees.find((x) => !x.deletedAt && (x.email.toLowerCase() === u || x.email.toLowerCase().split('@')[0] === u))
    if (!emp) { toast.error('Unknown username', { description: 'Use your work email or the part before @' }); return }
    try { const c = await createChallenge(ws.id, emp.id); setChId(c.id); setMode('phone') } catch (err) { toast.error('Could not start sign-in', { description: (err as Error).message }) }
  }

  return (
    <div className="dark relative min-h-screen overflow-hidden bg-[radial-gradient(ellipse_at_top,#1e293b,#05070d)] text-white">
      <div className="absolute top-4 left-4 z-10 flex items-center gap-2 rounded-xl bg-black/40 p-2 backdrop-blur">
        <Monitor className="size-4 opacity-70" />
        <Select value={ws.id} onValueChange={(v) => { setWsId(v); setMode('lock'); setChId(null) }}>
          <SelectTrigger className="h-8 w-56 border-white/10 bg-transparent text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>{db.workstations.filter((w) => !w.deletedAt).map((w) => <SelectItem key={w.id} value={w.id}>{w.name} · {w.status.replace('_', ' ')}</SelectItem>)}</SelectContent>
        </Select>
        <span className="text-[11px] text-white/60">Simulator · {ws.policy === 'mobile_required' || db.settings.security.mobileRequiredForWorkstations ? 'phone required' : 'password allowed'}</span>
      </div>

      <div className="grid min-h-screen lg:grid-cols-[1fr_380px]">
        <div className="flex flex-col items-center justify-center p-8">
          <div className="text-7xl font-light tracking-tight" suppressHydrationWarning>{localeString(clock, { hour: 'numeric', minute: '2-digit', hour12: regionInfo().hour12, year: undefined })}</div>
          <div className="mt-1 text-white/70" suppressHydrationWarning>{clock.toLocaleDateString(regionInfo().locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: regionInfo().tz })}</div>

          {ws.status === 'in_use' && user ? (
            <div className="mt-12 flex flex-col items-center gap-3">
              <Avatar name={user.name} size={84} />
              <div className="text-xl font-semibold">{user.name}</div>
              <div className="flex items-center gap-1.5 text-sm text-emerald-300"><ShieldCheck className="size-4" />Signed in with phone approval</div>
              <Button variant="outline" className="mt-2 border-white/20 bg-white/5" onClick={async () => { await lockWorkstation(ws.id, 'Locked by user'); setMode('lock'); setChId(null); setUsername(''); toast('Workstation locked', { description: 'Session ended and recorded' }) }}><Lock className="size-4" />Lock</Button>
            </div>
          ) : mode === 'lock' ? (
            <div className="mt-12 flex flex-col items-center gap-4">
              <div className="grid size-20 place-items-center rounded-full bg-white/10"><Lock className="size-8" /></div>
              <div className="text-lg">{ws.name}</div>
              <form onSubmit={startPhone} className="flex w-80 flex-col gap-2">
                <Input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Username (e.g. sudipto.mitra)" className="border-white/20 bg-white/10" aria-label="Username" />
                <div className="flex gap-2">
                  <Button type="submit" size="lg" className="flex-1" disabled={!username.trim()}><Smartphone className="size-4" />Sign in with my phone</Button>
                  <Button type="button" size="lg" variant="outline" className="border-white/20 bg-white/5" onClick={() => setMode('password')}><KeyRound className="size-4" />Password</Button>
                </div>
              </form>
            </div>
          ) : mode === 'password' ? (
            <form className="mt-12 flex w-80 flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); try { await passwordSignIn(ws.id); toast.success('Signed in with password (exception workstation)') } catch (err) { toast.error(err instanceof PermissionError || err instanceof ValidationError ? 'Password sign-in blocked' : 'Error', { description: (err as Error).message }) } }}>
              <Input placeholder="Username" defaultValue="vikram.sen" className="border-white/20 bg-white/10" />
              <Input type="password" placeholder="Password" defaultValue="••••••••" className="border-white/20 bg-white/10" />
              <Button type="submit">Sign in</Button>
              <button type="button" className="text-sm text-white/60 hover:text-white" onClick={() => setMode('lock')}>Back</button>
            </form>
          ) : (
            <div className="mt-10 flex flex-col items-center gap-3">
              <QR value={`securedpd://approve/${chId}`} size={170} />
              <div className="flex items-center gap-2 text-sm text-white/80">{ch?.status === 'pending' ? <><Loader2 className="size-4 animate-spin" />Waiting for {target?.name.split(' ')[0] ?? 'you'} to approve on their phone…</> : ch?.status === 'denied' ? <><X className="size-4 text-rose-300" />Denied on the phone</> : null}</div>
              <button className="text-sm text-white/60 hover:text-white" onClick={async () => { if (chId && ch?.status === 'pending') await denyChallenge(chId); setMode('lock') }}>Cancel</button>
            </div>
          )}
        </div>

        <aside className="flex flex-col items-center justify-center border-l border-white/10 bg-black/30 p-4">
          <div className="mb-2 text-xs tracking-wider text-white/50 uppercase">The employee&apos;s phone</div>
          <p className="mb-3 max-w-[300px] text-center text-[11px] text-white/50">This is the real SecuredPD app, bound in this browser. Approvals come only from the phone bound to the username typed.</p>
          <div className="h-[690px] w-[340px] overflow-hidden rounded-[36px]">
            <iframe title="SecuredPD phone app" src="/app" className="origin-top-left border-0" style={{ width: 420, height: 862, transform: 'scale(0.8)' }} />
          </div>
        </aside>
      </div>
    </div>
  )
}
