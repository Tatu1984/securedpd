'use client'

import * as React from 'react'
import { Save, Building } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { CardTitle, Glass, KV } from '@/securedpd/ui/kit'
import { FieldInput } from '@/securedpd/ui/dialogs'
import { run } from '@/securedpd/ui/dialogs'
import { updateSettings } from '@/securedpd/services/ops'

export default function InstitutionSettings() {
  const inst = useDB((d) => d.settings.institution)
  const counts = useDB((d) => ({ people: d.employees.filter((e) => !e.deletedAt).length, zones: d.zones.filter((z) => !z.deletedAt).length, cameras: d.cameras.filter((c) => !c.deletedAt).length, vehicles: d.vehicles.filter((v) => !v.deletedAt).length }))
  const [v, setV] = React.useState(inst)
  const dirty = JSON.stringify(v) !== JSON.stringify(inst)
  const fields = [
    { name: 'name', label: 'Institution name', required: true },
    { name: 'shortName', label: 'Short name', required: true },
    { name: 'logoText', label: 'Logo initials' },
    { name: 'timezone', label: 'Time zone', type: 'select' as const, options: [{ value: 'Asia/Kolkata (IST, UTC+05:30)', label: 'Asia/Kolkata (IST, UTC+05:30)' }, { value: 'America/Chicago (CT, UTC−06:00)', label: 'America/Chicago (CT, UTC−06:00)' }, { value: 'America/New_York (ET, UTC−05:00)', label: 'America/New_York (ET, UTC−05:00)' }, { value: 'America/Los_Angeles (PT, UTC−08:00)', label: 'America/Los_Angeles (PT, UTC−08:00)' }, { value: 'Asia/Dubai (GST, UTC+04:00)', label: 'Asia/Dubai (GST, UTC+04:00)' }, { value: 'Asia/Singapore (SGT, UTC+08:00)', label: 'Asia/Singapore (SGT, UTC+08:00)' }] },
    { name: 'address', label: 'Address', type: 'textarea' as const },
  ]
  return (
    <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
      <Glass className="p-5">
        <CardTitle icon={Building}>Institution</CardTitle>
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map((f) => <div key={f.name} className={f.type === 'textarea' ? 'space-y-1.5 sm:col-span-2' : 'space-y-1.5'}><label className="text-sm font-medium">{f.label}</label><FieldInput f={f} value={(v as Record<string, string>)[f.name]} onChange={(x) => setV((s) => ({ ...s, [f.name]: String(x) }))} /></div>)}
        </div>
        <div className="mt-5 flex justify-end gap-2"><Button variant="outline" disabled={!dirty} onClick={() => setV(inst)}>Discard</Button><Button disabled={!dirty || !v.name.trim()} onClick={() => run(() => updateSettings('institution', v, 'Institution details'), { success: 'Institution details saved' })}><Save className="size-4" />Save changes</Button></div>
      </Glass>
      <Glass className="p-5"><CardTitle>Deployment</CardTitle><KV cols={1} items={[['People', counts.people], ['Zones', counts.zones], ['Cameras', counts.cameras], ['Vehicles', counts.vehicles], ['Hosting', 'On-premise (HQ data centre) · Azure DR optional'], ['Version', 'SecuredPD 1.0 · UI stage']]} /></Glass>
    </div>
  )
}
