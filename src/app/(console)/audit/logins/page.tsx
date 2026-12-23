'use client'

import { Globe2, LogIn, XCircle, ShieldAlert, MapPin } from 'lucide-react'
import { useDB } from '@/securedpd/data/store'
import { CardTitle, Glass, Kpi, ModuleNav, PageHeader, Pill } from '@/securedpd/ui/kit'
import { LoginsTable } from '@/securedpd/ui/identity-tables'
import { useNow } from '@/securedpd/ui/use-now'

export default function LoginActivity() {
  const logins = useDB((d) => d.logins)
  const now = useNow()
  const dayAgo = new Date(now - 86400_000).toISOString()
  const today = logins.filter((l) => l.at > dayAgo)
  const places = Object.entries(logins.reduce<Record<string, { n: number; country: string; failed: number }>>((a, l) => { const k = `${l.geo.city}, ${l.geo.country}`; a[k] = a[k] ?? { n: 0, country: l.geo.country, failed: 0 }; a[k].n++; if (l.result === 'failed') a[k].failed++; return a }, {})).sort((a, b) => b[1].n - a[1].n)
  const max = places[0]?.[1].n ?? 1
  return (
    <div>
      <PageHeader title="Login activity" description="Every sign-in attempt with IP address, location, ISP, device and method — successful or not.">
        <ModuleNav base="/audit" />
      </PageHeader>
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Sign-ins in 24 h" value={today.length} icon={LogIn} tone="info" />
        <Kpi label="Failed in 24 h" value={today.filter((l) => l.result === 'failed').length} icon={XCircle} tone="danger" />
        <Kpi label="With risk flags" value={logins.filter((l) => l.risk.length).length} icon={ShieldAlert} tone="warn" href="/audit/risk" />
        <Kpi label="Countries" value={new Set(logins.map((l) => l.geo.country)).size} icon={Globe2} tone="violet" />
      </div>
      <div className="grid gap-4 xl:grid-cols-[1fr_2.4fr]">
        <Glass className="p-5">
          <CardTitle icon={MapPin}>Where sign-ins come from</CardTitle>
          <div className="space-y-2.5">
            {places.map(([k, v]) => (
              <div key={k} className="text-sm">
                <div className="mb-1 flex items-center justify-between"><span className="flex items-center gap-1.5">{k}{v.country !== 'IN' && <Pill tone="danger">abroad</Pill>}</span><span className="text-xs text-muted-foreground">{v.n}{v.failed ? ` · ${v.failed} failed` : ''}</span></div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className={v.country !== 'IN' ? 'h-full bg-danger' : 'h-full bg-primary'} style={{ width: `${(v.n / max) * 100}%` }} /></div>
              </div>
            ))}
          </div>
          <p className="mt-4 text-xs text-muted-foreground">Location comes from an offline geo-IP database. Private 10.x addresses are labelled with the campus network map.</p>
        </Glass>
        <LoginsTable rows={logins} />
      </div>
    </div>
  )
}
