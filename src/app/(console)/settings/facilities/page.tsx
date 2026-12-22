'use client'

import { Plus, Building2, Pencil, Trash2, Layers } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB, db } from '@/securedpd/data/store'
import { CardTitle, Glass, Pill, RowMenu } from '@/securedpd/ui/kit'
import { askReason, openForm, run } from '@/securedpd/ui/dialogs'
import { updateSettings } from '@/securedpd/services/ops'
import { ValidationError } from '@/securedpd/data/store'
import type { Settings } from '@/securedpd/data/types'

type Fac = Settings['facilities'][number]
const save = (list: Fac[], label: string) => updateSettings('facilities', list, label)

export default function Facilities() {
  const facilities = useDB((d) => d.settings.facilities)
  const zones = useDB((d) => d.zones.filter((z) => !z.deletedAt))
  const facForm = (f?: Fac) => openForm({ title: f ? `Edit ${f.name}` : 'Add facility', fields: [{ name: 'name', label: 'Facility name', required: true }, { name: 'city', label: 'City', required: true }], initial: f, onSubmit: (v) => run(() => save(f ? facilities.map((x) => (x.id === f.id ? { ...x, name: v.name, city: v.city } : x)) : [...facilities, { id: `fac-${Date.now()}`, name: v.name, city: v.city, buildings: [] }], f ? 'Facility updated' : 'Facility added'), { success: f ? 'Facility updated' : `${v.name} added` }) })
  const bForm = (f: Fac, b?: Fac['buildings'][number]) => openForm({ title: b ? `Edit ${b.name}` : `Add building to ${f.name}`, fields: [{ name: 'name', label: 'Building', required: true }, { name: 'floors', label: 'Floors (comma-separated)', required: true, placeholder: 'B1, G, 1, 2, 3' }], initial: b ? { ...b, floors: b.floors.join(', ') } : undefined, onSubmit: (v) => { const floors = String(v.floors).split(',').map((s) => s.trim()).filter(Boolean); const nb = { id: b?.id ?? `b-${Date.now()}`, name: v.name, floors }; return run(() => save(facilities.map((x) => (x.id === f.id ? { ...x, buildings: b ? x.buildings.map((y) => (y.id === b.id ? nb : y)) : [...x.buildings, nb] } : x)), 'Building saved'), { success: b ? 'Building updated' : `${v.name} added` }) } })
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><Button onClick={() => facForm()}><Plus className="size-4" />Add facility</Button></div>
      {facilities.map((f) => (
        <Glass key={f.id} className="p-5">
          <CardTitle icon={Building2} action={<><Button size="sm" variant="outline" onClick={() => bForm(f)}><Plus className="size-4" />Add building</Button><RowMenu actions={[{ label: 'Edit facility', icon: Pencil, onSelect: () => facForm(f) }, { label: 'Delete facility…', icon: Trash2, destructive: true, onSelect: async () => { const r = await askReason({ title: `Delete ${f.name}?`, confirmText: 'Delete', destructive: true }); if (r) run(() => { if (db().settings.facilities.length <= 1) throw new ValidationError('At least one facility is required'); return save(facilities.filter((x) => x.id !== f.id), 'Facility deleted') }, { success: 'Facility deleted' }) } }]} /></>}>{f.name} · {f.city}</CardTitle>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {f.buildings.map((b) => (
              <div key={b.id} className="rounded-xl border p-4">
                <div className="flex items-center gap-2"><Layers className="size-4 text-primary" /><b className="flex-1">{b.name}</b><Pill>{zones.filter((z) => z.building === b.name).length} zones</Pill>
                  <RowMenu actions={[{ label: 'Edit building', icon: Pencil, onSelect: () => bForm(f, b) }, { label: 'Remove building…', icon: Trash2, destructive: true, onSelect: async () => { const r = await askReason({ title: `Remove ${b.name}?`, confirmText: 'Remove', destructive: true }); if (r) run(() => { if (zones.some((z) => z.building === b.name)) throw new ValidationError('Move or delete the zones in this building first'); return save(facilities.map((x) => (x.id === f.id ? { ...x, buildings: x.buildings.filter((y) => y.id !== b.id) } : x)), 'Building removed') }, { success: 'Building removed' }) } }]} />
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">{b.floors.map((fl) => <Pill key={fl} tone="info">{fl === 'G' ? 'Ground' : fl === 'R' ? 'Roof' : `Floor ${fl}`}</Pill>)}</div>
              </div>
            ))}
          </div>
        </Glass>
      ))}
    </div>
  )
}
