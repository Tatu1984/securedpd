'use client'

import type { useRouter } from 'next/navigation'
import { db } from '../data/store'
import { openForm, run } from './dialogs'
import { raiseIncident } from '../services/incidents'

export const INCIDENT_TYPES = [
  ['unknown_person', 'Unknown person'], ['tailgating', 'Tailgating'], ['unauthorised_companion', 'Unauthorised companion'], ['restricted_zone', 'Restricted zone breach'], ['vehicle_exception', 'Vehicle exception'],
  ['camera_failure', 'Camera failure'], ['account_security', 'Account security'], ['visitor_violation', 'Visitor violation'], ['other', 'Other'],
] as const

export function raiseIncidentDialog(router: ReturnType<typeof useRouter>, preset: { zoneId?: string; cameraId?: string; personId?: string } = {}) {
  const d = db()
  return openForm({
    title: 'Raise an incident',
    description: 'The incident is routed through the escalation policy for its severity. Everything is recorded in the audit trail.',
    wide: true,
    fields: [
      { name: 'title', label: 'Title', required: true, colSpan: 2, placeholder: 'e.g. Door held open at Finance Records' },
      { name: 'type', label: 'Type', type: 'select', required: true, options: INCIDENT_TYPES.map(([v, l]) => ({ value: v, label: l })) },
      { name: 'severity', label: 'Severity', type: 'select', required: true, options: [{ value: 'critical', label: 'Critical — SLA 15 min' }, { value: 'high', label: 'High — SLA 1 h' }, { value: 'medium', label: 'Medium — SLA 4 h' }, { value: 'low', label: 'Low — SLA 24 h' }] },
      { name: 'zoneId', label: 'Zone', type: 'select', options: d.zones.filter((z) => !z.deletedAt).map((z) => ({ value: z.id, label: z.name, hint: z.code })) },
      { name: 'cameraId', label: 'Camera', type: 'select', options: d.cameras.filter((c) => !c.deletedAt).map((c) => ({ value: c.id, label: c.name })) },
      { name: 'personId', label: 'Person involved (optional)', type: 'select', colSpan: 2, options: d.employees.filter((e) => !e.deletedAt).map((e) => ({ value: e.id, label: e.name, hint: e.empId })) },
      { name: 'description', label: 'What happened?', type: 'textarea', required: true, colSpan: 2 },
    ],
    initial: { severity: 'medium', type: 'other', zoneId: preset.zoneId ?? '', cameraId: preset.cameraId ?? '', personId: preset.personId ?? '' },
    submitText: 'Raise incident',
    onSubmit: async (v) => {
      const inc = await run(() => raiseIncident({ title: String(v.title), description: String(v.description), type: v.type as never, severity: v.severity as never, zoneId: (v.zoneId as string) || null, cameraId: (v.cameraId as string) || null, personIds: v.personId ? [String(v.personId)] : [] }), { success: (i) => `Incident #${i.number} raised`, description: 'Escalation timers started' })
      if (inc) router.push(`/incidents/${inc.id}`)
    },
  })
}
