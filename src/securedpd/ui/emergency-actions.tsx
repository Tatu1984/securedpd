'use client'

import type { useRouter } from 'next/navigation'
import { db } from '../data/store'
import { confirmDialog, openForm, run } from './dialogs'
import { startEmergency } from '../services/ops'

export function startEvacuationFlow(router: ReturnType<typeof useRouter>) {
  const d = db()
  return openForm({
    title: 'Start an evacuation', destructive: true,
    description: 'Everyone in scope is alerted by push, SMS and PA. Egress doors unlock automatically (life safety first). Hard-wired fire-panel release works even if this system is down.',
    fields: [
      { name: 'kind', label: 'Type', type: 'select', required: true, options: [{ value: 'drill', label: 'Drill' }, { value: 'fire', label: 'Fire / smoke' }, { value: 'security', label: 'Security threat' }, { value: 'bomb_threat', label: 'Bomb threat' }, { value: 'medical', label: 'Medical' }, { value: 'other', label: 'Other' }] },
      { name: 'scope', label: 'Scope', type: 'select', required: true, options: [{ value: 'All buildings', label: 'All buildings' }, ...d.settings.facilities[0].buildings.map((b) => ({ value: b.name, label: b.name }))] },
      { name: 'title', label: 'Title shown to everyone', required: true },
      { name: 'musterPoints', label: 'Muster points', type: 'multiselect', required: true, options: [{ value: 'Muster Point A', label: 'Muster Point A — north lawn' }, { value: 'Muster Point B', label: 'Muster Point B — east car park' }] },
    ],
    initial: { kind: 'drill', scope: 'All buildings', title: 'Fire drill — evacuate now', musterPoints: ['Muster Point A', 'Muster Point B'] },
    submitText: 'Continue',
    onSubmit: async (v) => {
      const c = await confirmDialog({ title: 'Confirm evacuation', description: `${v.title} · ${v.scope}. This alerts everyone on site immediately.`, typeToConfirm: 'EVACUATE', confirmText: 'Start evacuation', destructive: true })
      if (!c.ok) return
      const e = await run(() => startEmergency({ kind: v.kind, title: v.title, scope: v.scope, musterPoints: v.musterPoints }, 'EVACUATE'), { success: 'Evacuation started', description: (x) => `${x.notified} people notified · egress doors unlocked` })
      if (e) router.push(`/emergency/${e.id}`)
    },
  })
}

