'use client'

import { Eye, Users } from 'lucide-react'
import { useDB } from '@/securedpd/data/store'
import { Avatar, CardTitle, Glass, ModuleNav, PageHeader, Pill } from '@/securedpd/ui/kit'
import { AuditTable } from '@/securedpd/ui/audit-list'

export default function SensitiveAccess() {
  const rows = useDB((d) => d.audit.filter((a) => a.sensitive))
  const byUser = Object.entries(rows.reduce<Record<string, { n: number; exports: number }>>((a, r) => { a[r.actor.name] = a[r.actor.name] ?? { n: 0, exports: 0 }; a[r.actor.name].n++; if (r.action === 'EXPORT') a[r.actor.name].exports++; return a }, {})).sort((a, b) => b[1].n - a[1].n)
  return (
    <div>
      <PageHeader title="Sensitive data access" description="Every view of biometric images, CCTV footage and location history, and every export — so access to personal data is accountable under the DPDP Act.">
        <ModuleNav base="/audit" />
      </PageHeader>
      <div className="grid gap-4 xl:grid-cols-[320px_1fr]">
        <Glass className="p-5">
          <CardTitle icon={Users}>By person</CardTitle>
          <div className="space-y-2">{byUser.map(([name, v]) => <div key={name} className="flex items-center gap-2 text-sm"><Avatar name={name} size={26} /><span className="flex-1 truncate">{name}</span><Pill tone="violet"><Eye className="size-3" />{v.n}</Pill>{v.exports > 0 && <Pill tone="warn">{v.exports} exports</Pill>}</div>)}</div>
        </Glass>
        <AuditTable rows={rows} exportName="sensitive-access" />
      </div>
    </div>
  )
}
