'use client'

import * as React from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { ChevronDown, ChevronsLeft, ChevronsRight, LogOut, RotateCcw, UserRound, Smartphone, Monitor, Repeat } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { NAV, canSee, homeFor } from '../../nav/nav'
import { ROLE_LABEL, useStore, usePersona, useDB } from '../../data/store'
import { Avatar } from '../kit'
import { confirmDialog } from '../dialogs'
import { toast } from 'sonner'

export function Brand({ collapsed }: { collapsed?: boolean }) {
  return (
    <div className="flex items-center gap-2.5 px-2 pb-4">
      <div className="grid size-9 shrink-0 place-items-center rounded-xl shadow-[0_6px_20px_rgba(245,130,50,.35)]" style={{ background: 'conic-gradient(from 210deg,#f58232,#ff4d8d,#7c5cff,#22d3ee,#f58232)' }}>
        <div className="size-3.5 rounded-[4px] bg-background" />
      </div>
      {!collapsed && (
        <div className="leading-tight">
          <div className="text-[15.5px] font-semibold tracking-[-0.02em]">SecuredPD</div>
          <div className="text-[11px] font-medium text-muted-foreground">Infinititech</div>
        </div>
      )}
    </div>
  )
}

export function Sidebar() {
  const path = usePathname()
  const router = useRouter()
  const persona = usePersona()
  const personas = useStore((s) => s.personas)
  const signIn = useStore((s) => s.signIn)
  const signOut = useStore((s) => s.signOut)
  const resetDemo = useStore((s) => s.resetDemo)
  const [collapsed, setCollapsed] = React.useState(false)
  const openIncidents = useDB((d) => d.incidents.filter((i) => !i.deletedAt && ['open', 'acknowledged', 'investigating'].includes(i.status)).length)
  const pendingVisits = useDB((d) => d.visits.filter((v) => !v.deletedAt && v.status === 'pending').length)
  const reviewVehicles = useDB((d) => d.vehicleSessions.filter((v) => v.status === 'manual_review').length)
  const pendingRequests = useDB((d) => d.accessRequests.filter((v) => v.status === 'pending').length)
  const openRisks = useDB((d) => d.risks.filter((v) => v.status === 'open').length)
  const badges: Record<string, number> = { '/incidents': openIncidents, '/visitors': pendingVisits, '/vehicles': reviewVehicles, '/zones': pendingRequests, '/audit': openRisks }
  const items = NAV.filter((n) => canSee(n, persona.role))
  const groups = ['Operations', 'Governance'] as const

  const switchTo = async (id: string) => {
    const p = personas.find((x) => x.id === id)!
    try { await signIn(id) } catch (e) { toast.error('Could not switch persona', { description: (e as Error).message }); return }
    toast.success(`Signed in as ${p.name}`, { description: `${p.title} · ${p.ip} · ${p.device.label}` })
    router.push(homeFor(p.role))
  }

  return (
    <aside className={cn('glass relative z-20 flex shrink-0 flex-col rounded-2xl p-3 transition-[width] duration-200', collapsed ? 'w-[72px]' : 'w-[248px]')}>
      <Brand collapsed={collapsed} />
      <nav className="-mx-1 flex-1 space-y-0.5 overflow-y-auto px-1 scrollbar-thin">
        {groups.map((g) => {
          const list = items.filter((i) => i.group === g)
          if (!list.length) return null
          return (
            <div key={g}>
              {!collapsed && <div className="px-2.5 pt-3 pb-1.5 text-[10.5px] font-semibold tracking-[0.09em] text-muted-foreground/70 uppercase">{g}</div>}
              {list.map((n) => {
                const active = path === n.href || path.startsWith(n.href + '/')
                const badge = badges[n.href]
                const link = (
                  <Link
                    href={n.href}
                    className={cn('group flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13.5px] font-medium text-sidebar-foreground transition', active ? 'bg-sidebar-accent text-foreground ring-1 ring-primary/25' : 'hover:bg-muted', collapsed && 'justify-center px-0')}
                  >
                    <n.icon className={cn('size-[18px] shrink-0', active ? 'text-primary' : 'opacity-75')} />
                    {!collapsed && <span className="flex-1 truncate">{n.label}</span>}
                    {!collapsed && n.live && <span className="live-dot scale-75" />}
                    {!!badge && !collapsed && <span className="rounded-full bg-danger-bg px-1.5 text-[10.5px] font-semibold text-danger">{badge}</span>}
                  </Link>
                )
                return (
                  <div key={n.href}>
                    {collapsed ? <Tooltip><TooltipTrigger asChild>{link}</TooltipTrigger><TooltipContent side="right">{n.label}{badge ? ` · ${badge}` : ''}</TooltipContent></Tooltip> : link}
                    {!collapsed && active && n.children && (
                      <div className="my-1 ml-[21px] space-y-0.5 border-l pl-3">
                        {n.children.map((c) => (
                          <Link key={c.href} href={c.href} className={cn('block rounded-lg px-2 py-1.5 text-[12.5px] text-muted-foreground transition hover:text-foreground', path === c.href && 'bg-muted font-medium text-foreground')}>
                            {c.label}
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )
        })}
        {!collapsed && (
          <div>
            <div className="px-2.5 pt-3 pb-1.5 text-[10.5px] font-semibold tracking-[0.09em] text-muted-foreground/70 uppercase">Apps</div>
            <Link href="/app" target="_blank" className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13.5px] font-medium text-sidebar-foreground hover:bg-muted"><Smartphone className="size-[18px] opacity-75" />Employee app</Link>
            <Link href="/workstation" target="_blank" className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13.5px] font-medium text-sidebar-foreground hover:bg-muted"><Monitor className="size-[18px] opacity-75" />Workstation sign-in</Link>
          </div>
        )}
      </nav>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className={cn('mt-2 flex items-center gap-2.5 rounded-xl bg-muted/70 p-2 text-left transition hover:bg-muted', collapsed && 'justify-center')}>
            <Avatar name={persona.name} size={32} />
            {!collapsed && (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold">{persona.name}</span>
                <span className="block truncate text-[11px] text-muted-foreground">{persona.title}</span>
              </span>
            )}
            {!collapsed && <ChevronDown className="size-4 text-muted-foreground" />}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-72 rounded-xl p-1.5">
          <DropdownMenuLabel className="font-normal">
            <div className="text-sm font-semibold">{persona.name}</div>
            <div className="text-xs text-muted-foreground">{ROLE_LABEL[persona.role]}</div>
            <div className="mono mt-1 text-[11px] text-muted-foreground">{persona.ip} · {persona.device.label}</div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => router.push('/profile')} className="gap-2.5 rounded-lg"><UserRound className="size-4 opacity-70" />My profile & sessions</DropdownMenuItem>
          {personas.length > 0 && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger className="gap-2.5 rounded-lg"><Repeat className="size-4 opacity-70" />Switch persona</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-72 rounded-xl p-1.5">
              {personas.map((p) => (
                <DropdownMenuItem key={p.id} onSelect={() => switchTo(p.id)} className="gap-2.5 rounded-lg" disabled={p.id === persona.id}>
                  <Avatar name={p.name} size={24} />
                  <span className="min-w-0"><span className="block truncate text-[13px]">{p.name}</span><span className="block truncate text-[11px] text-muted-foreground">{p.title}</span></span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          )}
          <DropdownMenuItem
            className="gap-2.5 rounded-lg"
            onSelect={async () => {
              const r = await confirmDialog({ title: 'Reset demo data?', description: 'The Neon database is wiped and re-seeded: all records, edits, deletions and the audit trail are replaced with the original demo data. Only the Super Administrator or CSO can do this.', confirmText: 'Reset data', destructive: true })
              if (r.ok) { try { await resetDemo(); toast.success('Demo data reset', { description: 'The database was re-seeded with the original demo data' }) } catch (e) { toast.error('Reset not allowed', { description: (e as Error).message }) } }
            }}
          >
            <RotateCcw className="size-4 opacity-70" />Reset demo data
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="gap-2.5 rounded-lg text-danger focus:text-danger" onSelect={async () => { await signOut(); router.push('/login') }}><LogOut className="size-4" />Sign out</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <button onClick={() => setCollapsed((c) => !c)} className="absolute top-5 -right-3 grid size-6 place-items-center rounded-full border bg-card-solid text-muted-foreground shadow hover:text-foreground" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
        {collapsed ? <ChevronsRight className="size-3.5" /> : <ChevronsLeft className="size-3.5" />}
      </button>
    </aside>
  )
}
