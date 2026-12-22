'use client'

import { Plus, Pencil, Trash2, CalendarDays, Clock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { CardTitle, Glass, ModuleNav, PageHeader, Pill, RowMenu } from '@/securedpd/ui/kit'
import { askReason, openForm, run } from '@/securedpd/ui/dialogs'
import { createSchedule, updateSchedule, deleteSchedule, createHoliday, deleteHoliday } from '@/securedpd/services/access'
import type { Schedule } from '@/securedpd/data/types'
import { cn } from '@/lib/utils'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function scheduleForm(existing?: Schedule) {
  return openForm({
    title: existing ? `Edit ${existing.name}` : 'New schedule',
    fields: [
      { name: 'name', label: 'Name', required: true },
      { name: 'days', label: 'Days', type: 'multiselect', required: true, options: DAYS.map((d, i) => ({ value: String(i), label: d })) },
      { name: 'start', label: 'From', type: 'time', required: true },
      { name: 'end', label: 'Until', type: 'time', required: true, help: 'An end earlier than the start means the window runs overnight' },
      { name: 'excludeHolidays', label: 'Closed on institutional holidays', type: 'switch' },
    ],
    initial: existing ? { ...existing, days: existing.days.map(String) } : { days: ['1', '2', '3', '4', '5'], start: '09:00', end: '18:00', excludeHolidays: true },
    onSubmit: (v) => {
      const payload = { name: v.name, days: (v.days as string[]).map(Number).sort(), start: v.start, end: v.end, excludeHolidays: !!v.excludeHolidays }
      return existing ? run(() => updateSchedule(existing.id, payload), { success: 'Schedule updated' }) : run(() => createSchedule(payload), { success: 'Schedule created' })
    },
  })
}

export default function SchedulesPage() {
  const schedules = useDB((d) => d.schedules.filter((s) => !s.deletedAt))
  const holidays = useDB((d) => d.holidays.filter((h) => !h.deletedAt))
  const rules = useDB((d) => d.rules.filter((r) => !r.deletedAt))
  return (
    <div>
      <PageHeader title="Schedules & holidays" description="Time windows used by permission rules. Access outside a window is refused and logged." actions={<><Button variant="outline" onClick={() => openForm({ title: 'Add holiday', fields: [{ name: 'name', label: 'Holiday', required: true }, { name: 'date', label: 'Date', type: 'date', required: true }], onSubmit: (v) => run(() => createHoliday(String(v.name), String(v.date)), { success: 'Holiday added' }) })}><CalendarDays className="size-4" />Add holiday</Button><Button onClick={() => scheduleForm()}><Plus className="size-4" />New schedule</Button></>}>
        <ModuleNav base="/zones" />
      </PageHeader>
      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <div className="grid gap-3 md:grid-cols-2">
          {schedules.map((s) => (
            <Glass key={s.id} className="p-4">
              <div className="flex items-start gap-2"><Clock className="mt-0.5 size-4 text-primary" /><div className="flex-1"><div className="font-semibold">{s.name}</div><div className="text-sm text-muted-foreground">{s.start} – {s.end}{s.end < s.start && ' (overnight)'}</div></div>
                <RowMenu actions={[{ label: 'Edit', icon: Pencil, onSelect: () => scheduleForm(s) }, { label: 'Delete…', icon: Trash2, destructive: true, onSelect: async () => { const r = await askReason({ title: `Delete ${s.name}?`, confirmText: 'Delete', destructive: true }); if (r) run(() => deleteSchedule(s.id, r), { success: 'Schedule deleted' }) } }]} />
              </div>
              <div className="mt-3 flex gap-1">{DAYS.map((d, i) => <span key={d} className={cn('grid size-8 place-items-center rounded-lg text-[11px] font-semibold', s.days.includes(i) ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>{d[0]}</span>)}</div>
              <div className="mt-3 flex gap-2 text-xs">{s.excludeHolidays && <Pill tone="info">Closed on holidays</Pill>}<Pill>{rules.filter((r) => r.scheduleId === s.id).length} rules</Pill></div>
            </Glass>
          ))}
        </div>
        <Glass className="p-5">
          <CardTitle icon={CalendarDays}>Institutional holidays</CardTitle>
          <div className="space-y-1.5">
            {[...holidays].sort((a, b) => a.date.localeCompare(b.date)).map((h) => (
              <div key={h.id} className="flex items-center gap-3 rounded-lg border px-3 py-2 text-sm">
                <span className="mono w-24 text-xs text-muted-foreground">{h.date}</span><span className="flex-1">{h.name}</span>
                <RowMenu actions={[{ label: 'Remove…', icon: Trash2, destructive: true, onSelect: async () => { const r = await askReason({ title: `Remove ${h.name}?`, confirmText: 'Remove', destructive: true }); if (r) run(() => deleteHoliday(h.id, r), { success: 'Holiday removed' }) } }]} />
              </div>
            ))}
          </div>
        </Glass>
      </div>
    </div>
  )
}
