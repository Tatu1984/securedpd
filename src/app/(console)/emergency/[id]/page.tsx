'use client'

import * as React from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, Flame, CheckCircle2, Megaphone, DoorOpen, Lock, Unlock, Download, Search, Undo2, CircleCheck, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { useDB } from '@/securedpd/data/store'
import { Avatar, CardTitle, Empty, Glass, Kpi, Pill, RowMenu } from '@/securedpd/ui/kit'
import { askReason, openForm, run } from '@/securedpd/ui/dialogs'
import { markSafe, unmarkSafe, overrideDoor, resendAlert, closeEmergency } from '@/securedpd/services/ops'
import { ago, dts, downloadFile, toCsv } from '@/securedpd/lib/format'
import { cn } from '@/lib/utils'
import type { Camera, Zone } from '@/securedpd/data/types'

export default function MusterBoard() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const e = useDB((d) => d.emergencies.find((x) => x.id === id))
  const presence = useDB((d) => d.presence.filter((p) => !p.deletedAt))
  const employees = useDB((d) => d.employees)
  const visits = useDB((d) => d.visits)
  const visitors = useDB((d) => d.visitors)
  const zones = useDB((d) => d.zones)
  const aps = useDB((d) => d.accessPoints.filter((a) => !a.deletedAt))
  const cameras = useDB((d) => d.cameras)
  const [q, setQ] = React.useState('')
  const [sel, setSel] = React.useState<Set<string>>(new Set())
  const [elapsed, setElapsed] = React.useState(0)
  React.useEffect(() => { if (!e) return; const t = setInterval(() => setElapsed(Date.now() - new Date(e.startedAt).getTime()), 1000); return () => clearInterval(t) }, [e])
  if (!e) return <Empty title="Emergency not found" action={<Button variant="outline" onClick={() => router.push('/emergency')}>Back</Button>} />

  const people = presence.map((p) => {
    const key = p.personId ?? p.visitId!
    const name = p.personId ? employees.find((x) => x.id === p.personId)?.name : visitors.find((v) => v.id === visits.find((x) => x.id === p.visitId)?.visitorId)?.name
    const z = zones.find((x) => x.id === p.zoneId)
    return { key, name: name ?? 'Unknown', visitor: !!p.visitId, zone: z, p }
  })
  const safeCount = people.filter((x) => e.safe[x.key]).length
  const missing = people.filter((x) => !e.safe[x.key] && (!q || x.name.toLowerCase().includes(q.toLowerCase())))
  const safeList = people.filter((x) => e.safe[x.key])
  const pct = people.length ? safeCount / people.length : 1
  const active = e.status === 'active'
  const floors = [...new Set(people.map((x) => `${x.zone?.building} · ${x.zone?.floor}`))].sort()
  const mm = (ms: number) => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`

  const markSelected = () => openForm({ title: `Mark ${sel.size} safe`, fields: [{ name: 'pt', label: 'Muster point', type: 'select', required: true, options: e.musterPoints.map((m) => ({ value: m, label: m })) }], initial: { pt: e.musterPoints[0] }, onSubmit: (v) => run(async () => { await markSafe(e.id, [...sel], String(v.pt)); setSel(new Set()) }, { success: `${sel.size} marked safe` }) })
  const report = () => downloadFile(`evacuation-${e.id}.csv`, toCsv(people.map((x) => ({ name: x.name, type: x.visitor ? 'visitor' : 'employee', lastZone: x.zone?.name, lastSeen: x.p.at, confidence: x.p.confidence, safe: !!e.safe[x.key], musterPoint: e.safe[x.key]?.point ?? '', markedAt: e.safe[x.key]?.at ?? '', markedBy: e.safe[x.key]?.by ?? '' }))))

  return (
    <div className="space-y-4">
      <Link href="/emergency" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" />Emergency</Link>
      <div className={cn('flex flex-wrap items-center gap-4 rounded-3xl border p-5', active ? 'border-danger/40 bg-danger-bg' : 'bg-card')}>
        <Flame className={cn('size-10', active ? 'animate-pulse text-danger' : 'text-muted-foreground')} />
        <div className="flex-1"><div className="flex items-center gap-2"><h1 className="text-2xl font-semibold">{e.title}</h1><Pill tone={active ? 'danger' : 'muted'}>{active ? 'ACTIVE' : 'Closed'}</Pill></div><div className="text-sm text-muted-foreground">{e.scope} · started {dts(e.startedAt)} by {e.startedBy}{e.closedAt ? ` · closed ${ago(e.closedAt)}` : ''}</div></div>
        {active && <div className="mono text-3xl font-semibold text-danger">{mm(elapsed)}</div>}
        <div className="flex gap-2">
          {active && <Button variant="outline" onClick={() => openForm({ title: 'Broadcast an update', fields: [{ name: 'm', label: 'Message to everyone on site', type: 'textarea', required: true }], initial: { m: 'Use the east staircase; the west stairwell is closed.' }, submitText: 'Broadcast', onSubmit: (v) => run(() => resendAlert(e.id, String(v.m)), { success: 'Update broadcast', description: 'Push, SMS and PA' }) })}><Megaphone className="size-4" />Broadcast</Button>}
          <Button variant="outline" onClick={report}><Download className="size-4" />Report</Button>
          {active && <Button onClick={async () => { const r = await askReason({ title: 'Close the emergency?', description: `${people.length - safeCount} people are not yet marked safe. Doors return to normal.`, confirmText: 'Close emergency', reasonLabel: 'Closing summary' }); if (r) run(() => closeEmergency(e.id, r), { success: 'Emergency closed', description: 'Doors back to normal · report ready' }) }}><CircleCheck className="size-4" />Close</Button>}
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="On site at start" value={people.length} icon={Users} tone="info" />
        <Kpi label="Marked safe" value={safeCount} icon={CheckCircle2} tone="ok" />
        <Kpi label="Not yet accounted for" value={people.length - safeCount} icon={Flame} tone="danger" />
        <Kpi label="Progress" value={Math.round(pct * 100)} suffix="%" icon={CircleCheck} tone="violet" />
      </div>
      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Glass className="p-4">
          <CardTitle icon={Flame} action={active && sel.size > 0 ? <Button size="sm" onClick={markSelected}><CheckCircle2 className="size-4" />Mark {sel.size} safe</Button> : null}>Not yet accounted for ({people.length - safeCount})</CardTitle>
          <div className="relative mb-2"><Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(x) => setQ(x.target.value)} placeholder="Search name…" className="pl-9" /></div>
          <div className="max-h-[480px] space-y-1 overflow-y-auto scrollbar-thin">
            {missing.map((x) => (
              <div key={x.key} className="flex items-center gap-3 rounded-lg border px-3 py-2">
                {active && <Checkbox checked={sel.has(x.key)} onCheckedChange={(c) => setSel((s) => { const n = new Set(s); if (c) n.add(x.key); else n.delete(x.key); return n })} aria-label={`Select ${x.name}`} />}
                <Avatar name={x.name} size={28} />
                <div className="min-w-0 flex-1"><div className="text-sm font-medium">{x.name}{x.visitor && <Pill tone="violet" className="ml-2">visitor</Pill>}</div><div className="text-xs text-muted-foreground">Last: {x.zone?.classification === 'private' ? 'private area' : x.zone?.name} · {x.p.confidence} · {ago(x.p.at)}</div></div>
                {active && <RowMenu actions={e.musterPoints.map((m) => ({ label: `Safe at ${m}`, icon: CheckCircle2, onSelect: () => run(() => markSafe(e.id, [x.key], m), { success: `${x.name} marked safe` }) }))} />}
              </div>
            ))}
            {missing.length === 0 && <div className="py-8 text-center text-sm text-ok">Everyone is accounted for.</div>}
          </div>
        </Glass>
        <div className="space-y-4">
          <AlertDelivery href={`/emergency/${e.id}`} />
          <MusterCameras cameras={cameras} zones={zones} musterPoints={e.musterPoints} since={e.startedAt} marked={safeCount} />
          <Glass className="p-4">
            <CardTitle>By floor</CardTitle>
            <div className="space-y-1.5">{floors.map((f) => { const inF = people.filter((x) => `${x.zone?.building} · ${x.zone?.floor}` === f); const s = inF.filter((x) => e.safe[x.key]).length; return <div key={f} className="text-xs"><div className="mb-0.5 flex justify-between"><span>{f}</span><span className="text-muted-foreground">{s}/{inF.length} safe</span></div><div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-ok" style={{ width: `${(s / inF.length) * 100}%` }} /></div></div> })}</div>
          </Glass>
          <Glass className="p-4">
            <CardTitle icon={DoorOpen}>Door overrides ({e.overrides.length})</CardTitle>
            <div className="max-h-60 space-y-1 overflow-y-auto scrollbar-thin">
              {e.overrides.map((o) => { const a = aps.find((x) => x.id === o.accessPointId); return (
                <div key={o.accessPointId} className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs">
                  {o.mode === 'unlocked' ? <Unlock className="size-3.5 text-warn" /> : <Lock className="size-3.5 text-danger" />}<span className="flex-1 truncate">{a?.name}</span><span className="text-muted-foreground">{o.by}</span>
                  {active && <RowMenu actions={[{ label: o.mode === 'unlocked' ? 'Lock this door' : 'Unlock this door', icon: o.mode === 'unlocked' ? Lock : Unlock, onSelect: () => run(() => overrideDoor(e.id, o.accessPointId, o.mode === 'unlocked' ? 'locked' : 'unlocked'), { success: 'Door override changed' }) }]} />}
                </div>
              ) })}
            </div>
          </Glass>
          <Glass className="p-4">
            <CardTitle icon={CheckCircle2}>Marked safe ({safeList.length})</CardTitle>
            <div className="max-h-60 space-y-1 overflow-y-auto scrollbar-thin">{safeList.map((x) => <div key={x.key} className="flex items-center gap-2 text-xs"><Avatar name={x.name} size={20} /><span className="flex-1 truncate">{x.name}</span><span className="text-muted-foreground">{e.safe[x.key].point} · {ago(e.safe[x.key].at)}</span>{active && <button onClick={() => run(() => unmarkSafe(e.id, x.key), { success: 'Undone' })} className="rounded p-1 hover:bg-muted" aria-label="Undo"><Undo2 className="size-3" /></button>}</div>)}</div>
          </Glass>
          {e.closeNote && <Glass className="p-4 text-sm"><b>Closing summary:</b> {e.closeNote}</Glass>}
        </div>
      </div>
    </div>
  )
}

/** Headcount from the cameras at the muster points (people counted in their latest snapshot since the start). */
function MusterCameras({ cameras, zones, musterPoints, since, marked }: { cameras: Camera[]; zones: Zone[]; musterPoints: string[]; since: string; marked: number }) {
  const atMuster = cameras.filter((c) => !c.deletedAt && zones.some((z) => z.id === c.zoneId && (musterPoints.includes(z.name) || /muster/i.test(z.name))))
  if (!atMuster.length) return null
  const fresh = (c: Camera) => !!c.peopleCountAt && new Date(c.peopleCountAt).getTime() >= new Date(since).getTime()
  const total = atMuster.reduce((a, c) => a + (fresh(c) ? c.peopleCount ?? 0 : 0), 0)
  return (
    <Glass className="p-4">
      <CardTitle icon={Users}>Counted on muster cameras</CardTitle>
      <div className="mb-2 flex items-baseline gap-2"><span className="text-2xl font-semibold">{total}</span><span className="text-xs text-muted-foreground">people seen · {marked} marked safe</span></div>
      <div className="space-y-1">{atMuster.map((c) => (
        <Link key={c.id} href={`/cameras/snapshots?camera=${c.id}`} className="flex justify-between rounded-md px-1.5 py-1 text-xs hover:bg-muted">
          <span>{c.name}</span><span className="text-muted-foreground">{fresh(c) ? `${c.peopleCount} · ${ago(c.peopleCountAt!)}` : c.status === 'offline' ? 'offline' : 'no count yet'}</span>
        </Link>
      ))}</div>
    </Glass>
  )
}

/** How the evacuation alert went out: SMS / email / push counts and failures (refreshes every 5 s). */
function AlertDelivery({ href }: { href: string }) {
  const [rows, setRows] = React.useState<{ channel: string; status: string; n: number }[] | null>(null)
  React.useEffect(() => {
    let stop = false
    const load = () => fetch(`/api/v1/outbox/summary?href=${encodeURIComponent(href)}`).then((r) => (r.ok ? r.json() : null)).then((b) => { if (!stop && b) setRows(b.summary) }).catch(() => {})
    load()
    const t = setInterval(load, 5000)
    return () => { stop = true; clearInterval(t) }
  }, [href])
  if (!rows) return null
  const by = (ch: string) => rows.filter((r) => r.channel === ch)
  const n = (ch: string, st?: string) => by(ch).filter((r) => !st || r.status === st).reduce((a, r) => a + r.n, 0)
  return (
    <Glass className="p-4">
      <CardTitle icon={Megaphone}>Alert delivery</CardTitle>
      {!rows.length ? <p className="text-sm text-muted-foreground">No off-screen alerts recorded for this emergency.</p> : (
        <div className="space-y-1.5 text-xs">
          {(['sms', 'push', 'email'] as const).map((ch) => n(ch) > 0 && (
            <div key={ch} className="flex justify-between"><span className="font-medium uppercase">{ch}</span><span className="text-muted-foreground">{n(ch, 'sent') + n(ch, 'delivered_in_app')} delivered{n(ch, 'failed') ? ` · ${n(ch, 'failed')} failed` : ''}{n(ch, 'not_configured') ? ` · ${n(ch, 'not_configured')} not sent (provider not configured)` : ''}</span></div>
          ))}
          <Link href="/settings/outbox?status=failed" className="text-primary hover:underline">See failed deliveries</Link>
        </div>
      )}
    </Glass>
  )
}
