'use client'

import * as React from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, Check, X, ScanFace, UserRound, Sun, CircleAlert, LogOut, ScanLine } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB, db } from '@/securedpd/data/store'
import { Avatar, CardTitle, Empty, Glass, KV, Meter, Pill, RowMenu, StatusBadge } from '@/securedpd/ui/kit'
import { sessionActions, denySession } from '@/securedpd/ui/vehicle-session-actions'
import { AuditTable } from '@/securedpd/ui/audit-list'
import { openForm, run } from '@/securedpd/ui/dialogs'
import { manualDecision, markExit, seatLabel } from '@/securedpd/services/vehicles'
import { dts, ago } from '@/securedpd/lib/format'
import { cn } from '@/lib/utils'
import type { VehicleSession } from '@/securedpd/data/types'

function approveWithLinks(s: VehicleSession) {
  const d = db()
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
  const unresolved = s.occupants.map((o, i) => ({ o, i })).filter(({ o }) => o.status !== 'verified')
  const options = [
    ...d.visits.filter((v) => v.date === today && ['approved', 'checked_in'].includes(v.status)).map((v) => ({ value: v.id, label: `Visitor: ${d.visitors.find((x) => x.id === v.visitorId)?.name}`, hint: v.passCode })),
    ...d.employees.filter((e) => e.status === 'active' && !e.deletedAt).map((e) => ({ value: e.id, label: e.name, hint: e.empId })),
  ]
  return openForm({
    title: `Approve entry for ${s.plate}`, wide: true,
    description: 'Link each unverified occupant to the person you verified (employee ID card or visitor pass). Every link and the note are recorded in the audit trail.',
    fields: [
      ...unresolved.map(({ o, i }) => ({ name: `occ_${i}`, label: `${seatLabel(o.seat)} — verified as`, type: 'select' as const, required: true, colSpan: 2 as const, options })),
      { name: 'note', label: 'How did you verify them?', type: 'textarea', required: true, colSpan: 2 },
    ],
    submitText: 'Approve & open barrier',
    onSubmit: (v) => {
      const links: Record<number, string> = {}
      unresolved.forEach(({ i }) => { links[i] = String(v[`occ_${i}`]) })
      return run(() => manualDecision(s.id, true, String(v.note), links), { success: `${s.plate} approved`, description: 'Barrier opened · bay assigned' })
    },
  })
}

