'use client'

import { MonitorSmartphone, Globe2, Smartphone, Laptop } from 'lucide-react'
import { useDB } from '@/securedpd/data/store'
import { Kpi, ModuleNav, PageHeader } from '@/securedpd/ui/kit'
import { SessionsTable } from '@/securedpd/ui/identity-tables'

export default function ActiveSessions() {
  const sessions = useDB((d) => d.sessions)
  const active = sessions.filter((s) => !s.endedAt)
  return (
    <div>
      <PageHeader title="Active sessions" description="Who is signed in right now, on which channel and device, from which IP and city. Sign out any session in one click.">
        <ModuleNav base="/audit" />
      </PageHeader>
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Active sessions" value={active.length} icon={MonitorSmartphone} tone="info" />
        <Kpi label="Mobile" value={active.filter((s) => s.channel === 'mobile').length} icon={Smartphone} tone="ok" />
        <Kpi label="Workstation / web" value={active.filter((s) => s.channel !== 'mobile').length} icon={Laptop} tone="violet" />
        <Kpi label="From outside India" value={active.filter((s) => s.geo.country !== 'IN').length} icon={Globe2} tone="danger" />
      </div>
      <SessionsTable rows={sessions} />
    </div>
  )
}
