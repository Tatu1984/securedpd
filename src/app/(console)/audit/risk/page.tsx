'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { ShieldAlert, Check, X, LogOut, Eye, Smartphone, Plane, KeyRound, Trash2, UserCog, Clock, Globe2, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB, db } from '@/securedpd/data/store'
import { Glass, ModuleNav, PageHeader, PersonCell, RowMenu, StatusBadge, Empty } from '@/securedpd/ui/kit'
import { ToggleGroup } from '@/securedpd/ui/toggle-group'
import { askReason, run } from '@/securedpd/ui/dialogs'
import { setRiskStatus } from '@/securedpd/services/audit-admin'
import { endAllSessions, approveDevice, revokeDevice } from '@/securedpd/services/people'
import { ago } from '@/securedpd/lib/format'
import { cn } from '@/lib/utils'

const KIND = { new_device: [Smartphone, 'New device'], new_country: [Globe2, 'New country'], impossible_travel: [Plane, 'Impossible travel'], off_hours: [Clock, 'Off-hours admin action'], bulk_delete: [Trash2, 'Bulk deletion'], privilege_change: [UserCog, 'Privilege change'], repeated_failures: [KeyRound, 'Repeated failed sign-ins'], new_ip_range: [Globe2, 'New IP range'] } as const

export default function RiskPage() {
  const router = useRouter()
  const risks = useDB((d) => d.risks.filter((r) => !r.deletedAt))
  const [view, setView] = React.useState('open')
  const shown = risks.filter((r) => view === 'all' || r.status === view)
  return (
    <div>
      <PageHeader title="Risk detections" description="Account-takeover and insider signals from the risk engine: new devices, new countries, impossible travel, off-hours admin actions and bulk deletions." actions={<ToggleGroup value={view} onChange={setView} items={[{ value: 'open', label: `Open (${risks.filter((r) => r.status === 'open').length})` }, { value: 'acknowledged', label: 'Acknowledged' }, { value: 'dismissed', label: 'Dismissed' }, { value: 'all', label: 'All' }]} />}>
        <ModuleNav base="/audit" counts={{ '/audit/risk': risks.filter((r) => r.status === 'open').length }} />
      </PageHeader>
      {shown.length === 0 ? <Glass><Empty icon={ShieldAlert} title="No detections here" description="New detections appear the moment they happen." /></Glass> : (
        <div className="space-y-3">
          {shown.map((r) => {
            const [Icon, label] = KIND[r.kind]
            const pendingDevice = db().devices.find((d) => d.userId === r.userId && d.status === 'pending')
            return (
              <Glass key={r.id} className={cn('flex flex-wrap items-center gap-4 p-4', r.severity === 'critical' && r.status === 'open' && 'ring-1 ring-danger/50')}>
                <span className={cn('grid size-11 place-items-center rounded-2xl', r.severity === 'critical' || r.severity === 'high' ? 'bg-danger-bg text-danger' : 'bg-warn-bg text-warn')}><Icon className="size-5" /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><b>{label}</b><StatusBadge status={r.severity} /><StatusBadge status={r.status} /><span className="text-xs text-muted-foreground">{ago(r.at)} · <span className="mono">{r.ip}</span></span></div>
                  <div className="mt-1 text-sm text-muted-foreground">{r.detail}</div>
                </div>
                <div className="w-56"><PersonCell id={r.userId} /></div>
                <div className="flex gap-2">
                  {r.status === 'open' && <Button size="sm" variant="outline" onClick={() => run(() => setRiskStatus(r.id, 'acknowledged'), { success: 'Acknowledged' })}><Check className="size-4" />Acknowledge</Button>}
                  <RowMenu actions={[
                    { label: 'Open person', icon: Eye, onSelect: () => router.push(`/people/${r.userId}?tab=sessions`) },
                    { label: 'Sign out everywhere…', icon: LogOut, destructive: true, onSelect: async () => { const x = await askReason({ title: 'Sign this user out everywhere?', confirmText: 'Sign out', destructive: true }); if (x) run(() => endAllSessions(r.userId, x), { success: (n) => `${n} sessions ended` }) } },
                    { label: 'Approve the new device', icon: Smartphone, hidden: !pendingDevice, onSelect: () => run(() => approveDevice(pendingDevice!.id), { success: 'Device approved' }) },
                    { label: 'Revoke the new device…', icon: X, destructive: true, hidden: !pendingDevice, onSelect: async () => { const x = await askReason({ title: 'Revoke the new device?', confirmText: 'Revoke', destructive: true }); if (x) run(() => revokeDevice(pendingDevice!.id, x), { success: 'Device revoked' }) } },
                    { label: 'Dismiss…', icon: X, hidden: r.status === 'dismissed', separatorBefore: true, onSelect: async () => { const x = await askReason({ title: 'Dismiss this detection?', description: 'Explain why it is not a risk (e.g. confirmed with the user).', confirmText: 'Dismiss' }); if (x) run(() => setRiskStatus(r.id, 'dismissed', x), { success: 'Dismissed' }) } },
                    { label: 'Reopen', icon: RotateCcw, hidden: r.status === 'open', onSelect: () => run(() => setRiskStatus(r.id, 'open'), { success: 'Reopened' }) },
                  ]} className="size-9 border" />
                </div>
              </Glass>
            )
          })}
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">Rules: new device · new IP range (/24) · new country · impossible travel (&gt; {db().settings.security.impossibleTravelKmh} km/h) · admin actions {db().settings.security.offHoursStart}–{db().settings.security.offHoursEnd} · ≥ {db().settings.security.bulkDeleteThreshold} deletions in 10 min · ≥ 5 failed sign-ins. Tune in Settings › AI & security.</p>
    </div>
  )
}
