'use client'

import { useSearchParams } from 'next/navigation'
import { ScrollText, Trash2, Eye, Download } from 'lucide-react'
import { useDB } from '@/securedpd/data/store'
import { Kpi, ModuleNav, PageHeader } from '@/securedpd/ui/kit'
import { AuditTable } from '@/securedpd/ui/audit-list'
import { Button } from '@/components/ui/button'
import { useRouter } from 'next/navigation'

export default function AuditTrail() {
  const sp = useSearchParams()
  const router = useRouter()
  const audit = useDB((d) => d.audit)
  const risks = useDB((d) => d.risks.filter((r) => r.status === 'open').length)
  const dayAgo = new Date(Date.now() - 86400_000).toISOString()
  const recent = audit.filter((a) => a.at > dayAgo)
  return (
    <div>
      <PageHeader title="Audit trail" description="Who did what, to which record, when, from which IP address and device — with before/after values. Append-only and hash-chained; no role can edit or delete it (BR-015)." actions={<Button variant="outline" onClick={() => router.push('/reports?type=audit')}><Download className="size-4" />Audit report</Button>}>
        <ModuleNav base="/audit" counts={{ '/audit/risk': risks }} />
      </PageHeader>
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Records (all time)" value={audit.length} icon={ScrollText} tone="info" />
        <Kpi label="Actions in 24 h" value={recent.length} icon={ScrollText} tone="ok" />
        <Kpi label="Deletions in 24 h" value={recent.filter((a) => a.action === 'DELETE').length} icon={Trash2} tone="warn" href="/audit/deleted" />
        <Kpi label="Sensitive views in 24 h" value={recent.filter((a) => a.sensitive).length} icon={Eye} tone="violet" href="/audit/sensitive" />
      </div>
      <AuditTable rows={audit} exportName="audit-trail" pageSize={15} initialQuery={sp.get('q') ?? undefined} key={sp.get('q') ?? ''} />
    </div>
  )
}
