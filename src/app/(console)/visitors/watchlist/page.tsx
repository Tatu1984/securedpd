'use client'

import { useRouter } from 'next/navigation'
import { ShieldAlert, ShieldOff, Eye, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { Avatar, ModuleNav, PageHeader, Pill } from '@/securedpd/ui/kit'
import { askReason, openForm, run } from '@/securedpd/ui/dialogs'
import { setWatchlist } from '@/securedpd/services/ops'
import { ago } from '@/securedpd/lib/format'
import type { Visitor } from '@/securedpd/data/types'

export default function Watchlist() {
  const router = useRouter()
  const all = useDB((d) => d.visitors.filter((v) => !v.deletedAt))
  const list = all.filter((v) => v.watchlist)
  return (
    <div>
      <PageHeader
        title="Visitor watchlist"
        description="Watchlisted visitors can still be registered, but their visits are held until Security approves. Use only under the approved policy."
        actions={<Button onClick={() => openForm({ title: 'Add a visitor to the watchlist', fields: [{ name: 'id', label: 'Visitor', type: 'select', required: true, options: all.filter((v) => !v.watchlist).map((v) => ({ value: v.id, label: v.name, hint: v.company })) }, { name: 'note', label: 'Reason (shown to reception and security)', type: 'textarea', required: true }], submitText: 'Add to watchlist', destructive: true, onSubmit: (x) => run(() => setWatchlist(String(x.id), true, String(x.note)), { success: 'Added to watchlist', description: 'Upcoming visits are now held for Security' }) })}><Plus className="size-4" />Add to watchlist</Button>}
      >
        <ModuleNav base="/visitors" />
      </PageHeader>
      <DataTable<Visitor>
        rows={list}
        exportName="visitor-watchlist"
        search={{ placeholder: 'Search name, company, phone…', text: (v) => `${v.name} ${v.company} ${v.phone}` }}
        columns={[
          { key: 'name', header: 'Visitor', cell: (v) => <span className="flex items-center gap-2.5"><Avatar name={v.name} size={30} /><span><span className="block font-medium">{v.name}</span><span className="text-xs text-muted-foreground">{v.company} · {v.phone}</span></span></span> },
          { key: 'note', header: 'Reason', cell: (v) => <span className="text-sm">{v.watchlistNote}</span> },
          { key: 'flag', header: '', cell: () => <Pill tone="danger"><ShieldAlert className="size-3" />Watchlist</Pill> },
          { key: 'upd', header: 'Updated', cell: (v) => <span className="text-xs text-muted-foreground">{ago(v.updatedAt)}</span> },
        ]}
        onRowClick={(v) => router.push(`/visitors/people/${v.id}`)}
        rowActions={(v) => [
          { label: 'Visitor profile', icon: Eye, onSelect: () => router.push(`/visitors/people/${v.id}`) },
          { label: 'Remove from watchlist…', icon: ShieldOff, onSelect: async () => { const r = await askReason({ title: `Remove ${v.name} from the watchlist?`, confirmText: 'Remove' }); if (r) run(() => setWatchlist(v.id, false, r), { success: 'Removed from watchlist' }) } },
        ]}
        empty={{ title: 'Watchlist is empty', description: 'No visitors are currently flagged.' }}
      />
    </div>
  )
}
