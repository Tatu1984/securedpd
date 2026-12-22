'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, Fingerprint, KeyRound, Loader2, Mail, ShieldCheck, Smartphone } from 'lucide-react'
import { toast } from 'sonner'
import Aurora from '@/components/reactbits/Aurora'
import ShinyText from '@/components/reactbits/ShinyText'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useStore, ROLE_LABEL } from '@/securedpd/data/store'
import { homeFor } from '@/securedpd/nav/nav'
import { Avatar } from '@/securedpd/ui/kit'
import { DialogHost, openCustom } from '@/securedpd/ui/dialogs'
import { Splash, useBootstrap } from '@/securedpd/ui/shell/console-shell'
import { DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Brand } from '@/securedpd/ui/shell/sidebar'
import { cn } from '@/lib/utils'

export default function LoginPage() {
  const hydrated = useStore((s) => s.hydrated)
  const personas = useStore((s) => s.personas)
  const demoLogin = useStore((s) => s.demoLogin)
  const signIn = useStore((s) => s.signIn)
  const signedInWithPhone = useStore((s) => s.signedInWithPhone)
  const router = useRouter()
  const [selected, setSelected] = React.useState('p-cso')
  const [email, setEmail] = React.useState('')
  const [stage, setStage] = React.useState<'idle' | 'approve' | 'done'>('idle')
  const [pending, setPending] = React.useState<{ id: string; key: string; number: number; expiresAt: number } | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [left, setLeft] = React.useState(0)
  useBootstrap()
  React.useEffect(() => { if (new URLSearchParams(location.search).get('ended')) toast.error('Your session was ended', { description: 'An administrator signed you out, or the session expired. Sign in again.' }) }, [])

  const goHome = React.useCallback((role: Parameters<typeof homeFor>[0]) => {
    const next = new URLSearchParams(location.search).get('next')
    router.push(next && next.startsWith('/') && !next.startsWith('//') ? next : homeFor(role))
  }, [router])

  // Wait for the phone: poll the request with the key only this browser holds.
  React.useEffect(() => {
    if (!pending) return
    let stop = false
    const t = setInterval(async () => {
      setLeft(Math.max(0, Math.round((pending.expiresAt - Date.now()) / 1000)))
      const r = await fetch(`/api/v1/auth/status?id=${encodeURIComponent(pending.id)}&key=${encodeURIComponent(pending.key)}`).then((x) => x.json()).catch(() => null)
      if (stop || !r) return
      if (r.status === 'approved') {
        stop = true; clearInterval(t)
        setStage('done')
        try {
          const me = await signedInWithPhone()
          toast.success(`Welcome, ${me.name.split(' ')[0]}`, { description: 'Approved on your phone · IP and device recorded in the audit trail' })
          goHome(me.role)
        } catch (e) { setStage('idle'); setPending(null); setError((e as Error).message) }
      } else if (r.status === 'denied' || r.status === 'expired') {
        stop = true; clearInterval(t)
        setStage('idle'); setPending(null)
        setError(r.status === 'denied' ? (r.reason ?? 'The sign-in was denied on the phone') : 'The request expired. Try again.')
      }
    }, 1500)
    return () => { stop = true; clearInterval(t) }
  }, [pending, signedInWithPhone, goHome])

  if (!hydrated) return <Splash />
  const p = personas.find((x) => x.id === selected) ?? personas[0]

  const go = (id: string) => {
    const persona = personas.find((x) => x.id === id)!
    setStage('approve'); setPending(null)
    setTimeout(async () => {
      try {
        await signIn(id)
      } catch (e) {
        setStage('idle')
        toast.error('Sign-in failed', { description: (e as Error).message })
        return
      }
      setStage('done')
      toast.success(`Welcome, ${persona.name.split(' ')[0]}`, { description: 'Demo sign-in · your real IP address and device were recorded in the audit trail' })
      goHome(persona.role)
    }, 600)
  }

  const emailSignIn = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    const r = await fetch('/api/v1/auth/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim() }) })
    const body = await r.json().catch(() => ({}))
    if (!r.ok) { setError(body.error ?? 'Sign-in failed'); return }
    setPending({ id: body.id, key: body.key, number: body.number, expiresAt: Date.now() + body.expiresIn * 1000 })
    setLeft(body.expiresIn)
    setStage('approve')
  }

  return (
    <div className="dark relative min-h-screen overflow-hidden bg-[#05070d] text-foreground">
      <div className="absolute inset-0 opacity-70"><Aurora colorStops={['#7c5cff', '#22d3ee', '#f58232']} amplitude={1.1} blend={0.6} speed={0.6} /></div>
      <div className="grid-bg" />
      <div className="relative z-10 mx-auto grid min-h-screen max-w-6xl items-center gap-10 px-6 py-10 lg:grid-cols-[1.1fr_1fr]">
        <div>
          <Brand />
          <h1 className="mt-6 text-4xl font-semibold tracking-[-0.03em] text-white md:text-5xl">
            <ShinyText text="Integrated Institutional Security" speed={3} color="#e2e8f0" shineColor="#c4b5fd" />
          </h1>
          <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-slate-300">One platform for identity, biometrics, vehicles, zones, CCTV, visitors, emergencies and complete user accountability — who did what, where, from which device.</p>
          <div className="mt-8 grid max-w-lg grid-cols-3 gap-3 text-xs text-slate-300">
            {[[ShieldCheck, 'Device-bound credentials'], [Fingerprint, 'Face + liveness'], [KeyRound, 'Tamper-evident audit']].map(([I, t], k) => {
              const Icon = I as typeof ShieldCheck
              return <div key={k} className="glass rounded-xl p-3"><Icon className="mb-2 size-4 text-violet-300" />{t as string}</div>
            })}
          </div>
        </div>

        <div className="glass rounded-3xl p-6 md:p-7">
          {stage === 'approve' ? (
            <div className="flex flex-col items-center py-10 text-center">
              <div className="relative grid size-20 place-items-center rounded-3xl bg-violet-500/15 text-violet-300"><Smartphone className="size-9" /><span className="absolute -right-1 -bottom-1 grid size-7 place-items-center rounded-full bg-[#05070d]"><Loader2 className="size-4 animate-spin text-emerald-300" /></span></div>
              <div className="mt-5 text-lg font-semibold">Approve on your phone</div>
              {pending ? (
                <>
                  <p className="mt-1 max-w-xs text-sm text-muted-foreground">Open SecuredPD on your bound phone and tap this number:</p>
                  <div className="mt-4 font-mono text-6xl font-semibold tracking-tight text-white">{pending.number}</div>
                  <div className="mt-4 text-xs text-muted-foreground">Expires in {left}s</div>
                  <button className="mt-3 text-xs text-muted-foreground underline hover:text-foreground" onClick={() => { setPending(null); setStage('idle') }}>Cancel</button>
                </>
              ) : (
                <p className="mt-1 max-w-xs text-sm text-muted-foreground">Signing in as {p?.name}…</p>
              )}
            </div>
          ) : (
            <>
              <div className="text-xl font-semibold">Sign in</div>
              <p className="mt-1 text-sm text-muted-foreground">No passwords: enter your work email and approve on your bound phone.</p>
              <form onSubmit={emailSignIn} className="mt-5 space-y-2">
                <Label htmlFor="email">Work email</Label>
                <div className="flex gap-2">
                  <div className="relative flex-1"><Mail className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" /><Input id="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@hqcampus.in" className="h-10 pl-9" /></div>
                  <Button type="submit" className="h-10" disabled={!email.trim()}>Continue<ArrowRight className="size-4" /></Button>
                </div>
                {error && <div className="rounded-lg border border-rose-400/30 bg-rose-500/10 p-2.5 text-sm text-rose-200">{error}</div>}
              </form>
              {demoLogin && personas.length > 0 && p && (
                <>
              <div className="my-5 flex items-center gap-3 text-[11px] tracking-wider text-muted-foreground uppercase"><span className="h-px flex-1 bg-border" />or choose a demo persona<span className="h-px flex-1 bg-border" /></div>
              <div className="grid max-h-[300px] gap-1.5 overflow-y-auto pr-1 scrollbar-thin sm:grid-cols-2">
                {personas.map((x) => (
                  <button key={x.id} onClick={() => setSelected(x.id)} onDoubleClick={() => go(x.id)} className={cn('flex items-center gap-2.5 rounded-xl border p-2 text-left transition', selected === x.id ? 'border-violet-400/60 bg-violet-500/15' : 'border-transparent hover:bg-white/5')}>
                    <Avatar name={x.name} size={30} />
                    <span className="min-w-0"><span className="block truncate text-[13px] font-semibold">{x.name}</span><span className="block truncate text-[11px] text-muted-foreground">{ROLE_LABEL[x.role]}</span></span>
                  </button>
                ))}
              </div>
              <Button className="mt-4 h-11 w-full text-[15px]" onClick={() => go(selected)}><Fingerprint className="size-4" />Sign in as {p.name}</Button>
                </>
              )}
              <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                <button className="hover:text-foreground" onClick={() => openCustom((close) => (
                  <DialogContent>
                    <DialogHeader><DialogTitle>Can&apos;t sign in?</DialogTitle><DialogDescription>SecuredPD has no passwords to reset. If your phone is lost or replaced, your administrator issues a new one-time binding code.</DialogDescription></DialogHeader>
                    <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground"><li>Report the lost phone to Security (it is revoked immediately).</li><li>Ask an Institutional Administrator for a binding code.</li><li>Install the SecuredPD app on the new phone and enter the code.</li></ol>
                    <DialogFooter><Button onClick={() => { toast.success('Help request sent to Security', { description: 'The desk will contact you shortly' }); close() }}>Contact Security desk</Button></DialogFooter>
                  </DialogContent>
                ))}>Lost your phone?</button>
                <a href="/app" className="hover:text-foreground">Set up the phone app →</a>
              </div>
            </>
          )}
        </div>
      </div>
      <DialogHost />
    </div>
  )
}
