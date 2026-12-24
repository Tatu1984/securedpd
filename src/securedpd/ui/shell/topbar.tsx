'use client'

import * as React from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useTheme } from 'next-themes'
import { Bell, Building2, Check, CheckCheck, Moon, Pause, Play, Plus, Search, Sun, Wand2, Siren, ShieldAlert, IdCard, KeyRound, Cog, Flame } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from '@/components/ui/command'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { NAV, canSee } from '../../nav/nav'
import { db, useDB, usePersona, useStore } from '../../data/store'
import { markNotificationRead } from '../../services/misc'
import { ago } from '../../lib/format'
import type { Notification } from '../../data/types'
import { toast } from 'sonner'
import { REGIONS, type Region } from '../../data/locale'
import { confirmDialog } from '../dialogs'

const KIND_ICON = { incident: Siren, security: ShieldAlert, visitor: IdCard, access: KeyRound, system: Cog, emergency: Flame }

export function useNotifications() {
  const persona = usePersona()
  return useDB((d) => d.notifications.filter((n) => !n.deletedAt && (n.forRoles === 'all' || n.forRoles.includes(persona.role))))
}

function title(path: string) {
  const all = NAV.flatMap((n) => [{ href: n.href, label: n.label }, ...(n.children ?? [])])
  const hit = all.filter((x) => path === x.href || path.startsWith(x.href + '/')).sort((a, b) => b.href.length - a.href.length)[0]
  return hit?.label ?? (path.startsWith('/profile') ? 'My profile' : 'SecuredPD')
}

