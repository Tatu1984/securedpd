'use client'

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, Pencil, ShieldAlert, ShieldOff, Trash2, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { Avatar, CardTitle, Empty, Glass, KV, Pill, RowMenu, StatusBadge } from '@/securedpd/ui/kit'
import { registerVisitDialog } from '@/securedpd/ui/visitor-actions'
import { askReason, openForm, run } from '@/securedpd/ui/dialogs'
import { setWatchlist, updateVisitor, deleteVisitor } from '@/securedpd/services/ops'
import { AuditTable } from '@/securedpd/ui/audit-list'
import { date } from '@/securedpd/lib/format'

export default function VisitorProfile() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const v = useDB((d) => d.visitors.find((x) => x.id === id))
  const visits = useDB((d) => d.visits.filter((x) => x.visitorId === id && !x.deletedAt))
  const employees = useDB((d) => d.employees)
  const history = useDB((d) => d.audit.filter((a) => a.entity.id === id))
  if (!v) return <Empty title="Visitor not found" action={<Button variant="outline" onClick={() => router.push('/visitors')}>Back</Button>} />
  const edit = () => openForm({ title: `Edit ${v.name}`, wide: true, fields: [{ name: 'name', label: 'Name', required: true }, { name: 'phone', label: 'Mobile', type: 'tel', required: true }, { name: 'email', label: 'Email', type: 'email' }, { name: 'company', label: 'Company' }, { name: 'idType', label: 'ID document', type: 'select', options: ['Aadhaar', 'PAN', 'Passport', 'Driving Licence', 'Voter ID'].map((x) => ({ value: x, label: x })) }, { name: 'idLast4', label: 'ID last 4', pattern: /^\d{4}$/, patternMessage: '4 digits' }], initial: v, onSubmit: (x) => run(() => updateVisitor(v.id, x), { success: 'Visitor updated' }) })
  return (
    <div className="space-y-4">
      <Link href="/visitors/register" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" />Visitor register</Link>
      {v.deletedAt && <div className="rounded-xl bg-danger-bg px-4 py-3 text-sm text-danger">Deleted by {v.deletedBy}: “{v.deleteReason}”</div>}
      <Glass className="flex flex-wrap items-center gap-4 p-5">
        <Avatar name={v.name} size={60} />
        <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><h1 className="text-2xl font-semibold">{v.name}</h1>{v.watchlist && <Pill tone="danger"><ShieldAlert className="size-3" />Watchlist</Pill>}</div><div className="text-sm text-muted-foreground">{v.company} · {v.visits} visits</div></div>
        <Button variant="outline" onClick={edit}><Pencil className="size-4" />Edit</Button>
        <Button onClick={() => registerVisitDialog(router, { visitorId: v.id })}><UserPlus className="size-4" />New visit</Button>
        <RowMenu className="size-9 border" actions={[
          v.watchlist
            ? { label: 'Remove from watchlist…', icon: ShieldOff, onSelect: async () => { const r = await askReason({ title: 'Remove from watchlist?', confirmText: 'Remove' }); if (r) run(() => setWatchlist(v.id, false, r), { success: 'Removed from watchlist' }) } }
            : { label: 'Add to watchlist…', icon: ShieldAlert, onSelect: async () => { const r = await askReason({ title: `Add ${v.name} to the watchlist?`, description: 'Future visits are held until Security approves.', confirmText: 'Add to watchlist', destructive: true }); if (r) run(() => setWatchlist(v.id, true, r), { success: 'Added to watchlist' }) } },
          { label: 'Delete visitor record…', icon: Trash2, destructive: true, separatorBefore: true, onSelect: async () => { const r = await askReason({ title: `Delete ${v.name}?`, description: 'Use for data-principal erasure requests. The deletion is logged and restorable with approval.', confirmText: 'Delete', destructive: true }); if (r && await run(() => deleteVisitor(v.id, r), { success: 'Visitor deleted' })) router.push('/visitors/register') } },
        ]} />
      </Glass>
      <div className="grid gap-4 lg:grid-cols-[1fr_1.6fr]">
        <Glass className="p-5"><CardTitle>Details</CardTitle><KV cols={1} items={[['Mobile', v.phone], ['Email', v.email || '—'], ['ID document', `${v.idType} ••••${v.idLast4}`], ['First registered', date(v.createdAt)], ['Watchlist note', v.watchlistNote ?? '—']]} /></Glass>
        <Glass className="p-5">
          <CardTitle>Visits</CardTitle>
          <div className="space-y-2">
            {visits.map((x) => <Link key={x.id} href={`/visitors/${x.id}`} className="flex items-center justify-between rounded-lg border p-3 text-sm hover:bg-muted"><span><span className="block font-medium">{x.purpose}</span><span className="text-xs text-muted-foreground">{x.date} {x.start}–{x.end} · host {employees.find((e) => e.id === x.hostId)?.name}</span></span><StatusBadge status={x.status} /></Link>)}
            {!visits.length && <p className="text-sm text-muted-foreground">No visits yet.</p>}
          </div>
        </Glass>
      </div>
      <AuditTable rows={history} compact exportName={`visitor-${v.id}`} />
    </div>
  )
}
