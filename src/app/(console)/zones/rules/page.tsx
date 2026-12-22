'use client'

import { Plus, Pencil, CheckCheck, Power, PowerOff, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB, db, ROLE_LABEL } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { ModuleNav, PageHeader, Pill, StatusBadge } from '@/securedpd/ui/kit'
import { askReason, openForm, run } from '@/securedpd/ui/dialogs'
import { createRule, updateRule, approveRule, setRuleEnabled, deleteRule } from '@/securedpd/services/access'
import type { AccessRule } from '@/securedpd/data/types'
import { date } from '@/securedpd/lib/format'

function targetOptions(t: string) {
  const d = db()
  if (t === 'role') return Object.entries(ROLE_LABEL).map(([v, l]) => ({ value: v, label: l }))
  if (t === 'department') return d.departments.filter((x) => !x.deletedAt).map((x) => ({ value: x.id, label: x.name }))
  if (t === 'designation') return [...new Set(d.employees.map((e) => e.designation))].sort().map((x) => ({ value: x, label: x }))
  return d.employees.filter((e) => !e.deletedAt).map((e) => ({ value: e.id, label: e.name, hint: e.empId }))
}

async function ruleForm(existing?: AccessRule) {
  const d = db()
  const step1 = await new Promise<string | null>((resolve) => {
    if (existing) return resolve(existing.targetType)
    openForm({ title: 'New permission rule · who is it for?', fields: [{ name: 't', label: 'Rule applies to', type: 'select', required: true, options: [{ value: 'department', label: 'A department' }, { value: 'role', label: 'A platform role' }, { value: 'designation', label: 'A designation' }, { value: 'person', label: 'Named people' }] }], initial: { t: 'department' }, submitText: 'Next', onSubmit: (v) => resolve(String(v.t)) }).then((ok) => { if (!ok) resolve(null) })
  })
  if (!step1) return
  return openForm({
    title: existing ? `Edit “${existing.name}”` : 'New permission rule', wide: true,
    description: 'Rules covering a high-security zone need two different approvers before they take effect.',
    fields: [
      { name: 'name', label: 'Rule name', required: true, colSpan: 2 },
      { name: 'targetValues', label: `Which ${step1 === 'person' ? 'people' : step1 + 's'}`, type: 'multiselect', required: true, colSpan: 2, options: targetOptions(step1) },
      { name: 'zoneIds', label: 'Zones', type: 'multiselect', required: true, colSpan: 2, options: d.zones.filter((z) => !z.deletedAt && z.classification !== 'private').map((z) => ({ value: z.id, label: z.name, hint: z.classification.replace('_', ' ') })) },
      { name: 'scheduleId', label: 'Schedule', type: 'select', required: true, options: d.schedules.filter((s) => !s.deletedAt).map((s) => ({ value: s.id, label: s.name, hint: `${s.start}–${s.end}` })) },
      { name: 'validTo', label: 'Expires on (optional)', type: 'date' },
    ],
    initial: existing ? { ...existing, validTo: existing.validTo?.slice(0, 10) ?? '' } : { scheduleId: 'sch-office' },
    submitText: existing ? 'Save rule' : 'Create rule',
    onSubmit: (v) => {
      const payload = { name: v.name, targetType: step1 as AccessRule['targetType'], targetValues: v.targetValues, zoneIds: v.zoneIds, scheduleId: v.scheduleId, validFrom: new Date().toISOString(), validTo: v.validTo ? new Date(v.validTo).toISOString() : null, approvalsRequired: 1 }
      return existing ? run(() => updateRule(existing.id, payload), { success: 'Rule updated' }) : run(() => createRule(payload), { success: (r) => (r.status === 'active' ? 'Rule created and active' : 'Rule created — needs a second approval'), description: (r) => (r.status === 'active' ? 'Gates use it immediately' : 'High-security zones need two approvers') })
    },
  })
}

