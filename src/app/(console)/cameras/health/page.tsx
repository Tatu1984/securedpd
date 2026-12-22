'use client'

import { useRouter } from 'next/navigation'
import { Activity, VideoOff, EyeOff, AlertTriangle, CheckCircle2, RotateCw } from 'lucide-react'
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { CardTitle, Glass, Kpi, ModuleNav, PageHeader, RowMenu, StatusBadge, Meter } from '@/securedpd/ui/kit'
import { cameraActions } from '@/securedpd/ui/camera-tile'
import { run } from '@/securedpd/ui/dialogs'
import { rebootCamera } from '@/securedpd/services/ops'
import { ago } from '@/securedpd/lib/format'

export default function CameraHealth() {
  const router = useRouter()
  const cams = useDB((d) => d.cameras.filter((c) => !c.deletedAt))
  const zones = useDB((d) => d.zones)
  const issues = cams.filter((c) => c.status !== 'online')
  const byBuilding = [...new Set(zones.map((z) => z.building))].map((b) => {
    const list = cams.filter((c) => zones.find((z) => z.id === c.zoneId)?.building === b)
    return { b, online: list.filter((c) => c.status === 'online').length, issue: list.filter((c) => c.status !== 'online').length }
  })
  return (
    <div>
      <PageHeader title="Camera health" description="Offline, frozen, obstructed and degraded cameras create coverage gaps. Fix these first." actions={<Button variant="outline" disabled={!issues.some((c) => c.status === 'offline' || c.status === 'obstructed')} onClick={() => run(() => Promise.all(issues.filter((c) => c.status === 'offline' || c.status === 'obstructed').map((c) => rebootCamera(c.id))), { success: 'Reboot sent to failed cameras' })}><RotateCw className="size-4" />Reboot failed cameras</Button>}>
        <ModuleNav base="/cameras" counts={{ '/cameras/health': issues.length }} />
      </PageHeader>
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Online" value={cams.filter((c) => c.status === 'online').length} icon={CheckCircle2} tone="ok" />
        <Kpi label="Offline" value={cams.filter((c) => c.status === 'offline').length} icon={VideoOff} tone="danger" />
        <Kpi label="Obstructed" value={cams.filter((c) => c.status === 'obstructed').length} icon={EyeOff} tone="warn" />
        <Kpi label="Degraded / disabled" value={cams.filter((c) => c.status === 'degraded' || c.status === 'disabled').length} icon={AlertTriangle} tone="info" />
      </div>
      <div className="grid gap-4 xl:grid-cols-[1.3fr_1fr]">
        <Glass className="p-5">
          <CardTitle icon={AlertTriangle}>Cameras needing attention ({issues.length})</CardTitle>
          {issues.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">All cameras are healthy.</p> : (
            <div className="space-y-2">{issues.map((c) => (
              <div key={c.id} className="flex items-center gap-3 rounded-xl border p-3">
                <div className="min-w-0 flex-1"><button onClick={() => router.push(`/cameras/${c.id}`)} className="font-medium hover:underline">{c.name}</button><div className="text-xs text-muted-foreground">{c.statusReason ?? 'Intermittent frames'} · last frame {ago(c.lastFrameAt)} · {c.ip}</div><Meter className="mt-1.5 w-48" value={c.uptime / 100} tone={c.uptime > 99 ? 'ok' : 'warn'} /></div>
                <StatusBadge status={c.status} />
                <RowMenu actions={cameraActions(c, router)} />
              </div>
            ))}</div>
          )}
        </Glass>
        <Glass className="p-5">
          <CardTitle icon={Activity}>Coverage by building</CardTitle>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={byBuilding} margin={{ left: -20 }}>
                <XAxis dataKey="b" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} allowDecimals={false} />
                <Tooltip contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 12, fontSize: 12 }} />
                <Bar dataKey="online" stackId="a" fill="var(--chart-3)" radius={[0, 0, 4, 4]} name="Online" />
                <Bar dataKey="issue" stackId="a" fill="var(--chart-5)" radius={[4, 4, 0, 0]} name="Issues" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Glass>
      </div>
    </div>
  )
}
