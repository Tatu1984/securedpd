'use client'

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, Pencil, Maximize2, Film, Activity } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { CardTitle, Empty, Glass, KV, Meter, Pill, RowMenu, StatusBadge, UrlTabs } from '@/securedpd/ui/kit'
import { CameraTile, cameraActions, openCameraFullscreen } from '@/securedpd/ui/camera-tile'
import { cameraForm, clipActions, playClip } from '@/securedpd/ui/camera-forms'
import { AuditTable } from '@/securedpd/ui/audit-list'
import { ago, dts } from '@/securedpd/lib/format'

export default function CameraDetail() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const c = useDB((d) => d.cameras.find((x) => x.id === id))
  const zone = useDB((d) => d.zones.find((z) => z.id === c?.zoneId))
  const ap = useDB((d) => d.accessPoints.find((a) => a.id === c?.accessPointId))
  const clips = useDB((d) => d.clips.filter((x) => x.cameraId === id && !x.deletedAt))
  const incidents = useDB((d) => d.incidents.filter((i) => i.cameraId === id && !i.deletedAt))
  const history = useDB((d) => d.audit.filter((a) => a.entity.id === id || clips.some((x) => x.id === a.entity.id)))
  if (!c) return <Empty title="Camera not found" action={<Button variant="outline" onClick={() => router.push('/cameras')}>Back</Button>} />
  return (
    <div className="space-y-4">
      <Link href="/cameras" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" />Camera wall</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{c.name}</h1><StatusBadge status={c.status} />{c.recording && <Pill tone="danger">● Recording</Pill>}
        <div className="ml-auto flex gap-2"><Button variant="outline" onClick={() => openCameraFullscreen(c)}><Maximize2 className="size-4" />Full screen</Button><Button variant="outline" onClick={() => cameraForm(c)}><Pencil className="size-4" />Edit</Button><RowMenu actions={cameraActions(c, router)} className="size-9 border" /></div>
      </div>
      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Glass className="p-3"><CameraTile cam={c} className="aspect-video w-full" showMenu={false} /></Glass>
        <div className="space-y-4">
          <Glass className="p-5"><CardTitle>Camera</CardTitle><KV items={[['Zone', zone ? <Link key="z" href={`/zones/${zone.id}`} className="text-primary hover:underline">{zone.name}</Link> : '—'], ['Watches', ap?.name ?? '—'], ['Type', c.kind.toUpperCase()], ['Vendor', c.vendor], ['IP', <span key="ip" className="mono">{c.ip}</span>], ['Stream', `${c.resolution} @ ${c.fps} fps`], ['Analytics', c.analytics.join(', ')], ['Last frame', ago(c.lastFrameAt)], ['People in view', c.peopleCountAt ? `${c.peopleCount ?? 0} · ${ago(c.peopleCountAt)}` : '—']]} /><Button variant="outline" size="sm" className="mt-3" onClick={() => router.push(`/cameras/snapshots?camera=${c.id}`)}>Analyse a snapshot</Button></Glass>
          <Glass className="p-5"><CardTitle icon={Activity}>Health</CardTitle><div className="mb-1 flex justify-between text-xs"><span className="text-muted-foreground">Uptime (30 days)</span><b>{c.uptime.toFixed(2)}%</b></div><Meter value={c.uptime / 100} tone={c.uptime > 99 ? 'ok' : 'warn'} />{c.statusReason && <div className="mt-3 rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger">{c.statusReason}</div>}</Glass>
        </div>
      </div>
      <UrlTabs tabs={[
        { id: 'clips', label: 'Clips & evidence', count: clips.length, content: () => <Glass className="p-4">{clips.length === 0 ? <p className="text-sm text-muted-foreground">No clips saved from this camera. Use the ⋮ menu › Save clip.</p> : <div className="space-y-2">{clips.map((cl) => <div key={cl.id} className="flex items-center gap-3 rounded-lg border p-3"><button onClick={() => playClip(cl)} className="grid size-9 place-items-center rounded-lg bg-muted"><Film className="size-4" /></button><div className="min-w-0 flex-1"><div className="font-medium">{cl.label}</div><div className="text-xs text-muted-foreground">{dts(cl.from)} · saved by {cl.savedBy}</div></div>{cl.legalHold && <Pill tone="warn">legal hold</Pill>}<RowMenu actions={clipActions(cl)} /></div>)}</div>}</Glass> },
        { id: 'incidents', label: 'Incidents', count: incidents.length, content: () => <Glass className="p-4">{incidents.length === 0 ? <p className="text-sm text-muted-foreground">No incidents from this camera.</p> : <div className="space-y-2">{incidents.map((i) => <Link key={i.id} href={`/incidents/${i.id}`} className="flex items-center justify-between rounded-lg border p-3 text-sm hover:bg-muted"><span>#{i.number} {i.title}</span><StatusBadge status={i.status} /></Link>)}</div>}</Glass> },
        { id: 'activity', label: 'Activity', content: () => <AuditTable rows={history} compact exportName={`camera-${c.id}`} /> },
      ]} />
    </div>
  )
}
