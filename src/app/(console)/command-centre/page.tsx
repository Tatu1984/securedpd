'use client'

import * as React from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion } from 'motion/react'
import { Users, Car, Siren, Cctv, ShieldCheck, LayoutGrid, Grid2x2, Square, ScrollText, MapPinned, Flame, IdCard, Lock, Check, X, Eye, Smartphone, Trash2, AlertTriangle, ArrowRight, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ToggleGroup } from '@/securedpd/ui/toggle-group'
import StarBorder from '@/components/reactbits/StarBorder'
import { useDB } from '@/securedpd/data/store'
import { CardTitle, Glass, Kpi, Pill, RowMenu, StatusBadge } from '@/securedpd/ui/kit'
import { CameraTile, openCameraFullscreen } from '@/securedpd/ui/camera-tile'
import { FloorMap } from '@/securedpd/ui/floor-map'
import { ago, time } from '@/securedpd/lib/format'
import { openForm, run, askReason } from '@/securedpd/ui/dialogs'
import { acknowledge } from '@/securedpd/services/incidents'
import { lockdownZone } from '@/securedpd/services/access'
import { manualDecision } from '@/securedpd/services/vehicles'
import { cn } from '@/lib/utils'
import { raiseIncidentDialog } from '@/securedpd/ui/incident-dialogs'

type Ev = { id: string; at: string; tone: 'ok' | 'danger' | 'warn' | 'info'; icon: typeof Car; title: React.ReactNode; sub: string; chip: string; href: string }

function useLiveEvents(): Ev[] {
  const vs = useDB((d) => d.vehicleSessions.slice(0, 8))
  const inc = useDB((d) => d.incidents.filter((i) => !i.deletedAt).slice(0, 8))
  const logins = useDB((d) => d.logins.slice(0, 10))
  const visits = useDB((d) => d.visits.filter((v) => v.checkInAt))
  const dels = useDB((d) => d.audit.filter((a) => a.action === 'DELETE').slice(-4))
  const visitors = useDB((d) => d.visitors)
  const employees = useDB((d) => d.employees)
  return React.useMemo(() => {
    const out: Ev[] = []
    vs.forEach((s) => out.push({ id: s.id, at: s.at, tone: s.status === 'allowed' || s.status === 'manual_approved' ? 'ok' : s.status === 'manual_review' ? 'warn' : 'danger', icon: Car, title: <>Gate 2 · <span className="mono">{s.plate}</span></>, sub: s.status === 'manual_review' ? s.reasons.join(' · ') : `${s.occupants.length} occupant${s.occupants.length > 1 ? 's' : ''} verified${s.bayId ? ` · bay ${s.bayId}` : ''}`, chip: s.status === 'manual_review' ? 'Review' : s.status === 'denied' ? 'Denied' : 'Allowed', href: `/vehicles/sessions/${s.id}` }))
    inc.forEach((i) => out.push({ id: i.id, at: i.createdAt, tone: i.severity === 'critical' || i.severity === 'high' ? 'danger' : 'warn', icon: Siren, title: `#${i.number} ${i.title}`, sub: i.source, chip: i.severity.charAt(0).toUpperCase() + i.severity.slice(1), href: `/incidents/${i.id}` }))
    logins.filter((l) => l.risk.length || l.result === 'failed').forEach((l) => out.push({ id: l.id, at: l.at, tone: l.result === 'failed' ? 'danger' : 'info', icon: Smartphone, title: l.result === 'failed' ? `Failed sign-in · ${l.username}` : `${employees.find((e) => e.id === l.userId)?.name ?? l.username} signed in${l.risk.includes('new_device') ? ' from a new device' : ''}`, sub: `${l.ip} · ${l.geo.city}, ${l.geo.country} · ${l.deviceLabel}`, chip: l.risk[0]?.replace(/_/g, ' ') ?? 'failed', href: '/audit/logins' }))
    visits.slice(0, 5).forEach((v) => out.push({ id: v.id, at: v.checkInAt!, tone: 'info', icon: IdCard, title: `Visitor checked in · ${visitors.find((x) => x.id === v.visitorId)?.name}`, sub: `Host ${employees.find((e) => e.id === v.hostId)?.name} · pass ${v.passCode}`, chip: 'Visitor', href: `/visitors/${v.id}` }))
    dels.forEach((a) => out.push({ id: a.id, at: a.at, tone: 'warn', icon: Trash2, title: `${a.entity.type} deleted · ${a.entity.label}`, sub: `${a.actor.name} · “${a.reason}” · ${a.ip}`, chip: 'Audit', href: '/audit/deleted' }))
    return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 14)
  }, [vs, inc, logins, visits, dels, visitors, employees])
}

