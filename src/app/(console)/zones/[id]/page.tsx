'use client'

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, Pencil, Plus, DoorOpen, Lock, Cctv, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { CardTitle, Empty, Glass, KV, PersonCell, Pill, RowMenu, StatusBadge, UrlTabs } from '@/securedpd/ui/kit'
import { zoneForm, zoneActions, accessPointForm, accessPointActions } from '@/securedpd/ui/zone-actions'
import { CameraTile } from '@/securedpd/ui/camera-tile'
import { FloorMap } from '@/securedpd/ui/floor-map'
import { AuditTable } from '@/securedpd/ui/audit-list'
import { whoHasAccess } from '@/securedpd/services/access'
import { ago } from '@/securedpd/lib/format'

export default function ZoneDetail() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const z = useDB((d) => d.zones.find((x) => x.id === id))
  const aps = useDB((d) => d.accessPoints.filter((a) => a.zoneId === id && !a.deletedAt))
  const cams = useDB((d) => d.cameras.filter((c) => c.zoneId === id && !c.deletedAt))
  const rules = useDB((d) => d.rules.filter((r) => r.zoneIds.includes(id) && !r.deletedAt))
  const schedules = useDB((d) => d.schedules)
  const presence = useDB((d) => d.presence.filter((p) => p.zoneId === id))
  const owner = useDB((d) => d.departments.find((x) => x.id === z?.ownerDeptId))
  const history = useDB((d) => d.audit.filter((a) => a.entity.id === id || aps.some((x) => x.id === a.entity.id)))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const allowed = useDB(() => (z ? whoHasAccess(z.id).map((x) => x.e.id) : []))
  if (!z) return <Empty title="Zone not found" action={<Button variant="outline" onClick={() => router.push('/zones')}>Back</Button>} />
  return (
    <div className="space-y-4">
      <Link href="/zones" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" />Zones</Link>
      <Glass className="flex flex-wrap items-center gap-4 p-5">
        <span className="grid size-12 place-items-center rounded-2xl bg-accent text-primary"><ShieldCheck className="size-6" /></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><h1 className="text-2xl font-semibold">{z.name}</h1><StatusBadge status={z.classification} label={z.classification.replace('_', ' ')} /><StatusBadge status={z.status} label={z.status === 'locked_down' ? 'Locked down' : undefined} /></div>
          <div className="text-sm text-muted-foreground"><span className="mono">{z.code}</span> · {z.building} · {z.floor === 'G' ? 'Ground' : `Floor ${z.floor}`} · owned by {owner?.name}</div>
        </div>
        <Button variant="outline" onClick={() => zoneForm(z)}><Pencil className="size-4" />Edit</Button>
        <RowMenu actions={zoneActions(z, router, true)} className="size-9 border" />
      </Glass>
      <UrlTabs tabs={[
        {
          id: 'overview', label: 'Overview', content: () => (
            <div className="grid gap-4 lg:grid-cols-2">
              <Glass className="p-5"><CardTitle>Policy</CardTitle><KV items={[['Capacity', z.capacity], ['Present now', z.classification === 'private' ? `${presence.length} (count only)` : presence.length], ['Anti-passback', z.antiPassback ? 'On' : 'Off'], ['Tailgating detection', z.tailgatingDetection ? 'On' : 'Off'], ['Visitor escort', z.escortRequired ? 'Required' : 'Not required'], ['Rules', rules.length]]} /><p className="mt-4 text-sm text-muted-foreground">{z.description}</p></Glass>
              <Glass className="p-5"><CardTitle>On the floor plan</CardTitle><FloorMap building={z.building} floor={z.floor} selectable={false} height={260} selectedZoneId={z.id} /></Glass>
            </div>
          ),
        },
        {
          id: 'doors', label: 'Access points', count: aps.length, content: () => (
            <Glass className="p-5">
              <CardTitle icon={DoorOpen} action={<Button size="sm" variant="outline" onClick={() => accessPointForm(z.id)}><Plus className="size-4" />Add access point</Button>}>Doors, gates and barriers</CardTitle>
              {aps.length === 0 ? <p className="text-sm text-muted-foreground">No access points. Add one to enforce this zone.</p> : (
                <div className="space-y-2">{aps.map((a) => (
                  <div key={a.id} className="flex items-center gap-3 rounded-xl border p-3">
                    <span className="grid size-9 place-items-center rounded-lg bg-muted">{a.mode === 'locked' ? <Lock className="size-4 text-danger" /> : <DoorOpen className="size-4" />}</span>
                    <div className="min-w-0 flex-1"><div className="font-medium">{a.name}</div><div className="text-xs text-muted-foreground">{a.controller} · {a.protocol} · {a.kind}</div></div>
                    <StatusBadge status={a.status} /><Pill tone={a.mode === 'normal' ? 'muted' : a.mode === 'locked' ? 'danger' : 'warn'}>{a.mode}</Pill>
                    <RowMenu label={a.name} actions={accessPointActions(a)} />
                  </div>
                ))}</div>
              )}
            </Glass>
          ),
        },
        { id: 'cameras', label: 'Cameras', count: cams.length, content: () => cams.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{cams.map((c) => <CameraTile key={c.id} cam={c} className="aspect-video" />)}</div> : <Glass><Empty icon={Cctv} title="No cameras cover this zone" /></Glass> },
        {
          id: 'access', label: 'Who has access', count: allowed.length, content: () => (
            <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
              <Glass className="p-5"><CardTitle>People allowed right now ({allowed.length})</CardTitle><div className="grid max-h-[480px] gap-2.5 overflow-y-auto scrollbar-thin">{allowed.map((pid) => <PersonCell key={pid} id={pid} />)}{!allowed.length && <p className="text-sm text-muted-foreground">Nobody is allowed at this time (outside schedule, or no rules).</p>}</div></Glass>
              <Glass className="p-5"><CardTitle action={<Button size="sm" variant="ghost" onClick={() => router.push('/zones/rules')}>Manage rules</Button>}>Rules covering this zone</CardTitle><div className="space-y-2">{rules.map((r) => <div key={r.id} className="rounded-lg border p-3 text-sm"><div className="flex items-center justify-between"><b>{r.name}</b><StatusBadge status={r.status} /></div><div className="text-xs text-muted-foreground">{r.targetType}: {r.targetValues.length} · {schedules.find((s) => s.id === r.scheduleId)?.name}</div></div>)}</div></Glass>
            </div>
          ),
        },
        { id: 'presence', label: 'Present now', count: presence.length, content: () => <Glass className="p-5">{z.classification === 'private' ? <p className="text-sm text-muted-foreground">{presence.length} people present. Private zones show aggregate counts only — no names are tracked here.</p> : <div className="grid gap-2.5 sm:grid-cols-2">{presence.map((p) => (p.personId ? <PersonCell key={p.id} id={p.personId} sub={`${p.confidence} · ${p.source} · ${ago(p.at)}`} /> : <div key={p.id} className="text-sm">Visitor · {p.confidence} · {ago(p.at)}</div>))}{!presence.length && <p className="text-sm text-muted-foreground">Nobody detected in this zone.</p>}</div>}</Glass> },
        { id: 'history', label: 'History', content: () => <AuditTable rows={history} compact exportName={`zone-${z.code}`} /> },
      ]} />
    </div>
  )
}