export default function RulesPage() {
  const rules = useDB((d) => d.rules.filter((r) => !r.deletedAt))
  const zones = useDB((d) => d.zones)
  const schedules = useDB((d) => d.schedules)
  const label = (r: AccessRule) => targetOptions(r.targetType).filter((o) => r.targetValues.includes(o.value)).map((o) => o.label)
  return (
    <div>
      <PageHeader title="Permission rules" description="Role-, department-, designation- and person-based rules with schedules. Every change is versioned in the audit trail." actions={<Button onClick={() => ruleForm()}><Plus className="size-4" />New rule</Button>}>
        <ModuleNav base="/zones" />
      </PageHeader>
      <DataTable<AccessRule>
        rows={rules}
        exportName="permission-rules"
        exportRow={(r) => ({ name: r.name, appliesTo: r.targetType, values: label(r).join('; '), zones: r.zoneIds.map((z) => zones.find((x) => x.id === z)?.name).join('; '), schedule: schedules.find((s) => s.id === r.scheduleId)?.name, approvals: r.approvals.join('; '), status: r.status, validTo: r.validTo })}
        search={{ placeholder: 'Search rules…', text: (r) => `${r.name} ${label(r).join(' ')}` }}
        filters={[{ key: 'status', label: 'Statuses', options: ['active', 'pending_approval', 'disabled'].map((s) => ({ value: s, label: s.replace('_', ' ') })), predicate: (r, v) => r.status === v }]}
        columns={[
          { key: 'name', header: 'Rule', cell: (r) => <span className="font-medium">{r.name}</span>, sort: (r) => r.name },
          { key: 'who', header: 'Applies to', cell: (r) => <span className="text-sm"><span className="text-muted-foreground capitalize">{r.targetType}: </span>{label(r).slice(0, 2).join(', ')}{label(r).length > 2 && ` +${label(r).length - 2}`}</span> },
          { key: 'zones', header: 'Zones', cell: (r) => <span className="flex flex-wrap gap-1">{r.zoneIds.slice(0, 3).map((z) => <Pill key={z}>{zones.find((x) => x.id === z)?.name}</Pill>)}{r.zoneIds.length > 3 && <Pill>+{r.zoneIds.length - 3}</Pill>}</span> },
          { key: 'sched', header: 'Schedule', cell: (r) => <span className="text-sm">{schedules.find((s) => s.id === r.scheduleId)?.name}</span>, hideable: true },
          { key: 'appr', header: 'Approvals', cell: (r) => <span className="text-xs">{r.approvals.length}/{r.approvalsRequired}<span className="block text-muted-foreground">{r.approvals.join(', ')}</span></span>, hideable: true },
          { key: 'valid', header: 'Expires', cell: (r) => <span className="text-xs">{r.validTo ? date(r.validTo) : 'Never'}</span>, hideable: true },
          { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} label={r.status === 'pending_approval' ? 'Needs 2nd approval' : undefined} />, sort: (r) => r.status },
        ]}
        rowActions={(r) => [
          { label: 'Approve (second approver)', icon: CheckCheck, hidden: r.status !== 'pending_approval', onSelect: () => run(() => approveRule(r.id), { success: 'Rule approved', description: 'Active once all approvals are in' }) },
          { label: 'Edit rule', icon: Pencil, onSelect: () => ruleForm(r) },
          r.status === 'disabled'
            ? { label: 'Enable', icon: Power, onSelect: () => run(() => setRuleEnabled(r.id, true, 'Re-enabled'), { success: 'Rule enabled' }) }
            : { label: 'Disable…', icon: PowerOff, hidden: r.status === 'pending_approval', onSelect: async () => { const x = await askReason({ title: `Disable “${r.name}”?`, description: 'People relying only on this rule lose access immediately.', confirmText: 'Disable', destructive: true }); if (x) run(() => setRuleEnabled(r.id, false, x), { success: 'Rule disabled', undo: () => setRuleEnabled(r.id, true, 'Undo') }) } },
          { label: 'Delete…', icon: Trash2, destructive: true, separatorBefore: true, onSelect: async () => { const x = await askReason({ title: `Delete “${r.name}”?`, confirmText: 'Delete', destructive: true }); if (x) run(() => deleteRule(r.id, x), { success: 'Rule deleted' }) } },
        ]}
      />
    </div>
  )
}
