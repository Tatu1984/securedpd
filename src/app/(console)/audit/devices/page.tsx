'use client'

import { Smartphone, ShieldAlert, ShieldOff, Clock } from 'lucide-react'
import { useDB } from '@/securedpd/data/store'
import { Kpi, ModuleNav, PageHeader } from '@/securedpd/ui/kit'
import { DevicesTable } from '@/securedpd/ui/identity-tables'

export default function DevicesPage() {
  const devices = useDB((d) => d.devices.filter((x) => !x.deletedAt))
  return (
    <div>
      <PageHeader title="Devices" description="Every phone and computer each person uses: model, OS, app version, MDM serial and IMEI (from Intune for institution phones), attestation, first and last seen with IP.">
        <ModuleNav base="/audit" />
      </PageHeader>
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Active devices" value={devices.filter((d) => d.status === 'active').length} icon={Smartphone} tone="ok" />
        <Kpi label="Pending approval" value={devices.filter((d) => d.status === 'pending').length} icon={Clock} tone="warn" />
        <Kpi label="Not compliant" value={devices.filter((d) => !d.mdmEnrolled || d.rooted || d.attestation === 'failed').length} icon={ShieldAlert} tone="danger" />
        <Kpi label="Lost / revoked" value={devices.filter((d) => d.status === 'lost' || d.status === 'revoked').length} icon={ShieldOff} tone="muted" />
      </div>
      <DevicesTable rows={devices} />
    </div>
  )
}
