'use client'

import { Plus, Trash2, Pencil, ArrowUpCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB, ROLE_LABEL } from '@/securedpd/data/store'
import { CardTitle, Glass, Pill, RowMenu, StatusBadge } from '@/securedpd/ui/kit'
import { confirmDialog, openForm, run } from '@/securedpd/ui/dialogs'
import { updateSettings } from '@/securedpd/services/ops'
import type { EscalationPolicy, EscalationStep } from '@/securedpd/data/types'

export default function EscalationPage() {
  const policies = useDB((d) => d.settings.escalation)
  const saveSteps = (p: EscalationPolicy, steps: EscalationStep[]) => updateSettings('escalation', policies.map((x) => (x.id === p.id ? { ...x, steps: [...steps].sort((a, b) => a.afterMinutes - b.afterMinutes) } : x)), `Escalation · ${p.severity}`)
  const stepForm = (p: EscalationPolicy, idx?: number) => {
    const s = idx !== undefined ? p.steps[idx] : undefined
    return openForm({
      title: s ? `Edit step ${idx! + 1} · ${p.severity}` : `Add step · ${p.severity}`,
      fields: [
        { name: 'afterMinutes', label: 'Notify after (minutes unacknowledged)', type: 'number', required: true, min: 0, max: 1440 },
        { name: 'notifyRoles', label: 'Notify roles', type: 'multiselect', required: true, options: Object.entries(ROLE_LABEL).map(([v, l]) => ({ value: v, label: l })) },
        { name: 'channels', label: 'Channels', type: 'multiselect', required: true, options: [{ value: 'push', label: 'Push' }, { value: 'sms', label: 'SMS' }, { value: 'email', label: 'Email' }, { value: 'call', label: 'Phone call' }] },
      ],
      initial: s ?? { afterMinutes: (p.steps.at(-1)?.afterMinutes ?? 0) + 15, notifyRoles: ['cso'], channels: ['push'] },
      onSubmit: (v) => { const step = { afterMinutes: Number(v.afterMinutes), notifyRoles: v.notifyRoles, channels: v.channels }; return run(() => saveSteps(p, s ? p.steps.map((x, i) => (i === idx ? step : x)) : [...p.steps, step]), { success: 'Escalation step saved' }) },
    })
  }
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {policies.map((p) => (
        <Glass key={p.id} className="p-5">
          <CardTitle icon={ArrowUpCircle} action={<Button size="sm" variant="outline" onClick={() => stepForm(p)}><Plus className="size-4" />Add step</Button>}><span className="flex items-center gap-2">Severity <StatusBadge status={p.severity} /></span></CardTitle>
          <div className="space-y-2">
            {p.steps.map((s, i) => (
              <div key={i} className="flex items-center gap-3 rounded-xl border p-3">
                <span className="grid size-7 place-items-center rounded-full bg-muted text-xs font-bold">{i + 1}</span>
                <div className="flex-1"><div className="text-sm font-medium">{s.notifyRoles.map((r) => ROLE_LABEL[r]).join(', ')}</div><div className="mt-1 flex flex-wrap gap-1">{s.afterMinutes === 0 ? <Pill tone="danger">immediately</Pill> : <Pill>after {s.afterMinutes} min</Pill>}{s.channels.map((c) => <Pill key={c} tone="info">{c}</Pill>)}</div></div>
                <RowMenu actions={[{ label: 'Edit step', icon: Pencil, onSelect: () => stepForm(p, i) }, { label: 'Remove step…', icon: Trash2, destructive: true, disabled: p.steps.length === 1 ? 'Each severity needs at least one step' : false, onSelect: async () => { const r = await confirmDialog({ title: `Remove step ${i + 1}?`, confirmText: 'Remove', destructive: true }); if (r.ok) run(() => saveSteps(p, p.steps.filter((_, k) => k !== i)), { success: 'Step removed' }) } }]} />
              </div>
            ))}
          </div>
        </Glass>
      ))}
    </div>
  )
}
