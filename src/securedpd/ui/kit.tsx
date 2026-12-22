'use client'

import * as React from 'react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { MoreHorizontal, Inbox, type LucideIcon } from 'lucide-react'
import { Area, AreaChart, ResponsiveContainer } from 'recharts'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import CountUp from '@/components/reactbits/CountUp'
import { initials } from '../lib/format'
import { useDB } from '../data/store'
import { NAV } from '../nav/nav'

// ---------------- tones ----------------
export type Tone = 'ok' | 'warn' | 'danger' | 'info' | 'violet' | 'muted' | 'brand'
export const toneClass: Record<Tone, string> = {
  ok: 'bg-ok-bg text-ok',
  warn: 'bg-warn-bg text-warn',
  danger: 'bg-danger-bg text-danger',
  info: 'bg-info-bg text-info',
  violet: 'bg-violet-bg text-violet',
  muted: 'bg-muted text-muted-foreground',
  brand: 'bg-accent text-accent-foreground',
}

const STATUS_TONE: Record<string, Tone> = {
  active: 'ok', online: 'ok', enrolled: 'ok', allowed: 'ok', approved: 'ok', verified: 'ok', authorised: 'ok', passed: 'ok', success: 'ok', connected: 'ok', checked_in: 'ok', in_use: 'ok', closed: 'muted', confirmed: 'danger', free: 'ok', safe: 'ok', manual_approved: 'info',
  pending: 'warn', manual_review: 'warn', acknowledged: 'info', investigating: 'violet', on_leave: 'info', re_enrol: 'warn', degraded: 'warn', low_confidence: 'warn', held_open: 'warn', pending_approval: 'warn', reserved: 'info', visitor: 'info', locked: 'muted', exited: 'muted', checked_out: 'muted', expired: 'muted', cancelled: 'muted', dismissed: 'muted', disabled: 'muted', false_positive: 'muted', revoked: 'danger', lost: 'danger',
  suspended: 'danger', terminated: 'danger', denied: 'danger', rejected: 'danger', failed: 'danger', offline: 'danger', obstructed: 'danger', blocked: 'danger', unknown: 'danger', open: 'danger', error: 'danger', forced_open: 'danger', occupied: 'muted', locked_down: 'danger',
  critical: 'danger', high: 'warn', medium: 'info', low: 'muted',
  general: 'muted', restricted: 'warn', high_security: 'danger', private: 'violet',
}
export function toneFor(status: string): Tone {
  return STATUS_TONE[status] ?? 'muted'
}

