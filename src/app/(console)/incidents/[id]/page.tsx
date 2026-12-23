'use client'

import * as React from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, CheckCircle2, UserPlus, ArrowUpCircle, CircleCheck, Film, Send, MapPin, Siren, MessageSquare, ShieldAlert, Clock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useDB, ROLE_LABEL } from '@/securedpd/data/store'
import { CardTitle, Empty, Glass, PersonCell, Pill, RowMenu, StatusBadge } from '@/securedpd/ui/kit'
import { CameraTile } from '@/securedpd/ui/camera-tile'
import { incidentActions, assignDialog, escalateDialog, closeDialog } from '@/securedpd/ui/incident-actions'
import { clipActions, playClip } from '@/securedpd/ui/camera-forms'
import { run } from '@/securedpd/ui/dialogs'
import { acknowledge, comment } from '@/securedpd/services/incidents'
import { INCIDENT_TYPES } from '@/securedpd/ui/incident-dialogs'
import { ago, dts } from '@/securedpd/lib/format'
import { cn } from '@/lib/utils'

const KIND_ICON = { created: Siren, status: CheckCircle2, comment: MessageSquare, escalation: ArrowUpCircle, evidence: Film, assignment: UserPlus, system: ShieldAlert }

function Countdown({ to }: { to: string }) {
  const [now, setNow] = React.useState(Date.now())
  React.useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  const ms = new Date(to).getTime() - now
  const abs = Math.abs(ms)
  const txt = `${String(Math.floor(abs / 3600000)).padStart(2, '0')}:${String(Math.floor((abs % 3600000) / 60000)).padStart(2, '0')}:${String(Math.floor((abs % 60000) / 1000)).padStart(2, '0')}`
  return <span className={cn('mono font-semibold', ms < 0 ? 'text-danger' : ms < 5 * 60000 ? 'text-warn' : 'text-ok')}>{ms < 0 ? `−${txt}` : txt}</span>
}

