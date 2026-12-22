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
  const [walk, setWalk] = React.useState(false)
  useBootstrap()

  React.useEffect(() => { if (hydrated && !signedIn) router.replace(`/login?next=${encodeURIComponent(location.pathname)}`) }, [hydrated, signedIn, router])
  React.useEffect(() => { if (hydrated) startSimulation() }, [hydrated])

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