export function Pill({ tone = 'muted', children, className, dot }: { tone?: Tone; children: React.ReactNode; className?: string; dot?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold', toneClass[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  )
}
export function StatusBadge({ status, label, className }: { status: string; label?: string; className?: string }) {
  const text = label ?? status.replace(/_/g, ' ')
  return <Pill tone={toneFor(status)} dot className={className}>{text.charAt(0).toUpperCase() + text.slice(1)}</Pill>
}

// ---------------- people ----------------
export function Avatar({ name, hue, size = 32, className, ring }: { name: string; hue?: number; size?: number; className?: string; ring?: boolean }) {
  const h = hue ?? [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 360
  return (
    <span
      className={cn('grid shrink-0 place-items-center rounded-full font-semibold text-white', ring && 'ring-2 ring-background', className)}
      style={{ width: size, height: size, fontSize: size * 0.36, background: `linear-gradient(135deg, hsl(${h} 75% 58%), hsl(${(h + 40) % 360} 80% 48%))` }}
    >
      {initials(name)}
    </span>
  )
}
export function PersonCell({ id, sub, link = true }: { id: string | null | undefined; sub?: React.ReactNode; link?: boolean }) {
  const e = useDB((d) => d.employees.find((x) => x.id === id))
  const dept = useDB((d) => d.departments.find((x) => x.id === e?.departmentId))
  if (!e) return <span className="text-muted-foreground">Unknown person</span>
  const inner = (
    <span className="flex min-w-0 items-center gap-2.5">
      <Avatar name={e.name} hue={e.avatarHue} size={30} />
      <span className="min-w-0">
        <span className="block truncate font-medium leading-tight">{e.name}</span>
        <span className="block truncate text-xs text-muted-foreground">{sub ?? `${e.designation} · ${dept?.name ?? ''}`}</span>
      </span>
    </span>
  )
  return link ? <Link href={`/people/${e.id}`} className="hover:opacity-80" onClick={(ev) => ev.stopPropagation()}>{inner}</Link> : inner
}
export function personName(id: string | null | undefined) {
  return id
}

// ---------------- layout ----------------
export function PageHeader({ title, description, actions, eyebrow, children }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; eyebrow?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="mb-5 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          {eyebrow && <div className="mb-1 text-xs font-medium text-muted-foreground">{eyebrow}</div>}
          <h1 className="text-[26px] font-semibold tracking-[-0.025em]">{title}</h1>
          {description && <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  )
}

export function SubNav({ items }: { items: { href: string; label: string; count?: number }[] }) {
  const path = usePathname()
  return (
    <div className="flex flex-wrap gap-1 rounded-xl border bg-card p-1 backdrop-blur-md">
      {items.map((i) => {
        const active = path === i.href
        return (
          <Link key={i.href} href={i.href} className={cn('flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium text-muted-foreground transition', active ? 'bg-accent text-foreground shadow-sm' : 'hover:bg-muted hover:text-foreground')}>
            {i.label}
            {i.count !== undefined && <span className="rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground">{i.count}</span>}
          </Link>
        )
      })}
    </div>
  )
}

/** Sub-navigation for a module, built from the sidebar definition. */
export function ModuleNav({ base, counts = {} }: { base: string; counts?: Record<string, number> }) {
  const item = NAV.find((n) => n.href === base)
  if (!item?.children) return null
  return <SubNav items={item.children.map((c) => ({ ...c, count: counts[c.href] }))} />
}

export function Glass({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('glass relative overflow-hidden rounded-2xl', className)} {...rest}>{children}</div>
}

export function CardTitle({ icon: Icon, children, action, className }: { icon?: LucideIcon; children: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('mb-3 flex items-center gap-2 text-[13px] font-semibold text-foreground/80', className)}>
      {Icon && <Icon className="size-4 opacity-70" />}
      <span className="min-w-0 truncate">{children}</span>
      {action && <div className="ml-auto flex items-center gap-1">{action}</div>}
    </div>
  )
}

export function Sparkline({ data, color }: { data: number[]; color: string }) {
  const rows = data.map((v, i) => ({ i, v }))
  const id = React.useId().replace(/:/g, '')
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={rows} margin={{ top: 0, left: 0, right: 0, bottom: 0 }}>
        <defs>
          <linearGradient id={`sg${id}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity={0.35} />
            <stop offset="1" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <Area type="monotone" dataKey="v" stroke={color} strokeWidth={2} fill={`url(#sg${id})`} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  )
}

export function Kpi({ label, value, suffix, icon: Icon, tone = 'info', delta, deltaTone = 'ok', spark, sparkColor, href, decimals = 0 }: {
  label: string; value: number; suffix?: string; icon: LucideIcon; tone?: Tone; delta?: string; deltaTone?: Tone; spark?: number[]; sparkColor?: string; href?: string; decimals?: number
}) {
  const body = (
    <Glass className="group h-full p-4 transition hover:-translate-y-0.5">
      <div className="flex items-center gap-2 text-[13px] font-semibold text-foreground/75">
        <span className={cn('grid size-7 place-items-center rounded-lg', toneClass[tone])}><Icon className="size-4" /></span>
        {label}
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="text-[30px] font-semibold tabular-nums tracking-[-0.035em]">
          <CountUp to={value} duration={1.1} separator="," decimals={decimals} />{suffix}
        </span>
        {delta && <Pill tone={deltaTone}>{delta}</Pill>}
      </div>
      {spark && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-11 opacity-90"><Sparkline data={spark} color={sparkColor ?? 'var(--chart-2)'} /></div>}
      {spark && <div className="h-6" />}
    </Glass>
  )
  return href ? <Link href={href} className="block h-full">{body}</Link> : body
}

export function Empty({ icon: Icon = Inbox, title, description, action }: { icon?: LucideIcon; title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      <div className="grid size-12 place-items-center rounded-2xl bg-muted text-muted-foreground"><Icon className="size-6" /></div>
      <div className="mt-1 font-semibold">{title}</div>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

// ---------------- three-dot menu ----------------
export interface MenuAction {
  label: string
  icon?: LucideIcon
  onSelect: () => unknown
  destructive?: boolean
  disabled?: boolean | string
  shortcut?: string
  separatorBefore?: boolean
  hidden?: boolean
}
export function RowMenu({ actions, label, align = 'end', trigger, className }: { actions: MenuAction[]; label?: string; align?: 'start' | 'end'; trigger?: React.ReactNode; className?: string }) {
  const visible = actions.filter((a) => !a.hidden)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
        {trigger ?? (
          <Button variant="ghost" size="icon" className={cn('size-8 rounded-lg text-muted-foreground', className)} aria-label="More actions" data-row-menu>
            <MoreHorizontal className="size-4" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="w-60 rounded-xl p-1.5" onClick={(e) => e.stopPropagation()}>
        {label && <DropdownMenuLabel className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{label}</DropdownMenuLabel>}
        {visible.map((a, i) => {
          const disabledText = typeof a.disabled === 'string' ? a.disabled : null
          const item = (
            <DropdownMenuItem
              key={a.label}
              disabled={!!a.disabled}
              onSelect={() => { setTimeout(() => a.onSelect(), 0) }}
              className={cn('gap-2.5 rounded-lg py-2', a.destructive && 'text-danger focus:bg-danger-bg focus:text-danger')}
            >
              {a.icon && <a.icon className={cn('size-4', a.destructive ? 'text-danger' : 'opacity-70')} />}
              <span className="flex-1">{a.label}</span>
              {a.shortcut && <DropdownMenuShortcut>{a.shortcut}</DropdownMenuShortcut>}
            </DropdownMenuItem>
          )
          return (
            <React.Fragment key={a.label}>
              {a.separatorBefore && i > 0 && <DropdownMenuSeparator />}
              {disabledText ? (
                <Tooltip><TooltipTrigger asChild><div>{item}</div></TooltipTrigger><TooltipContent side="left">{disabledText}</TooltipContent></Tooltip>
              ) : item}
            </React.Fragment>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function KV({ items, cols = 2 }: { items: [React.ReactNode, React.ReactNode][]; cols?: 1 | 2 | 3 }) {
  return (
    <dl className={cn('grid gap-x-6 gap-y-3', cols === 2 && 'sm:grid-cols-2', cols === 3 && 'sm:grid-cols-3')}>
      {items.map(([k, v], i) => (
        <div key={i} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{k}</dt>
          <dd className="mt-0.5 truncate text-sm font-medium">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  )
}

export function Meter({ value, tone = 'ok', className }: { value: number; tone?: Tone; className?: string }) {
  const color = { ok: 'var(--ok)', warn: 'var(--warn)', danger: 'var(--danger)', info: 'var(--info)', violet: 'var(--violet)', muted: 'var(--muted-foreground)', brand: 'var(--primary)' }[tone]
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)}>
      <div className="h-full rounded-full transition-all" style={{ width: `${Math.max(0, Math.min(100, value * 100))}%`, background: color }} />
    </div>
  )
}

/** Tabs synced with ?tab= so links can open a specific tab. */
export function UrlTabs({ tabs, defaultTab }: { tabs: { id: string; label: string; count?: number; content: () => React.ReactNode }[]; defaultTab?: string }) {
  const sp = useSearchParams()
  const router = useRouter()
  const path = usePathname()
  const cur = sp.get('tab') ?? defaultTab ?? tabs[0].id
  const active = tabs.find((t) => t.id === cur) ?? tabs[0]
  return (
    <div>
      <div className="mb-4 flex gap-1 overflow-x-auto border-b scrollbar-thin">
        {tabs.map((t) => (
          <button key={t.id} onClick={() => { const q = new URLSearchParams(sp.toString()); q.set('tab', t.id); router.replace(`${path}?${q.toString()}`, { scroll: false }) }}
            className={cn('-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition', active.id === t.id ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
            {t.label}{t.count !== undefined && <span className="rounded-full bg-muted px-1.5 text-[11px]">{t.count}</span>}
          </button>
        ))}
      </div>
      <div key={active.id}>{active.content()}</div>
    </div>
  )
}