export default function IncidentDetail() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const i = useDB((d) => d.incidents.find((x) => x.id === id))
  const zone = useDB((d) => d.zones.find((z) => z.id === i?.zoneId))
  const cam = useDB((d) => d.cameras.find((c) => c.id === i?.cameraId))
  const clips = useDB((d) => d.clips.filter((c) => i?.clipIds.includes(c.id) && !c.deletedAt))
  const policy = useDB((d) => d.settings.escalation.find((p) => p.severity === i?.severity))
  const [text, setText] = React.useState('')
  if (!i) return <Empty title="Incident not found" action={<Button variant="outline" onClick={() => router.push('/incidents')}>Back</Button>} />
  const open = ['open', 'acknowledged', 'investigating'].includes(i.status)
  return (
    <div className="space-y-4">
      <Link href="/incidents" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" />Incidents</Link>
      <Glass className="p-5">
        <div className="flex flex-wrap items-start gap-4">
          <span className={cn('grid size-12 place-items-center rounded-2xl', i.severity === 'critical' || i.severity === 'high' ? 'bg-danger-bg text-danger' : 'bg-warn-bg text-warn')}><Siren className="size-6" /></span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">#{i.number} · {INCIDENT_TYPES.find(([t]) => t === i.type)?.[1]} · <StatusBadge status={i.severity} /><StatusBadge status={i.status} />{i.escalationLevel > 0 && <Pill tone="warn">Escalation level {i.escalationLevel + 1}</Pill>}</div>
            <h1 className="mt-1 text-2xl font-semibold tracking-[-0.02em]">{i.title}</h1>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{i.description}</p>
            <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-1"><MapPin className="size-3.5" />{zone?.name ?? 'No zone'}</span>
              <span>Raised {ago(i.createdAt)} by {i.source}</span>
              {open && <span className="flex items-center gap-1"><Clock className="size-3.5" />SLA <Countdown to={i.slaDue} /></span>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {i.status === 'open' && <Button onClick={() => run(() => acknowledge(i.id), { success: 'Acknowledged' })}><CheckCircle2 className="size-4" />Acknowledge</Button>}
            {open && <Button variant="outline" onClick={() => assignDialog(i)}><UserPlus className="size-4" />Assign</Button>}
            {open && <Button variant="outline" onClick={() => escalateDialog(i)}><ArrowUpCircle className="size-4" />Escalate</Button>}
            {open && <Button variant="outline" onClick={() => closeDialog(i, 'closed')}><CircleCheck className="size-4" />Close</Button>}
            <RowMenu actions={incidentActions(i, router, true)} className="size-9 border" />
          </div>
        </div>
      </Glass>
      <div className="grid gap-4 xl:grid-cols-[1.3fr_1fr]">
        <Glass className="p-5">
          <CardTitle icon={MessageSquare}>Timeline</CardTitle>
          <div className="relative space-y-4 before:absolute before:top-2 before:bottom-2 before:left-[15px] before:w-px before:bg-border">
            {i.timeline.map((t, k) => {
              const Icon = KIND_ICON[t.kind]
              return (
                <div key={k} className="relative flex gap-3">
                  <span className={cn('z-10 grid size-8 shrink-0 place-items-center rounded-full border bg-card-solid', t.kind === 'escalation' && 'text-warn', t.kind === 'created' && 'text-danger', t.kind === 'evidence' && 'text-info')}><Icon className="size-4" /></span>
                  <div className="min-w-0 flex-1 pt-1"><div className="text-sm"><b>{t.actor}</b> <span className="text-muted-foreground">· {dts(t.at)}</span></div><div className={cn('mt-1 text-sm', t.kind === 'comment' && 'rounded-lg bg-muted px-3 py-2')}>{t.text}</div></div>
                </div>
              )
            })}
          </div>
          <div className="mt-5 flex gap-2">
            <Textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a comment for the investigation…" rows={2} />
            <Button className="self-end" disabled={!text.trim()} onClick={async () => { if (await run(() => comment(i.id, text), { success: 'Comment added' })) setText('') }}><Send className="size-4" /></Button>
          </div>
        </Glass>
        <div className="space-y-4">
          {cam && <Glass className="p-3"><CameraTile cam={cam} className="aspect-video w-full" /></Glass>}
          <Glass className="p-5">
            <CardTitle icon={Film}>Evidence ({clips.length + (i.snapshotIds?.length ?? 0)})</CardTitle>
            {i.snapshotIds?.map((sid) => <SnapshotEvidence key={sid} id={sid} />)}
            {clips.length === 0 && !i.snapshotIds?.length ? <p className="text-sm text-muted-foreground">No clips attached. Use ⋮ › Attach evidence clip.</p> : clips.length === 0 ? null : clips.map((c) => <div key={c.id} className="mb-2 flex items-center gap-3 rounded-lg border p-2.5"><button onClick={() => playClip(c)} className="grid size-8 place-items-center rounded-lg bg-muted"><Film className="size-4" /></button><div className="min-w-0 flex-1 text-sm"><div className="truncate font-medium">{c.label}</div><div className="text-xs text-muted-foreground">{dts(c.from)} · {c.hash}</div></div>{c.legalHold && <Pill tone="warn">hold</Pill>}<RowMenu actions={clipActions(c)} /></div>)}
          </Glass>
          <Glass className="p-5">
            <CardTitle>People involved</CardTitle>
            <div className="space-y-2.5">{i.personIds.map((p) => <PersonCell key={p} id={p} />)}{!i.personIds.length && <p className="text-sm text-muted-foreground">No identified person.</p>}</div>
            {i.assigneeId && <div className="mt-4 border-t pt-3"><div className="mb-1.5 text-xs text-muted-foreground">Assigned to</div><PersonCell id={i.assigneeId} /></div>}
          </Glass>
          <Glass className="p-5">
            <CardTitle icon={ArrowUpCircle}>Escalation chain · {i.severity}</CardTitle>
            <div className="space-y-2">{policy?.steps.map((s, k) => (
              <div key={k} className={cn('flex items-center gap-3 rounded-lg border p-2.5 text-sm', k <= i.escalationLevel && 'border-warn/50 bg-warn-bg/40')}>
                <span className={cn('grid size-6 place-items-center rounded-full text-[11px] font-bold', k <= i.escalationLevel ? 'bg-warn text-white' : 'bg-muted')}>{k + 1}</span>
                <div className="flex-1"><div className="font-medium">{s.notifyRoles.map((r) => ROLE_LABEL[r]).join(', ')}</div><div className="text-xs text-muted-foreground">after {s.afterMinutes} min · {s.channels.join(', ')}</div></div>
                {k <= i.escalationLevel && <Pill tone="warn">notified</Pill>}
              </div>
            ))}</div>
          </Glass>
        </div>
      </div>
    </div>
  )
}

/** A camera snapshot attached by video analytics: shown only when asked (each view is logged). */
function SnapshotEvidence({ id }: { id: string }) {
  const [show, setShow] = React.useState(false)
  const [gone, setGone] = React.useState(false)
  if (gone) return <div className="mb-2 rounded-lg border p-2.5 text-xs text-muted-foreground">Camera snapshot no longer kept.</div>
  return (
    <div className="mb-2 rounded-lg border p-2.5">
      <div className="flex items-center justify-between text-sm"><span className="font-medium">Camera snapshot</span>{!show && <button className="text-xs font-medium text-primary hover:underline" onClick={() => setShow(true)}>Show snapshot</button>}</div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {show && <img src={`/api/v1/camera-snapshot/image/${id}`} alt="Camera snapshot" className="mt-2 w-full rounded-md border" onError={() => setGone(true)} />}
      <div className="mt-1 text-[11px] text-muted-foreground">Encrypted; viewing is recorded in the audit trail.</div>
    </div>
  )
}
