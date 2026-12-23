'use client'

import * as React from 'react'
import { Archive, Save, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useDB } from '@/securedpd/data/store'
import { CardTitle, Glass, RowMenu } from '@/securedpd/ui/kit'
import { askReason, openForm, run } from '@/securedpd/ui/dialogs'
import { updateSettings } from '@/securedpd/services/ops'
import { useResetOn } from '@/securedpd/ui/use-now'

export default function Retention() {
  const r0 = useDB((d) => d.settings.retention)
  const [r, setR] = React.useState(r0)
  useResetOn(r0, () => setR(r0))
  const dirty = JSON.stringify(r) !== JSON.stringify(r0)
  return (
    <Glass className="p-5">
      <CardTitle icon={Archive} action={<Button size="sm" variant="outline" onClick={() => openForm({ title: 'Add retention category', fields: [{ name: 'category', label: 'Category', required: true }, { name: 'days', label: 'Keep for (days)', type: 'number', required: true, min: 1, max: 3650 }], initial: { days: 365 }, onSubmit: (v) => run(() => updateSettings('retention', [...r0, { category: v.category, days: Number(v.days), legalHold: false }], 'Retention category added'), { success: 'Category added' }) })}><Plus className="size-4" />Add category</Button>}>Retention policies</CardTitle>
      <p className="mb-4 text-sm text-muted-foreground">Data is kept only as long as needed (DPDP Act 2023). The purge job archives or deletes after the period and logs its own run. Legal hold pauses purging.</p>
      <div className="space-y-2">
        {r.map((x, i) => (
          <div key={x.category} className="flex flex-wrap items-center gap-3 rounded-xl border p-3">
            <div className="flex-1 font-medium">{x.category}</div>
            <Input type="number" min={1} className="h-9 w-24" value={x.days} onChange={(e) => setR((s) => s.map((y, k) => (k === i ? { ...y, days: Number(e.target.value) } : y)))} aria-label={`${x.category} days`} /><span className="w-24 text-xs text-muted-foreground">days (≈ {(x.days / 365).toFixed(1)} y)</span>
            <label className="flex items-center gap-2 text-xs">Legal hold<Switch checked={x.legalHold} onCheckedChange={(c) => setR((s) => s.map((y, k) => (k === i ? { ...y, legalHold: c } : y)))} /></label>
            <RowMenu actions={[{ label: 'Remove…', icon: Trash2, destructive: true, onSelect: async () => { const z = await askReason({ title: `Remove “${x.category}”?`, confirmText: 'Remove', destructive: true }); if (z) run(() => updateSettings('retention', r0.filter((y) => y.category !== x.category), 'Retention category removed'), { success: 'Removed' }) } }]} />
          </div>
        ))}
      </div>
      <div className="mt-4 flex justify-end gap-2"><Button variant="outline" disabled={!dirty} onClick={() => setR(r0)}>Discard</Button><Button disabled={!dirty || r.some((x) => !x.days || x.days < 1)} onClick={() => run(() => updateSettings('retention', r, 'Retention periods'), { success: 'Retention saved' })}><Save className="size-4" />Save</Button></div>
    </Glass>
  )
}
