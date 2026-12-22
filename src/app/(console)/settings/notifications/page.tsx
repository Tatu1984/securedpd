'use client'

import { Bell } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { useDB } from '@/securedpd/data/store'
import { CardTitle, Glass } from '@/securedpd/ui/kit'
import { run } from '@/securedpd/ui/dialogs'
import { updateSettings } from '@/securedpd/services/ops'

export default function NotificationSettings() {
  const list = useDB((d) => d.settings.notifications)
  const toggle = (event: string, ch: 'push' | 'email' | 'sms', v: boolean) => run(() => updateSettings('notifications', list.map((n) => (n.event === event ? { ...n, [ch]: v } : n)), `Notification · ${event}`), { success: `${event}: ${ch} ${v ? 'on' : 'off'}` })
  return (
    <Glass className="p-5">
      <CardTitle icon={Bell}>Notification channels</CardTitle>
      <p className="mb-4 text-sm text-muted-foreground">Which channels each event uses. Who receives it is set by escalation policies and roles.</p>
      <div className="overflow-hidden rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2.5">Event</th><th className="w-24 px-4 py-2.5 text-center">Push</th><th className="w-24 px-4 py-2.5 text-center">Email</th><th className="w-24 px-4 py-2.5 text-center">SMS</th></tr></thead>
          <tbody>{list.map((n) => (
            <tr key={n.event} className="border-t"><td className="px-4 py-2.5 font-medium">{n.event}</td>{(['push', 'email', 'sms'] as const).map((c) => <td key={c} className="px-4 py-2.5 text-center"><Switch checked={n[c]} onCheckedChange={(v) => toggle(n.event, c, v)} aria-label={`${n.event} ${c}`} /></td>)}</tr>
          ))}</tbody>
        </table>
      </div>
    </Glass>
  )
}
