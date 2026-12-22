'use client'

import * as React from 'react'
import { useSearchParams } from 'next/navigation'
import { Smartphone, KeyRound, Lock, Loader2, Fingerprint, Check, X, Monitor, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useStore } from '@/securedpd/data/store'
import { Splash, useBootstrap } from '@/securedpd/ui/shell/console-shell'
import { setAppUser } from '@/securedpd/data/action'
import { QR } from '@/securedpd/ui/visitor-actions'
import { Avatar } from '@/securedpd/ui/kit'
import { createChallenge, approveChallenge, denyChallenge, passwordSignIn, lockWorkstation } from '@/securedpd/services/ops'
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
  const [who, setWho] = React.useState('emp-011')
  const [clock, setClock] = React.useState(new Date())
  const [approving, setApproving] = React.useState(false)
  React.useEffect(() => { const t = setInterval(() => setClock(new Date()), 1000); return () => clearInterval(t) }, [])
  const signedIn = useStore((s) => s.signedIn)
  useBootstrap()
  React.useEffect(() => { if (hydrated && !signedIn) location.href = '/login?next=/workstation' }, [hydrated, signedIn])
  React.useEffect(() => { setAppUser(who) }, [who])
  React.useEffect(() => { const t = setInterval(() => { const s = useStore.getState(); if (s.signedIn && !document.hidden) s.refresh().catch(() => {}) }, 2000); return () => clearInterval(t) }, [])
  if (!hydrated || !db) return <Splash />
  const ws = db.workstations.find((w) => w.id === wsId) ?? db.workstations[0]
  const ch = db.challenges.find((c) => c.id === chId)
  const user = db.employees.find((e) => e.id === ws.currentUserId)
  const approver = db.employees.find((e) => e.id === who)

  const startPhone = async () => { try { const c = await createChallenge(ws.id); setChId(c.id); setMode('phone') } catch (e) { toast.error('Could not start sign-in', { description: (e as Error).message }) } }
  const approve = () => {
    setApproving(true)
    setTimeout(async () => {
      try { await approveChallenge(chId!, who); toast.success(`Signed in as ${approver?.name}`, { description: `${ws.name} · approved on phone · recorded with IP and device` }); setMode('lock') } catch (e) { toast.error('Approval failed', { description: (e as Error).message }) }
      setApproving(false)
    }, 1200)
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
          <div className="text-7xl font-light tracking-tight">{clock.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })}</div>
          <div className="mt-1 text-white/70">{clock.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</div>

          {ws.status === 'in_use' && user ? (
            <div className="mt-12 flex flex-col items-center gap-3">
              <Avatar name={user.name} size={84} />
              <div className="text-xl font-semibold">{user.name}</div>
              <div className="flex items-center gap-1.5 text-sm text-emerald-300"><ShieldCheck className="size-4" />Signed in with phone approval</div>
              <Button variant="outline" className="mt-2 border-white/20 bg-white/5" onClick={async () => { await lockWorkstation(ws.id, 'Locked by user'); toast('Workstation locked', { description: 'Session ended and recorded' }) }}><Lock className="size-4" />Lock</Button>
            </div>
          ) : mode === 'lock' ? (
            <div className="mt-12 flex flex-col items-center gap-4">
              <div className="grid size-20 place-items-center rounded-full bg-white/10"><Lock className="size-8" /></div>
              <div className="text-lg">{ws.name}</div>
              <div className="flex gap-2">
                <Button size="lg" onClick={startPhone}><Smartphone className="size-4" />Sign in with my phone</Button>
                <Button size="lg" variant="outline" className="border-white/20 bg-white/5" onClick={() => setMode('password')}><KeyRound className="size-4" />Password</Button>
              </div>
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
              <div className="flex items-center gap-2 text-sm text-white/80">{ch?.status === 'pending' ? <><Loader2 className="size-4 animate-spin" />Waiting for approval on your phone…</> : ch?.status === 'denied' ? <><X className="size-4 text-rose-300" />Denied on the phone</> : null}</div>
              <button className="text-sm text-white/60 hover:text-white" onClick={async () => { if (chId && ch?.status === 'pending') await denyChallenge(chId); setMode('lock') }}>Cancel</button>
            </div>
          )}
        </div>

        <aside className="flex flex-col items-center justify-center border-l border-white/10 bg-black/30 p-6">
          <div className="mb-3 text-xs tracking-wider text-white/50 uppercase">Employee&apos;s phone (simulated)</div>
          <div className="w-[260px] rounded-[38px] border-[6px] border-slate-700 bg-slate-950 p-4 shadow-2xl">
            <div className="mx-auto mb-4 h-1.5 w-16 rounded-full bg-slate-700" />
            <div className="mb-3 text-xs text-white/60">SecuredPD</div>
            <Select value={who} onValueChange={setWho}>
              <SelectTrigger className="mb-3 h-8 border-white/10 bg-white/5 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent className="max-h-64">{db.employees.filter((e) => !e.deletedAt).slice(0, 60).map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent>
            </Select>
            {mode === 'phone' && ch?.status === 'pending' ? (
              <div className="rounded-2xl bg-white/5 p-4 text-center">
                <Monitor className="mx-auto size-7 text-violet-300" />
                <div className="mt-2 text-sm font-semibold">Sign in to {ws.name}?</div>
                <div className="mt-1 text-[11px] text-white/60">{ws.hostname}<br />{ws.location}</div>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <Button size="sm" variant="outline" className="border-white/20 bg-transparent" onClick={async () => { await denyChallenge(chId!); toast('Sign-in denied on phone') }}>Deny</Button>
                  <Button size="sm" onClick={approve} disabled={approving}>{approving ? <Loader2 className="size-4 animate-spin" /> : <Fingerprint className="size-4" />}Approve</Button>
                </div>
                <div className="mt-2 text-[10px] text-white/50">Face ID / fingerprint required</div>
              </div>
            ) : (
              <div className="rounded-2xl bg-white/5 p-6 text-center text-xs text-white/60"><Check className="mx-auto mb-2 size-6 text-emerald-300" />No pending sign-in requests</div>
            )}
          </div>
        </aside>
      </div>
    </div>
  )
}