const TONE_BG = { ok: 'bg-ok-bg text-ok', danger: 'bg-danger-bg text-danger', warn: 'bg-warn-bg text-warn', info: 'bg-info-bg text-info' }

export default function CommandCentre() {
  const router = useRouter()
  const cams = useDB((d) => d.cameras.filter((c) => !c.deletedAt))
  const [layout, setLayout] = React.useState<'1' | '4' | '9'>('4')
  const [camIds, setCamIds] = React.useState<string[]>(['cam-02', 'cam-14', 'cam-22', 'cam-04', 'cam-01', 'cam-06', 'cam-10', 'cam-26', 'cam-18'])
  const shown = camIds.map((id) => cams.find((c) => c.id === id)).filter(Boolean).slice(0, Number(layout)) as typeof cams
  const presence = useDB((d) => d.presence.filter((p) => !p.deletedAt))
  const confirmed = presence.filter((p) => p.confidence === 'confirmed').length
  const visitorsOnSite = useDB((d) => d.visits.filter((v) => v.status === 'checked_in').length)
  const vehiclesInside = useDB((d) => d.parkingAreas.reduce((a, p) => a + p.bays.filter((b) => b.status === 'occupied').length, 0))
  const openInc = useDB((d) => d.incidents.filter((i) => !i.deletedAt && ['open', 'acknowledged', 'investigating'].includes(i.status)))
  const critical = openInc.filter((i) => i.severity === 'critical')
  const camsOnline = cams.filter((c) => c.status === 'online').length
  const held = useDB((d) => d.vehicleSessions.filter((s) => s.status === 'manual_review').slice(0, 4))
  const emergency = useDB((d) => d.emergencies.find((e) => e.status === 'active' && !e.deletedAt))
  const events = useLiveEvents()
  const top = critical[0] ?? openInc[0]
  const zones = useDB((d) => d.zones)
  const verified = presence.length ? confirmed / presence.length : 1
  const status = emergency ? 'Evacuation' : critical.length ? 'Alert' : 'Secure'

  const swapCamera = (idx: number) => openForm({
    title: 'Change camera', fields: [{ name: 'cam', label: 'Camera', type: 'select', required: true, options: cams.map((c) => ({ value: c.id, label: c.name, hint: c.status })) }], initial: { cam: camIds[idx] }, submitText: 'Show camera',
    onSubmit: (v) => setCamIds((ids) => ids.map((x, i) => (i === idx ? String(v.cam) : x))),
  })

  return (
    <div className="space-y-4">
      {emergency && (
        <Link href={`/emergency/${emergency.id}`} className="flex items-center gap-3 rounded-2xl border border-danger/40 bg-danger-bg px-4 py-3 text-danger">
          <Flame className="size-5 animate-pulse" /><span className="font-semibold">Evacuation in progress — {emergency.title}</span><span className="text-sm opacity-80">started {ago(emergency.startedAt)} by {emergency.startedBy}</span><ArrowRight className="ml-auto size-4" />
        </Link>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" className="glass rounded-xl" onClick={() => raiseIncidentDialog(router)}><Siren className="size-4" />Raise incident</Button>
        <Button size="sm" variant="outline" className="glass rounded-xl" onClick={() => router.push('/visitors?new=1')}><IdCard className="size-4" />Register visitor</Button>
        <Button size="sm" variant="outline" className="glass rounded-xl" onClick={() => openForm({
          title: 'Lock down a zone', description: 'All doors in the zone lock and only Security can open them. Everyone with access is notified.', destructive: true, submitText: 'Lock down',
          fields: [{ name: 'zone', label: 'Zone', type: 'select', required: true, options: zones.filter((z) => !z.deletedAt && z.status === 'active').map((z) => ({ value: z.id, label: z.name, hint: z.code })) }, { name: 'reason', label: 'Reason', type: 'textarea', required: true }],
          onSubmit: (v) => run(() => lockdownZone(String(v.zone), true, String(v.reason)), { success: 'Zone locked down', undo: () => lockdownZone(String(v.zone), false, 'Undo lockdown') }),
        })}><Lock className="size-4" />Lock down zone</Button>
        <Button size="sm" variant="outline" className="glass rounded-xl text-danger" onClick={() => router.push('/emergency?start=1')}><Flame className="size-4" />Start evacuation</Button>
        <span className="ml-auto text-xs text-muted-foreground">Data refreshes live · {cams.length} cameras · {zones.filter((z) => !z.deletedAt).length} zones</span>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.25fr_1fr_1fr_1fr]">
        <Glass className="p-4">
          <CardTitle icon={ShieldCheck} action={<RowMenu label="Facility status" actions={[{ label: 'View live location', icon: MapPinned, onSelect: () => router.push('/location') }, { label: 'View audit trail', icon: ScrollText, onSelect: () => router.push('/audit') }, { label: 'Start evacuation', icon: Flame, destructive: true, onSelect: () => router.push('/emergency?start=1') }]} />}>Facility status</CardTitle>
          <div className="flex items-center gap-4">
            <div>
              <div className={cn('text-[28px] font-semibold tracking-[-0.03em]', status === 'Secure' ? 'text-ok' : 'text-danger')}>{status}</div>
              <div className="mt-2 flex gap-4 text-xs text-muted-foreground">
                <div><b className="block text-base text-foreground">{presence.length}</b>tracked</div>
                <div><b className="block text-base text-foreground">{visitorsOnSite}</b>visitors</div>
                <div><b className="block text-base text-foreground">{critical.length}</b>critical</div>
              </div>
            </div>
            <svg viewBox="0 0 100 100" className="ml-auto size-24 shrink-0">
              <defs><linearGradient id="ccring"><stop offset="0" stopColor="var(--chart-1)" /><stop offset="1" stopColor="var(--chart-2)" /></linearGradient></defs>
              <circle cx="50" cy="50" r="40" fill="none" stroke="var(--border)" strokeWidth="9" />
              <circle cx="50" cy="50" r="40" fill="none" stroke="url(#ccring)" strokeWidth="9" strokeLinecap="round" strokeDasharray="251" strokeDashoffset={251 - 251 * verified} transform="rotate(-90 50 50)" className="transition-all duration-700" />
              <text x="50" y="49" textAnchor="middle" fontSize="18" fontWeight="700" fill="currentColor">{Math.round(verified * 100)}%</text>
              <text x="50" y="63" textAnchor="middle" fontSize="8.5" fill="var(--muted-foreground)">confirmed</text>
            </svg>
          </div>
        </Glass>
        <Kpi label="People on site" value={presence.length} icon={Users} tone="info" delta="live" deltaTone="info" spark={[20, 30, 25, 45, 40, 55, 60, 52, 70, 78, 72, presence.length / 2]} sparkColor="var(--chart-1)" href="/location" />
        <Kpi label="Vehicles inside" value={vehiclesInside} icon={Car} tone="ok" delta={`${held.length} held`} deltaTone={held.length ? 'warn' : 'ok'} spark={[30, 35, 50, 42, 60, 55, 62, 70, 66, 74, 80, 77]} sparkColor="var(--chart-3)" href="/vehicles" />
        <Kpi label="Open incidents" value={openInc.length} icon={Siren} tone="danger" delta={`${critical.length} critical`} deltaTone="danger" spark={[2, 2.5, 2, 4, 3, 3.5, 6, 4.5, 5, 7, 5.5, openInc.length]} sparkColor="var(--chart-5)" href="/incidents" />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Glass className="flex flex-col p-4">
          <CardTitle icon={Cctv} action={
            <>
              <span className="mr-1 text-xs text-muted-foreground">{camsOnline}/{cams.length} online</span>
              <ToggleGroup value={layout} onChange={(v) => setLayout(v as never)} items={[{ value: '1', icon: Square, label: 'Single camera' }, { value: '4', icon: Grid2x2, label: '2 × 2' }, { value: '9', icon: LayoutGrid, label: '3 × 3' }]} />
              <RowMenu actions={[{ label: 'Open camera wall', icon: Cctv, onSelect: () => router.push('/cameras') }, { label: 'Camera health', icon: AlertTriangle, onSelect: () => router.push('/cameras/health') }, { label: 'Reset camera selection', icon: LayoutGrid, onSelect: () => setCamIds(['cam-02', 'cam-14', 'cam-22', 'cam-04', 'cam-01', 'cam-06', 'cam-10', 'cam-26', 'cam-18']) }]} />
            </>
          }>Live cameras <span className="font-normal text-muted-foreground">· AI detections on</span></CardTitle>
          <div className={cn('grid flex-1 gap-2.5', layout === '1' ? 'grid-cols-1' : layout === '4' ? 'grid-cols-2' : 'grid-cols-3')}>
            {shown.map((c, i) => (
              <div key={c.id + i} className="relative">
                <CameraTile cam={c} className={cn('w-full', layout === '1' ? 'aspect-video' : 'aspect-[16/10]')} compact={layout === '9'} onFullscreen={() => openCameraFullscreen(c)} />
                <button onClick={() => swapCamera(i)} className="absolute bottom-7 left-2 rounded-md bg-black/50 px-1.5 py-0.5 text-[10px] text-white opacity-0 backdrop-blur transition hover:bg-black/70 [div:hover>&]:opacity-100">Change camera</button>
              </div>
            ))}
          </div>
        </Glass>

        <Glass className="flex max-h-[640px] flex-col p-4">
          <CardTitle icon={ScrollText} action={<><span className="flex items-center gap-1.5 rounded-full bg-ok-bg px-2 py-0.5 text-[11px] font-semibold text-ok"><span className="live-dot" />streaming</span><RowMenu actions={[{ label: 'Open audit trail', icon: ScrollText, onSelect: () => router.push('/audit') }, { label: 'Vehicle gate log', icon: Car, onSelect: () => router.push('/vehicles') }, { label: 'Login activity', icon: Smartphone, onSelect: () => router.push('/audit/logins') }]} /></>}>Live events</CardTitle>
          <div className="-mr-2 flex-1 overflow-y-auto pr-2 scrollbar-thin">
            <AnimatePresence initial={false}>
              {events.map((e) => (
                <motion.div key={e.id} layout initial={{ opacity: 0, y: -12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 30 }}>
                  <Link href={e.href} className="flex items-center gap-3 border-b border-dashed py-2.5 last:border-0 hover:opacity-80">
                    <span className={cn('grid size-8 shrink-0 place-items-center rounded-[10px]', TONE_BG[e.tone])}><e.icon className="size-4" /></span>
                    <span className="min-w-0 flex-1"><span className="block truncate text-[12.5px] font-medium">{e.title}</span><span className="block truncate text-[11.5px] text-muted-foreground">{e.sub}</span></span>
                    <Pill tone={e.tone}>{e.chip}</Pill>
                    <span className="w-10 text-right text-[10.5px] text-muted-foreground">{time(e.at)}</span>
                  </Link>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </Glass>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Glass className="p-4">
          <CardTitle icon={MapPinned} action={<RowMenu actions={[{ label: 'Open live location', icon: MapPinned, onSelect: () => router.push('/location') }]} />}>Floor presence</CardTitle>
          <FloorMap height={210} />
        </Glass>

        <Glass className="p-4">
          <CardTitle icon={Car} action={<Button size="sm" variant="ghost" onClick={() => router.push('/vehicles?status=manual_review')}>View all</Button>}>Held at gate · needs a decision</CardTitle>
          {held.length === 0 && <div className="py-10 text-center text-sm text-muted-foreground">No vehicles waiting. New gate reads appear here.</div>}
          <div className="space-y-2">
            {held.map((s) => (
              <div key={s.id} className="flex items-center gap-3 rounded-xl border bg-card p-2.5">
                <div className="min-w-0 flex-1">
                  <Link href={`/vehicles/sessions/${s.id}`} className="mono text-[13px] font-semibold hover:underline">{s.plate}</Link>
                  <div className="truncate text-[11.5px] text-muted-foreground">{s.reasons.join(' · ')} · {ago(s.at)}</div>
                </div>
                <Button size="icon" variant="outline" className="size-8 text-ok" aria-label="Approve" onClick={async () => { const r = await askReason({ title: `Approve entry for ${s.plate}?`, description: 'Confirm you verified every occupant (ID card, visitor pass or host confirmation).', confirmText: 'Approve entry', reasonLabel: 'How were the occupants verified?' }); if (r) run(() => manualDecision(s.id, true, r), { success: `${s.plate} approved`, description: 'Barrier opened · bay assigned' }) }}><Check className="size-4" /></Button>
                <Button size="icon" variant="outline" className="size-8 text-danger" aria-label="Deny" onClick={async () => { const r = await askReason({ title: `Refuse entry for ${s.plate}?`, description: 'An incident is raised automatically.', confirmText: 'Refuse entry', destructive: true }); if (r) run(() => manualDecision(s.id, false, r), { success: `${s.plate} refused`, description: 'Incident raised' }) }}><X className="size-4" /></Button>
                <Button size="icon" variant="ghost" className="size-8" aria-label="Open" onClick={() => router.push(`/vehicles/sessions/${s.id}`)}><Eye className="size-4" /></Button>
              </div>
            ))}
          </div>
        </Glass>

        {top ? (
          <StarBorder as="div" className="block h-full w-full" color="#ff4d6d" duration={6} radius={18} theme="dark">
            <div className="flex h-full flex-col rounded-[17px] bg-card-solid p-4 text-left">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-danger"><Siren className="size-4" />Incident #{top.number} · <span className="capitalize">{top.severity}</span><span className="ml-auto"><StatusBadge status={top.status} /></span></div>
              <div className="mt-2.5 text-[15px] font-semibold tracking-[-0.01em]">{top.title}</div>
              <p className="mt-1.5 line-clamp-3 text-[12px] text-muted-foreground">{top.description}</p>
              <div className="mt-1 text-[11.5px] text-muted-foreground">{zones.find((z) => z.id === top.zoneId)?.name} · raised {ago(top.createdAt)} · SLA {new Date(top.slaDue) > new Date() ? `due ${ago(top.slaDue)}` : <span className="text-danger">breached</span>}</div>
              <div className="mt-auto flex gap-2 pt-3">
                <Button size="sm" className="brand-gradient border-0 text-white" onClick={() => router.push(`/incidents/${top.id}`)}><Eye className="size-4" />Investigate</Button>
                {top.status === 'open' && <Button size="sm" variant="outline" onClick={() => run(() => acknowledge(top.id), { success: `Incident #${top.number} acknowledged` })}>Acknowledge</Button>}
              </div>
            </div>
          </StarBorder>
        ) : (
          <Glass className="grid place-items-center p-6 text-center">
            <div><div className="mx-auto grid size-12 place-items-center rounded-2xl bg-ok-bg text-ok"><ShieldCheck className="size-6" /></div><div className="mt-3 font-semibold">No open incidents</div><Button size="sm" variant="outline" className="mt-3" onClick={() => raiseIncidentDialog(router)}><Plus className="size-4" />Raise incident</Button></div>
          </Glass>
        )}
      </div>
    </div>
  )
}