export default function SessionDetail() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const s = useDB((d) => d.vehicleSessions.find((x) => x.id === id))
  const v = useDB((d) => d.vehicles.find((x) => x.id === s?.vehicleId))
  const employees = useDB((d) => d.employees)
  const visits = useDB((d) => d.visits)
  const visitors = useDB((d) => d.visitors)
  const thresholds = useDB((d) => d.settings.thresholds)
  const history = useDB((d) => d.audit.filter((a) => a.entity.id === id))
  if (!s) return <Empty title="Gate session not found" action={<Button variant="outline" onClick={() => router.push('/vehicles')}>Back</Button>} />
  return (
    <div className="space-y-4">
      <Link href="/vehicles" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" />Gate sessions</Link>
      <div className="flex flex-wrap items-center gap-3">
        <span className="mono rounded-lg border-2 border-black bg-white px-3 py-1 text-xl font-bold text-black">{s.plate}</span>
        <StatusBadge status={s.status} label={s.status === 'manual_review' ? 'Held — needs a decision' : undefined} />
        <span className="text-sm text-muted-foreground">{dts(s.at)} · {ago(s.at)} · {s.direction === 'in' ? 'Entry' : 'Exit'}</span>
        <div className="ml-auto flex gap-2">
          {s.status === 'manual_review' && <><Button onClick={() => approveWithLinks(s)}><Check className="size-4" />Approve entry</Button><Button variant="destructive" onClick={() => denySession(s)}><X className="size-4" />Refuse</Button></>}
          {['allowed', 'manual_approved'].includes(s.status) && <Button variant="outline" onClick={() => run(() => markExit(s.id), { success: `${s.plate} exited` })}><LogOut className="size-4" />Record exit</Button>}
          <RowMenu actions={sessionActions(s, router, { inDetail: true })} className="size-9 border" />
        </div>
      </div>
      {s.reasons.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-warn/40 bg-warn-bg px-4 py-3 text-sm text-warn"><CircleAlert className="size-4" /><b>Why it was held:</b>{s.reasons.map((r) => <Pill key={r} tone="warn">{r}</Pill>)}</div>
      )}
      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Glass className="p-4">
          <CardTitle icon={ScanLine}>Gate 2 cameras · ANPR + occupant view</CardTitle>
          <div className="relative overflow-hidden rounded-xl bg-black">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/securedpd/cams/1.jpg" alt="Gate camera" className="aspect-video w-full object-cover" />
            <div className="absolute rounded-md border-2 border-[#34f5a8] shadow-[0_0_18px_rgba(52,245,168,.45)]" style={{ left: '34%', top: '50%', width: '32%', height: '26%' }}>
              <em className="absolute -top-[22px] -left-[2px] rounded bg-[#34f5a8] px-1.5 text-[11px] font-bold whitespace-nowrap text-[#062b1c] not-italic">{s.plate} · {Math.round(s.plateConfidence * 100)}%</em>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-3 text-xs">
            <div className="rounded-lg border p-2"><div className="text-muted-foreground">Plate read</div><div className="mono mt-1 font-semibold">{s.plate}</div><Meter className="mt-1.5" value={s.plateConfidence} tone={s.plateConfidence >= thresholds.alpr ? 'ok' : 'warn'} /></div>
            <div className="rounded-lg border p-2"><div className="text-muted-foreground">Vehicle</div><div className="mt-1 font-semibold">{v ? `${v.color} ${v.make} ${v.model}` : 'Not registered'}</div>{v && <StatusBadge status={v.status} className="mt-1" />}</div>
            <div className="rounded-lg border p-2"><div className="text-muted-foreground">Decision</div><div className="mt-1 font-semibold">{s.decidedBy ?? 'Pending officer'}</div><div className="text-muted-foreground">{s.bayId ? `Bay ${s.bayId}` : 'No bay yet'}</div></div>
          </div>
        </Glass>
        <Glass className="p-4">
          <CardTitle icon={ScanFace}>Occupants ({s.occupants.length})</CardTitle>
          <div className="space-y-2.5">
            {s.occupants.map((o, i) => {
              const e = employees.find((x) => x.id === o.personId)
              const visit = visits.find((x) => x.id === o.visitId)
              const vis = visitors.find((x) => x.id === visit?.visitorId)
              const bad = o.status !== 'verified' && o.status !== 'visitor'
              return (
                <div key={i} className={cn('rounded-xl border p-3', bad && 'border-warn/50 bg-warn-bg/40')}>
                  <div className="flex items-center gap-3">
                    {e ? <Avatar name={e.name} hue={e.avatarHue} size={36} /> : vis ? <Avatar name={vis.name} size={36} /> : <span className="grid size-9 place-items-center rounded-full bg-muted"><UserRound className="size-4 text-muted-foreground" /></span>}
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold">{e ? <Link href={`/people/${e.id}`} className="hover:underline">{e.name}</Link> : vis ? `${vis.name} (visitor)` : o.status === 'unknown' ? 'Unidentified person' : 'Possible match'}</div>
                      <div className="text-xs text-muted-foreground">{seatLabel(o.seat)}{o.note ? ` · ${o.note}` : ''}</div>
                    </div>
                    <StatusBadge status={o.status} label={o.status === 'low_confidence' ? 'Low confidence' : undefined} />
                  </div>
                  {o.captureId && s.status === 'manual_review' && <CapturedFace id={o.captureId} />}
                  <div className="mt-2.5 grid grid-cols-2 gap-3 text-[11px] text-muted-foreground">
                    <div>Match {Math.round(o.confidence * 100)}% (needs {Math.round(thresholds.faceMatch * 100)}%)<Meter value={o.confidence} tone={o.confidence >= thresholds.faceMatch ? 'ok' : 'danger'} /></div>
                    <div className="flex flex-col"><span className="flex items-center gap-1"><Sun className="size-3" />Image quality {Math.round(o.quality * 100)}%</span><Meter value={o.quality} tone={o.quality >= thresholds.quality ? 'ok' : 'danger'} /></div>
                  </div>
                </div>
              )
            })}
          </div>
          {s.decisionNote && <div className="mt-3 rounded-lg bg-muted px-3 py-2 text-xs"><b>Officer note:</b> {s.decisionNote}</div>}
        </Glass>
      </div>
      {v && <Glass className="p-4"><CardTitle>Registered vehicle</CardTitle><KV cols={3} items={[['Plate', v.plate], ['Make / model', `${v.make} ${v.model}`], ['Authorised until', dts(v.validTill)], ['Entry schedule', v.schedule.replace('_', ' ')], ['Owners', v.ownerIds.map((o) => employees.find((e) => e.id === o)?.name).join(', ')], ['Status', v.status]]} /></Glass>}
      <div><h2 className="mb-2 text-sm font-semibold">Decision trail</h2><AuditTable rows={history} compact exportName={`gate-session-${s.plate}`} /></div>
    </div>
  )
}

/** The face the gate camera captured, shown only when the officer asks (each view is logged). */
function CapturedFace({ id }: { id: string }) {
  const [show, setShow] = React.useState(false)
  const [gone, setGone] = React.useState(false)
  if (gone) return <div className="mt-2 text-[11px] text-muted-foreground">The captured face is no longer kept.</div>
  return show ? (
    <div className="mt-2.5 flex items-center gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/api/v1/biometrics/capture/${id}`} alt="Face captured at the gate" className="size-24 rounded-lg border object-cover" onError={() => setGone(true)} />
      <span className="text-[11px] text-muted-foreground">Captured at the gate. Compare with the person before deciding. This view was recorded in the audit trail.</span>
    </div>
  ) : (
    <button className="mt-2 text-xs font-medium text-primary hover:underline" onClick={() => setShow(true)}>Show captured face</button>
  )
}
