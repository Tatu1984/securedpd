'use client'

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { CardTitle, Empty, Glass, KV, PersonCell, RowMenu, StatusBadge } from '@/securedpd/ui/kit'
import { vehicleFormDialog, vehicleActions } from '@/securedpd/ui/vehicle-dialogs'
import { AuditTable } from '@/securedpd/ui/audit-list'
import { date, dts, ago } from '@/securedpd/lib/format'

export default function VehicleDetail() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const v = useDB((d) => d.vehicles.find((x) => x.id === id))
  const sessions = useDB((d) => d.vehicleSessions.filter((s) => s.vehicleId === id))
  const area = useDB((d) => d.parkingAreas.find((a) => a.id === v?.parkingAreaId))
  const history = useDB((d) => d.audit.filter((a) => a.entity.id === id))
  if (!v) return <Empty title="Vehicle not found" action={<Button variant="outline" onClick={() => router.push('/vehicles/register')}>Back</Button>} />
  return (
    <div className="space-y-4">
      <Link href="/vehicles/register" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" />Vehicle register</Link>
      {v.deletedAt && <div className="rounded-xl bg-danger-bg px-4 py-3 text-sm text-danger">Deleted {ago(v.deletedAt)} by {v.deletedBy}: “{v.deleteReason}”. Restore it from Audit › Deleted records.</div>}
      <Glass className="flex flex-wrap items-center gap-4 p-5">
        <span className="mono rounded-lg border-2 border-black bg-white px-3 py-1.5 text-2xl font-bold text-black">{v.plate}</span>
        <div className="flex-1"><div className="text-lg font-semibold">{v.color} {v.make} {v.model}</div><div className="text-sm text-muted-foreground capitalize">{v.kind.replace('_', '-')} · {area?.name}</div></div>
        <StatusBadge status={v.status} />
        <Button variant="outline" onClick={() => vehicleFormDialog({}, v)}><Pencil className="size-4" />Edit</Button>
        <RowMenu actions={vehicleActions(v, router, true)} className="size-9 border" />
      </Glass>
      <div className="grid gap-4 lg:grid-cols-2">
        <Glass className="p-5"><CardTitle>Authorisation</CardTitle><KV items={[['Authorised until', date(v.validTill)], ['Entry schedule', v.schedule.replace('_', ' ')], ['Default parking', area?.name], ['Status reason', v.statusReason ?? '—']]} /></Glass>
        <Glass className="p-5"><CardTitle>Mapped drivers</CardTitle><div className="space-y-2.5">{v.ownerIds.map((o) => <PersonCell key={o} id={o} />)}</div></Glass>
      </div>
      <Glass className="p-5">
        <CardTitle>Recent gate sessions</CardTitle>
        {sessions.length === 0 ? <p className="text-sm text-muted-foreground">No gate sessions recorded for this plate.</p> : (
          <div className="space-y-1.5">{sessions.slice(0, 10).map((s) => <Link key={s.id} href={`/vehicles/sessions/${s.id}`} className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm hover:bg-muted"><span>{dts(s.at)} · {s.direction} · {s.occupants.length} occupants</span><StatusBadge status={s.status} /></Link>)}</div>
        )}
      </Glass>
      <div><h2 className="mb-2 text-sm font-semibold">Record history</h2><AuditTable rows={history} compact exportName={`vehicle-${v.plate}`} /></div>
    </div>
  )
}
