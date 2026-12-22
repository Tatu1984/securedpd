'use client'

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, Check, LogIn, LogOut, Send, ShieldAlert, Car } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { Avatar, CardTitle, Empty, Glass, KV, Pill, RowMenu, StatusBadge, PersonCell } from '@/securedpd/ui/kit'
import { visitActions, QR, sendPassDialog } from '@/securedpd/ui/visitor-actions'
import { AuditTable } from '@/securedpd/ui/audit-list'
import { run } from '@/securedpd/ui/dialogs'
import { approveVisit, checkIn, checkOut, passStatus } from '@/securedpd/services/ops'
import { dt } from '@/securedpd/lib/format'

export default function VisitDetail() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const v = useDB((d) => d.visits.find((x) => x.id === id))
  const visitor = useDB((d) => d.visitors.find((x) => x.id === v?.visitorId))
  const zones = useDB((d) => d.zones)
  const escort = useDB((d) => d.employees.find((e) => e.id === v?.escortId))
  const history = useDB((d) => d.audit.filter((a) => a.entity.id === id))
  const presence = useDB((d) => d.presence.find((p) => p.visitId === id))
  if (!v || !visitor) return <Empty title="Visit not found" action={<Button variant="outline" onClick={() => router.push('/visitors')}>Back to visitors</Button>} />
  const ps = passStatus(v)
  return (
    <div className="space-y-4">
      <Link href="/visitors" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" />Visitors</Link>
      <Glass className="flex flex-wrap items-center gap-4 p-5">
        <Avatar name={visitor.name} size={60} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><h1 className="text-2xl font-semibold">{visitor.name}</h1><StatusBadge status={v.status} />{visitor.watchlist && <Pill tone="danger"><ShieldAlert className="size-3" />Watchlist</Pill>}</div>
          <div className="text-sm text-muted-foreground">{visitor.company} · {v.purpose} · {v.date} {v.start}–{v.end}</div>
          {visitor.watchlist && <div className="mt-1 text-sm text-danger">{visitor.watchlistNote}</div>}
        </div>
        <div className="flex flex-wrap gap-2">
          {v.status === 'pending' && <Button onClick={() => run(() => approveVisit(v.id), { success: 'Visit approved' })}><Check className="size-4" />Approve</Button>}
          {v.status === 'approved' && <Button onClick={() => run(() => checkIn(v.id), { success: `${visitor.name} checked in` })}><LogIn className="size-4" />Check in</Button>}
          {v.status === 'checked_in' && <Button onClick={() => run(() => checkOut(v.id), { success: `${visitor.name} checked out` })}><LogOut className="size-4" />Check out</Button>}
          {['approved', 'checked_in'].includes(v.status) && <Button variant="outline" onClick={() => sendPassDialog(v)}><Send className="size-4" />Send pass</Button>}
          <RowMenu actions={visitActions(v, router, { inDetail: true })} className="size-9 border" />
        </div>
      </Glass>
      <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
        <Glass className="flex flex-col items-center gap-3 p-6">
          <QR value={`${typeof location !== 'undefined' ? location.origin : ''}/pass/${v.id}?c=${v.passCode}`} size={190} />
          <div className="mono text-lg font-semibold tracking-widest">{v.passCode}</div>
          <Pill tone={ps.valid ? 'ok' : 'danger'}>{ps.label}</Pill>
          <div className="text-xs text-muted-foreground">{v.passSentVia.length ? `Sent via ${v.passSentVia.join(', ')}` : 'Pass not sent yet'}</div>
        </Glass>
        <Glass className="p-5">
          <CardTitle>Visit details</CardTitle>
          <KV items={[
            ['Host', <PersonCell key="h" id={v.hostId} />], ['Escort', escort ? escort.name : 'None'],
            ['Mobile', visitor.phone], ['Email', visitor.email || '—'], ['ID document', `${visitor.idType} ••••${visitor.idLast4}`], ['Previous visits', visitor.visits],
            ['Checked in', dt(v.checkInAt)], ['Checked out', dt(v.checkOutAt)],
            ['Vehicle', v.vehiclePlate ? <span key="p" className="mono flex items-center gap-1"><Car className="size-3.5" />{v.vehiclePlate}</span> : '—'],
            ['Last seen', presence ? `${zones.find((z) => z.id === presence.zoneId)?.name} (${presence.confidence})` : '—'],
          ]} />
          <div className="mt-4"><div className="mb-1.5 text-xs text-muted-foreground">Allowed zones</div><div className="flex flex-wrap gap-1.5">{v.zoneIds.map((z) => <Pill key={z} tone="info">{zones.find((x) => x.id === z)?.name}</Pill>)}</div></div>
        </Glass>
      </div>
      <div><h2 className="mb-2 text-sm font-semibold">Visit history</h2><AuditTable rows={history} compact exportName={`visit-${v.passCode}`} /></div>
    </div>
  )
}
