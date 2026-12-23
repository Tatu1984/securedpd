'use client'

import * as React from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { IdCard, UserPlus, LogIn, Clock, ShieldAlert, Users, LogOut, Check, QrCode } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB, usePersona } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { Avatar, Kpi, ModuleNav, PageHeader, PersonCell, Pill, StatusBadge } from '@/securedpd/ui/kit'
import { ToggleGroup } from '@/securedpd/ui/toggle-group'
import { registerVisitDialog, visitActions, showPass } from '@/securedpd/ui/visitor-actions'
import { run } from '@/securedpd/ui/dialogs'
import { approveVisit, checkIn, checkOut } from '@/securedpd/services/ops'
import type { Visit } from '@/securedpd/data/types'
import { useNow } from '@/securedpd/ui/use-now'

export default function VisitorsToday() {
  const router = useRouter()
  const sp = useSearchParams()
  const persona = usePersona()
  const visits = useDB((d) => d.visits.filter((v) => !v.deletedAt))
  const visitors = useDB((d) => d.visitors)
  const employees = useDB((d) => d.employees)
  const now = useNow()
  const today = new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10)
  const mine = persona.role === 'employee' || persona.role === 'reporting_manager'
  const scoped = mine ? visits.filter((v) => v.hostId === persona.employeeId) : visits
  const todays = scoped.filter((v) => v.date === today || v.status === 'checked_in')
  const [view, setView] = React.useState('all')
  const opened = React.useRef(false)
  React.useEffect(() => { if (sp.get('new') === '1' && !opened.current) { opened.current = true; registerVisitDialog(router) } }, [sp, router])

  const shown = todays.filter((v) => view === 'all' || (view === 'expected' ? v.status === 'approved' : view === 'onsite' ? v.status === 'checked_in' : view === 'pending' ? v.status === 'pending' : ['checked_out', 'rejected', 'revoked', 'cancelled', 'expired'].includes(v.status)))
  const visitor = (v: Visit) => visitors.find((x) => x.id === v.visitorId)
  const d_host = (id: string) => employees.find((e) => e.id === id)?.name
  const pendingAll = scoped.filter((v) => v.status === 'pending')

  return (
    <div>
      <PageHeader
        title={mine ? 'My visitors' : 'Visitors today'}
        description={mine ? 'Invite guests and approve visits you host.' : 'Register visitors, approve visits, check people in and out. Passes are signed QR codes that expire automatically.'}
        actions={<Button onClick={() => registerVisitDialog(router, mine ? { hostId: persona.employeeId } : {})}><UserPlus className="size-4" />{mine ? 'Invite a visitor' : 'Register visitor'}</Button>}
      >
        {!mine && <ModuleNav base="/visitors" />}
      </PageHeader>

      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Expected today" value={todays.filter((v) => v.status === 'approved').length} icon={Clock} tone="info" />
        <Kpi label="On site now" value={todays.filter((v) => v.status === 'checked_in').length} icon={Users} tone="ok" />
        <Kpi label="Awaiting approval" value={pendingAll.length} icon={IdCard} tone="warn" />
        <Kpi label="Watchlist holds" value={scoped.filter((v) => v.status === 'pending' && visitor(v)?.watchlist).length} icon={ShieldAlert} tone="danger" href="/visitors/watchlist" />
      </div>

      {pendingAll.length > 0 && (
        <div className="mb-4 space-y-2">
          {pendingAll.slice(0, 3).map((v) => (
            <div key={v.id} className="glass flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3">
              <Avatar name={visitor(v)?.name ?? '?'} size={34} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold">{visitor(v)?.name} <span className="font-normal text-muted-foreground">· {visitor(v)?.company}</span>{visitor(v)?.watchlist && <Pill tone="danger" className="ml-2"><ShieldAlert className="size-3" />Watchlist</Pill>}</div>
                <div className="text-xs text-muted-foreground">{v.purpose} · {v.date} {v.start}–{v.end} · waiting for approval</div>
              </div>
              <Button size="sm" onClick={() => run(() => approveVisit(v.id), { success: 'Visit approved' })}><Check className="size-4" />Approve</Button>
              <Button size="sm" variant="outline" onClick={() => router.push(`/visitors/${v.id}`)}>Review</Button>
            </div>
          ))}
        </div>
      )}

      <DataTable<Visit>
        title={<ToggleGroup value={view} onChange={setView} items={[{ value: 'all', label: `All (${todays.length})` }, { value: 'expected', label: 'Expected' }, { value: 'onsite', label: 'On site' }, { value: 'pending', label: 'Pending' }, { value: 'done', label: 'Completed' }]} />}
        rows={shown}
        exportName="visitors-today"
        exportRow={(v) => ({ visitor: visitor(v)?.name, company: visitor(v)?.company, phone: visitor(v)?.phone, host: d_host(v.hostId), purpose: v.purpose, date: v.date, window: `${v.start}-${v.end}`, status: v.status, pass: v.passCode, checkIn: v.checkInAt, checkOut: v.checkOutAt })}
        search={{ placeholder: 'Search visitor, company, pass code…', text: (v) => `${visitor(v)?.name} ${visitor(v)?.company} ${v.passCode} ${v.purpose}` }}
        columns={[
          { key: 'visitor', header: 'Visitor', cell: (v) => <span className="flex items-center gap-2.5"><Avatar name={visitor(v)?.name ?? '?'} size={30} /><span><span className="block font-medium leading-tight">{visitor(v)?.name}{visitor(v)?.watchlist && <ShieldAlert className="ml-1 inline size-3.5 text-danger" />}</span><span className="text-xs text-muted-foreground">{visitor(v)?.company}</span></span></span>, sort: (v) => visitor(v)?.name ?? '' },
          { key: 'host', header: 'Host', cell: (v) => <PersonCell id={v.hostId} /> },
          { key: 'purpose', header: 'Purpose', cell: (v) => <span className="text-sm">{v.purpose}</span>, hideable: true },
          { key: 'window', header: 'Window', cell: (v) => <span className="text-sm">{v.start}–{v.end}{v.date !== today && <span className="block text-xs text-muted-foreground">{v.date}</span>}</span>, sort: (v) => v.date + v.start },
          { key: 'pass', header: 'Pass', cell: (v) => <button className="mono flex items-center gap-1 text-xs hover:text-primary" onClick={(e) => { e.stopPropagation(); showPass(v) }}><QrCode className="size-3.5" />{v.passCode}</button>, hideable: true },
          { key: 'status', header: 'Status', cell: (v) => <StatusBadge status={v.status} />, sort: (v) => v.status },
          { key: 'quick', header: '', cell: (v) => v.status === 'approved' ? <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); run(() => checkIn(v.id), { success: `${visitor(v)?.name} checked in` }) }}><LogIn className="size-3.5" />Check in</Button> : v.status === 'checked_in' ? <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); run(() => checkOut(v.id), { success: `${visitor(v)?.name} checked out` }) }}><LogOut className="size-3.5" />Check out</Button> : null },
        ]}
        onRowClick={(v) => router.push(`/visitors/${v.id}`)}
        rowActions={(v) => visitActions(v, router)}
        empty={{ title: 'No visitors for today', description: 'Register a visitor to issue a pass.', action: <Button onClick={() => registerVisitDialog(router)}><UserPlus className="size-4" />Register visitor</Button> }}
      />
    </div>
  )
}