export function Topbar({ onWalkthrough }: { onWalkthrough: () => void }) {
  const simAvailable = useStore((s) => s.simulationAvailable)
  const path = usePathname()
  const router = useRouter()
  const persona = usePersona()
  const { resolvedTheme, setTheme } = useTheme()
  const sim = useStore((s) => s.simulation)
  const setSim = useStore((s) => s.setSimulation)
  const [cmdOpen, setCmdOpen] = React.useState(false)
  const notifs = useNotifications()
  const unread = notifs.filter((n) => !n.read).length
  const settings = useDB((d) => d.settings)

  React.useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setCmdOpen((o) => !o) }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  const markRead = (n: Notification) => { if (!n.read) markNotificationRead([n.id]).then(undefined, () => {}) }

  return (
    <header className="flex items-center gap-3 px-1 py-1">
      <div className="min-w-0">
        <div className="text-[11px] font-medium text-muted-foreground">{settings.institution.shortName} · {persona.title}</div>
        <div className="truncate text-[15px] font-semibold tracking-[-0.01em]">{title(path)}</div>
      </div>

      <button onClick={() => setCmdOpen(true)} className="glass ml-auto hidden h-10 w-[320px] items-center gap-2 rounded-xl px-3 text-sm text-muted-foreground transition hover:text-foreground md:flex">
        <Search className="size-4" />Search people, plates, cameras…
        <kbd className="ml-auto rounded-md border px-1.5 text-[10.5px]">⌘K</kbd>
      </button>
      <Button variant="outline" size="icon" className="glass size-10 rounded-xl md:hidden" onClick={() => setCmdOpen(true)} aria-label="Search"><Search className="size-4" /></Button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" className="glass h-10 rounded-xl"><Building2 className="size-4" /><span className="hidden lg:inline">{settings.facilities[0]?.name}</span></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64 rounded-xl p-1.5">
          <DropdownMenuLabel className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">Facilities</DropdownMenuLabel>
          {settings.facilities.map((f, i) => (
            <DropdownMenuItem key={f.id} className="gap-2.5 rounded-lg" onSelect={() => toast(`Viewing ${f.name}`, { description: `${f.city} · ${f.buildings.length} buildings` })}>
              <Building2 className="size-4 opacity-70" /><span className="flex-1">{f.name}<span className="block text-xs text-muted-foreground">{f.city}</span></span>{i === 0 && <Check className="size-4 text-primary" />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem className="gap-2.5 rounded-lg" onSelect={() => router.push('/settings/facilities')}><Plus className="size-4 opacity-70" />Manage facilities</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {['cso', 'super_admin'].includes(persona.role) && <RegionSwitch />}

      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="outline" className={cn('glass h-10 rounded-xl', sim ? 'text-ok' : 'text-muted-foreground')} onClick={() => { setSim(!sim); toast(sim ? 'Live simulation paused' : 'Live simulation running', { description: sim ? 'Cameras and gates stop sending new events' : 'Cameras, gates and sign-ins send events every few seconds' }) }}>
            {sim ? <><span className="live-dot" /><span className="hidden xl:inline">Live</span><Pause className="size-3.5" /></> : <><Play className="size-3.5" /><span className="hidden xl:inline">Paused</span></>}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{sim ? 'Pause live simulation' : 'Resume live simulation'}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          {simAvailable && <Button variant="outline" className="glass h-10 rounded-xl" onClick={onWalkthrough}><Wand2 className="size-4" /><span className="hidden xl:inline">Walk-through</span></Button>}
        </TooltipTrigger>
        <TooltipContent>Run a guided scenario (biometrics, ALPR, incidents…)</TooltipContent>
      </Tooltip>

      <Popover>
        <PopoverTrigger asChild>
          <Button variant="outline" size="icon" className="glass relative size-10 rounded-xl" aria-label="Notifications">
            <Bell className="size-[18px]" />
            {unread > 0 && <span className="absolute -top-1 -right-1 grid min-w-5 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold text-white ring-2 ring-background">{unread}</span>}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[380px] rounded-2xl p-0">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <div className="font-semibold">Notifications</div>
            <Button variant="ghost" size="sm" disabled={!unread} onClick={async () => { await markNotificationRead(notifs.filter((n) => !n.read).map((n) => n.id)); toast.success('All notifications marked as read') }}><CheckCheck className="size-4" />Mark all read</Button>
          </div>
          <div className="max-h-[420px] overflow-y-auto scrollbar-thin">
            {notifs.length === 0 && <div className="p-8 text-center text-sm text-muted-foreground">You&apos;re all caught up</div>}
            {notifs.slice(0, 30).map((n) => {
              const Icon = KIND_ICON[n.kind]
              return (
                <button key={n.id} onClick={() => { markRead(n); router.push(n.href) }} className={cn('flex w-full gap-3 border-b px-4 py-3 text-left transition last:border-0 hover:bg-muted', !n.read && 'bg-accent/40')}>
                  <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg', n.kind === 'incident' || n.kind === 'emergency' ? 'bg-danger-bg text-danger' : n.kind === 'security' ? 'bg-warn-bg text-warn' : 'bg-info-bg text-info')}><Icon className="size-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-[13px] font-semibold">{n.title}{!n.read && <span className="size-1.5 rounded-full bg-primary" />}</span>
                    <span className="block truncate text-xs text-muted-foreground">{n.body}</span>
                    <span className="text-[11px] text-muted-foreground/80">{ago(n.createdAt)}</span>
                  </span>
                </button>
              )
            })}
          </div>
          <div className="border-t p-2"><Button variant="ghost" className="w-full" onClick={() => router.push('/profile?tab=notifications')}>Notification preferences</Button></div>
        </PopoverContent>
      </Popover>

      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="outline" size="icon" className="glass size-10 rounded-xl" onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')} aria-label="Toggle theme">
            {resolvedTheme === 'dark' ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>Switch to {resolvedTheme === 'dark' ? 'light' : 'dark'} mode</TooltipContent>
      </Tooltip>

      <CommandPalette open={cmdOpen} setOpen={setCmdOpen} onWalkthrough={onWalkthrough} />
    </header>
  )
}

function CommandPalette({ open, setOpen, onWalkthrough }: { open: boolean; setOpen: (o: boolean) => void; onWalkthrough: () => void }) {
  const router = useRouter()
  const persona = usePersona()
  const go = (href: string) => { setOpen(false); router.push(href) }
  const [q, setQ] = React.useState('')
  const results = React.useMemo(() => {
    if (q.trim().length < 2) return null
    const d = db()
    const s = q.toLowerCase()
    return {
      people: d.employees.filter((e) => !e.deletedAt && (e.name.toLowerCase().includes(s) || e.empId.toLowerCase().includes(s) || e.email.includes(s))).slice(0, 6),
      vehicles: d.vehicles.filter((v) => !v.deletedAt && v.plate.toLowerCase().replace(/\s/g, '').includes(s.replace(/\s/g, ''))).slice(0, 6),
      cameras: d.cameras.filter((c) => !c.deletedAt && c.name.toLowerCase().includes(s)).slice(0, 5),
      zones: d.zones.filter((z) => !z.deletedAt && (z.name.toLowerCase().includes(s) || z.code.toLowerCase().includes(s))).slice(0, 5),
      incidents: d.incidents.filter((i) => !i.deletedAt && (i.title.toLowerCase().includes(s) || String(i.number).includes(s))).slice(0, 5),
      visitors: d.visitors.filter((v) => !v.deletedAt && (v.name.toLowerCase().includes(s) || v.company.toLowerCase().includes(s))).slice(0, 5),
    }
  }, [q])
  return (
    <CommandDialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ('') }} title="Search SecuredPD" description="Search people, plates, cameras, zones, incidents and visitors">
      <CommandInput placeholder="Search people, plates, cameras, zones, incidents…" value={q} onValueChange={setQ} />
      <CommandList className="max-h-[440px]">
        <CommandEmpty>No results. Try a name, plate (WB02AB1234), camera or incident number.</CommandEmpty>
        {results && (
          <>
            {results.people.length > 0 && <CommandGroup heading="People">{results.people.map((e) => <CommandItem key={e.id} value={`p-${e.name}-${e.empId}`} onSelect={() => go(`/people/${e.id}`)}>{e.name}<span className="ml-auto text-xs text-muted-foreground">{e.empId} · {e.designation}</span></CommandItem>)}</CommandGroup>}
            {results.vehicles.length > 0 && <CommandGroup heading="Vehicles">{results.vehicles.map((v) => <CommandItem key={v.id} value={`v-${v.plate}`} onSelect={() => go(`/vehicles/register/${v.id}`)}><span className="mono">{v.plate}</span><span className="ml-auto text-xs text-muted-foreground">{v.make} {v.model}</span></CommandItem>)}</CommandGroup>}
            {results.cameras.length > 0 && <CommandGroup heading="Cameras">{results.cameras.map((c) => <CommandItem key={c.id} value={`c-${c.name}`} onSelect={() => go(`/cameras/${c.id}`)}>{c.name}<span className="ml-auto text-xs text-muted-foreground">{c.location}</span></CommandItem>)}</CommandGroup>}
            {results.zones.length > 0 && <CommandGroup heading="Zones">{results.zones.map((z) => <CommandItem key={z.id} value={`z-${z.name}-${z.code}`} onSelect={() => go(`/zones/${z.id}`)}>{z.name}<span className="ml-auto text-xs text-muted-foreground">{z.code}</span></CommandItem>)}</CommandGroup>}
            {results.incidents.length > 0 && <CommandGroup heading="Incidents">{results.incidents.map((i) => <CommandItem key={i.id} value={`i-${i.number}-${i.title}`} onSelect={() => go(`/incidents/${i.id}`)}>#{i.number} {i.title}</CommandItem>)}</CommandGroup>}
            {results.visitors.length > 0 && <CommandGroup heading="Visitors">{results.visitors.map((v) => <CommandItem key={v.id} value={`vi-${v.name}`} onSelect={() => go(`/visitors/people/${v.id}`)}>{v.name}<span className="ml-auto text-xs text-muted-foreground">{v.company}</span></CommandItem>)}</CommandGroup>}
            <CommandSeparator />
          </>
        )}
        <CommandGroup heading="Go to">
          {NAV.filter((n) => canSee(n, persona.role)).flatMap((n) => (n.children ?? [{ href: n.href, label: n.label }]).map((c) => ({ ...c, icon: n.icon, parent: n.label }))).map((c) => (
            <CommandItem key={c.href} value={`nav-${c.parent}-${c.label}`} onSelect={() => go(c.href)}><c.icon className="size-4" />{c.label}{c.label !== c.parent && <span className="ml-auto text-xs text-muted-foreground">{c.parent}</span>}</CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading="Actions">
          <CommandItem value="act-register-visitor" onSelect={() => go('/visitors?new=1')}>Register a visitor</CommandItem>
          <CommandItem value="act-add-person" onSelect={() => go('/people/new')}>Add a person</CommandItem>
          <CommandItem value="act-raise-incident" onSelect={() => go('/incidents?new=1')}>Raise an incident</CommandItem>
          <CommandItem value="act-start-evacuation" onSelect={() => go('/emergency?start=1')}>Start an evacuation</CommandItem>
          <CommandItem value="act-walkthrough" onSelect={() => { setOpen(false); onWalkthrough() }}>Open the guided walk-through</CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}

/** Demo region (India / United States): rebuilds the demo data in that region's names, formats, plates and time zone. */
function RegionSwitch() {
  const region = useStore((s) => (s.db?.settings?.region as Region | undefined) ?? s.region)
  const switchRegion = useStore((s) => s.switchRegion)
  const [busy, setBusy] = React.useState(false)
  const go = async (to: Region) => {
    if (to === region || busy) return
    const r = await confirmDialog({
      title: `Switch the demo to ${REGIONS[to].label}?`,
      description: `The demo data is rebuilt for ${REGIONS[to].label}: names, phone numbers, addresses, plates, time zone and formats, plus the gate demo people, faces and vehicles. It takes about 30 seconds. Everything done in the current demo (reviews, incidents, edits) is cleared.`,
      confirmText: `Switch to ${REGIONS[to].label}`,
    })
    if (!r.ok) return
    setBusy(true)
    const t = toast.loading(`Rebuilding the demo for ${REGIONS[to].label}…`)
    try {
      const out = await switchRegion(to)
      toast.success(`${REGIONS[to].label} demo ready`, { id: t, description: `${out.facesEnrolled} gate-demo faces enrolled${out.problems.length ? ` · ${out.problems[0]}` : ''}`, duration: out.problems.length ? 15000 : 4000 })
      setTimeout(() => location.reload(), out.problems.length ? 4000 : 800)
    } catch (e) {
      toast.error('Region not switched', { id: t, description: (e as Error).message })
      setBusy(false)
    }
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="glass h-10 rounded-xl" disabled={busy} data-no-terms>
          <span aria-hidden>{REGIONS[region].flag}</span><span className="hidden xl:inline">{region === 'US' ? 'United States' : 'India'}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60 rounded-xl" data-no-terms>
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Demo region</DropdownMenuLabel>
        {(Object.keys(REGIONS) as Region[]).map((k) => (
          <DropdownMenuItem key={k} className="gap-2.5 rounded-lg" onSelect={() => go(k)}>
            <span aria-hidden>{REGIONS[k].flag}</span>{REGIONS[k].label}{k === region && <Check className="ml-auto size-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
