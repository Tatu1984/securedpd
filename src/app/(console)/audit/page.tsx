'use client'

import * as React from 'react'
import type { AuditRecord } from '@/securedpd/data/types'
import { toast } from 'sonner'

import { useSearchParams } from 'next/navigation'
import { ScrollText, Trash2, Eye, Download, History, Loader2 } from 'lucide-react'
import { useDB } from '@/securedpd/data/store'
import { Kpi, ModuleNav, PageHeader } from '@/securedpd/ui/kit'
import { AuditTable } from '@/securedpd/ui/audit-list'
import { Button } from '@/components/ui/button'
import { useRouter } from 'next/navigation'
import { useNow } from '@/securedpd/ui/use-now'

export default function AuditTrail() {
  const sp = useSearchParams()
  const router = useRouter()
  const live = useDB((d) => d.audit)
  // Older records come from the archive on request (the console holds the newest ones).
  const [older, setOlder] = React.useState<AuditRecord[]>([])
  const [loading, setLoading] = React.useState(false)
  const [end, setEnd] = React.useState(false)
  const audit = React.useMemo(() => (older.length ? [...older.slice().reverse(), ...live] : live), [older, live])
  const firstSeq = audit[0]?.seq ?? 1
  const loadOlder = async () => {
    setLoading(true)
    try {
      const r = await fetch(`/api/v1/audit/history?before=${firstSeq}&limit=500`)
      const b = await r.json()
      if (!r.ok) throw new Error(b.error)
      if (!b.records.length) setEnd(true)
      setOlder((o) => [...o, ...b.records])
    } catch (e) { toast.error('Could not load older records', { description: (e as Error).message }) } finally { setLoading(false) }
  }
  const risks = useDB((d) => d.risks.filter((r) => r.status === 'open').length)
  const now = useNow()
  const dayAgo = new Date(now - 86400_000).toISOString()
  const recent = audit.filter((a) => a.at > dayAgo)
  return (
    <div>
      <PageHeader title="Audit trail" description="Who did what, to which record, when, from which IP address and device — with before/after values. Append-only and hash-chained; no role can edit or delete it (BR-015)." actions={<Button variant="outline" onClick={() => router.push('/reports?type=audit')}><Download className="size-4" />Audit report</Button>}>
        <ModuleNav base="/audit" counts={{ '/audit/risk': risks }} />
      </PageHeader>
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Records (all time)" value={live.length ? live[live.length - 1].seq : 0} icon={ScrollText} tone="info" />
        <Kpi label="Actions in 24 h" value={recent.length} icon={ScrollText} tone="ok" />
        <Kpi label="Deletions in 24 h" value={recent.filter((a) => a.action === 'DELETE').length} icon={Trash2} tone="warn" href="/audit/deleted" />
        <Kpi label="Sensitive views in 24 h" value={recent.filter((a) => a.sensitive).length} icon={Eye} tone="violet" href="/audit/sensitive" />
      </div>
      <AuditTable rows={audit} exportName="audit-trail" pageSize={15} initialQuery={sp.get('q') ?? undefined} key={sp.get('q') ?? ''} />
      {firstSeq > 1 && !end && <div className="mt-3 flex items-center gap-3 text-xs text-muted-foreground"><Button variant="outline" size="sm" onClick={loadOlder} disabled={loading}>{loading ? <Loader2 className="size-4 animate-spin" /> : <History className="size-4" />}Load older records</Button>Showing records from #{firstSeq}. Older ones are in the archive.</div>}
    </div>
  )
}
