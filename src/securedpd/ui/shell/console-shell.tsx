'use client'

import * as React from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Loader2, ShieldOff } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { useStore, usePersona, useDB } from '../../data/store'
import { NAV, canSee, homeFor, isLivePath } from '../../nav/nav'
import { Sidebar } from './sidebar'
import { Topbar } from './topbar'
import { WalkthroughSheet } from './walkthrough'
import { DialogHost } from '../dialogs'
import { startSimulation } from '../../sim/engine'
import { requestBreakGlass } from '../../services/audit-admin'
import { toast } from 'sonner'
import { useTheme } from 'next-themes'

/** Loads the signed-in session and state from the server once per page load. */
export function useBootstrap() {
  React.useEffect(() => {
    if (!useStore.getState().hydrated) useStore.getState().bootstrap()
  }, [])
}

export function Splash() {
  return (
    <div className="grid min-h-screen place-items-center">
      <div className="flex flex-col items-center gap-3 text-muted-foreground">
        <Loader2 className="size-6 animate-spin" />
        <span className="text-sm">Loading SecuredPD…</span>
      </div>
    </div>
  )
}

export function ConsoleShell({ children }: { children: React.ReactNode }) {
  const hydrated = useStore((s) => s.hydrated)
  const signedIn = useStore((s) => s.signedIn)
  const hasDb = useStore((s) => !!s.db)
  const router = useRouter()
  const ipBlocked = useStore((s) => s.ipBlocked)
  const [walk, setWalk] = React.useState(false)
  useBootstrap()

  React.useEffect(() => { if (hydrated && !signedIn) router.replace(`/login?next=${encodeURIComponent(location.pathname)}`) }, [hydrated, signedIn, router])
  React.useEffect(() => { if (hydrated) startSimulation() }, [hydrated])

  if (hydrated && signedIn && ipBlocked) return <IpBlocked ip={ipBlocked} />
  if (!hydrated || !hasDb || !signedIn) return <Splash />
  return <Inner walk={walk} setWalk={setWalk}>{children}</Inner>
}

function Inner({ children, walk, setWalk }: { children: React.ReactNode; walk: boolean; setWalk: (o: boolean) => void }) {
  const path = usePathname()
  const persona = usePersona()
  const liveDark = useDB((d) => d.settings.appearance.liveScreensDark)
  const reduceMotion = useDB((d) => d.settings.appearance.reduceMotion)
  const live = isLivePath(path) && liveDark
  const item = NAV.find((n) => path === n.href || path.startsWith(n.href + '/'))
  const allowed = !item || canSee(item, persona.role) || path.startsWith('/visitors/')
  const { resolvedTheme } = useTheme()
  // Popovers, menus and dialogs render in portals on <html>; keep them in the same theme as the live screen.
  React.useEffect(() => {
    const el = document.documentElement
    if (live) el.classList.add('dark')
    else if (resolvedTheme !== 'dark') el.classList.remove('dark')
  }, [live, resolvedTheme])
  return (
    <div className={cn('relative flex h-screen gap-4 overflow-hidden p-4 text-foreground', live && 'dark', reduceMotion && 'reduce-motion')}>
      <div className="pointer-events-none fixed inset-0 bg-background" />
      <div className="aurora-bg" />
      <div className="grid-bg" />
      <Sidebar />
      <div className="relative z-10 flex min-w-0 flex-1 flex-col gap-3">
        <Topbar onWalkthrough={() => setWalk(true)} />
        <main className="-mr-2 flex-1 overflow-y-auto pr-2 pb-6 text-foreground scrollbar-thin">
          {allowed ? <React.Suspense fallback={<Splash />}>{children}</React.Suspense> : (
            <div className="grid h-full place-items-center">
              <div className="glass max-w-md rounded-2xl p-8 text-center">
                <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-danger-bg text-danger"><ShieldOff className="size-6" /></div>
                <h2 className="mt-4 text-lg font-semibold">You don&apos;t have access to {item?.label}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{persona.title} can&apos;t open this area. The attempt was not recorded as a change, but page access is governed by your role.</p>
                <Button asChild className="mt-5"><Link href={homeFor(persona.role)}>Go to my home screen</Link></Button>
              </div>
            </div>
          )}
        </main>
      </div>
      <WalkthroughSheet open={walk} onOpenChange={setWalk} />
      <DialogHost />
    </div>
  )
}

/** The console from a network outside the allowlist: the only way in is a break-glass request the CSO approves. */
function IpBlocked({ ip }: { ip: string }) {
  const me = usePersona()
  const signOut = useStore((s) => s.signOut)
  const [reason, setReason] = React.useState('')
  const [minutes, setMinutes] = React.useState(60)
  const [sent, setSent] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  // Once the CSO approves, the next check succeeds and the console loads.
  React.useEffect(() => {
    if (!sent) return
    const t = setInterval(() => { useStore.getState().refresh().catch(() => {}) }, 4000)
    return () => clearInterval(t)
  }, [sent])
  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await requestBreakGlass(reason, minutes)
      setSent(true)
      toast.success('Break-glass request sent', { description: 'The Chief Security Officer has been notified' })
    } catch (err) {
      toast.error('Could not send the request', { description: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid min-h-screen place-items-center bg-background p-6 text-foreground">
      <div className="glass w-full max-w-lg rounded-3xl p-8">
        <div className="grid size-12 place-items-center rounded-2xl bg-danger-bg text-danger"><ShieldOff className="size-6" /></div>
        <h1 className="mt-4 text-xl font-semibold">This network isn’t approved for the console</h1>
        <p className="mt-1 text-sm text-muted-foreground">You are signed in as {me.name}, but requests from <span className="font-mono">{ip}</span> are outside the IP allowlist. Connect from the campus network or VPN, or ask for temporary break-glass access. This attempt was recorded.</p>
        {sent ? (
          <div className="mt-6 flex items-center gap-3 rounded-xl border p-4 text-sm"><Loader2 className="size-4 animate-spin text-primary" />Waiting for the Chief Security Officer to approve… this page opens the console as soon as they do.</div>
        ) : (
          <form onSubmit={send} className="mt-6 space-y-3">
            <label className="block text-sm font-medium" htmlFor="bg-reason">Why do you need access from here?</label>
            <textarea id="bg-reason" value={reason} onChange={(e) => setReason(e.target.value)} required rows={3} className="w-full rounded-lg border bg-background p-2.5 text-sm" placeholder="e.g. Fire alarm at Tower B, I am off-site and need the muster list" />
            <label className="flex items-center gap-2 text-sm">For<select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} className="rounded-md border bg-background px-2 py-1">{[30, 60, 120, 240].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select>from this IP only</label>
            <Button type="submit" disabled={busy || !reason.trim()} className="w-full">Request break-glass access</Button>
          </form>
        )}
        <button className="mt-4 text-xs text-muted-foreground underline" onClick={() => signOut().then(() => { location.href = new URL('/login', location.origin).href })}>Sign out</button>
      </div>
    </div>
  )
}
