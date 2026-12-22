'use client'

import * as React from 'react'
import { ScanFace, ShieldCheck, Save, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useDB } from '@/securedpd/data/store'
import { CardTitle, Glass } from '@/securedpd/ui/kit'
import { confirmDialog, run } from '@/securedpd/ui/dialogs'
import { updateSettings } from '@/securedpd/services/ops'

export default function Thresholds() {
  const t0 = useDB((d) => d.settings.thresholds)
  const s0 = useDB((d) => d.settings.security)
  const [t, setT] = React.useState(t0)
  const [s, setS] = React.useState(s0)
  const dirty = JSON.stringify(t) !== JSON.stringify(t0) || JSON.stringify(s) !== JSON.stringify(s0)
  const pctRow = (k: 'faceMatch' | 'liveness' | 'quality' | 'alpr', label: string, help: string) => (
    <div className="space-y-2">
      <div className="flex justify-between text-sm"><span className="font-medium">{label}</span><b className="mono">{Math.round(t[k] * 100)}%</b></div>
      <Slider value={[t[k] * 100]} min={50} max={99} step={1} onValueChange={([v]) => setT((x) => ({ ...x, [k]: v / 100 }))} />
      <p className="text-xs text-muted-foreground">{help}</p>
    </div>
  )
  const num = (k: keyof typeof s, label: string, help: string, unit: string) => (
    <div className="flex items-center gap-3"><div className="flex-1"><div className="text-sm font-medium">{label}</div><div className="text-xs text-muted-foreground">{help}</div></div><Input type="number" className="h-9 w-24" value={String(s[k])} onChange={(e) => setS((x) => ({ ...x, [k]: Number(e.target.value) }))} /><span className="w-14 text-xs text-muted-foreground">{unit}</span></div>
  )
  const save = async () => {
    if (t.faceMatch < 0.75) { const r = await confirmDialog({ title: 'Lower the face match threshold below 75%?', description: 'More false matches will be accepted automatically. The change applies to the next gate decision.', confirmText: 'Save anyway', destructive: true }); if (!r.ok) return }
    run(async () => { await updateSettings('thresholds', t, 'AI thresholds'); await updateSettings('security', s, 'Security policy') }, { success: 'Settings saved', description: 'Applied to the next gate and sign-in decision' })
  }
  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-2">
        <Glass className="space-y-6 p-5">
          <CardTitle icon={ScanFace}>Biometrics & ALPR</CardTitle>
          {pctRow('faceMatch', 'Face match threshold', 'Below this, a face is “low confidence” and goes to manual review (BR-004).')}
          {pctRow('liveness', 'Liveness threshold', 'Below this, the capture may be a photo, screen or mask.')}
          {pctRow('quality', 'Minimum image quality', 'Blur, low light and occlusion below this are never auto-approved.')}
          {pctRow('alpr', 'Plate read confidence', 'Lower reads are held for an officer to confirm.')}
          <div className="flex items-center gap-3"><div className="flex-1"><div className="text-sm font-medium">Tailgating window</div><div className="text-xs text-muted-foreground">People counted per door cycle within this window</div></div><Input type="number" className="h-9 w-24" value={t.tailgatingWindowSec} onChange={(e) => setT((x) => ({ ...x, tailgatingWindowSec: Number(e.target.value) }))} /><span className="w-14 text-xs text-muted-foreground">seconds</span></div>
        </Glass>
        <Glass className="space-y-4 p-5">
          <CardTitle icon={ShieldCheck}>Account & session security</CardTitle>
          {num('sessionIdleMinutes', 'Session idle timeout', 'Admin portal signs out after inactivity', 'minutes')}
          {num('maxConcurrentSessions', 'Max concurrent sessions', 'Per user, across web, phone and workstation', 'sessions')}
          {num('bulkDeleteThreshold', 'Bulk-delete alert', 'Deletions by one person within 10 minutes', 'records')}
          {num('impossibleTravelKmh', 'Impossible travel speed', 'Between consecutive sign-ins', 'km/h')}
          <div className="flex items-center gap-3"><div className="flex-1"><div className="text-sm font-medium">Off-hours window</div><div className="text-xs text-muted-foreground">Admin actions in this window alert the CSO</div></div><Input type="time" className="h-9 w-28" value={s.offHoursStart} onChange={(e) => setS((x) => ({ ...x, offHoursStart: e.target.value }))} /><Input type="time" className="h-9 w-28" value={s.offHoursEnd} onChange={(e) => setS((x) => ({ ...x, offHoursEnd: e.target.value }))} /></div>
          <label className="flex items-center justify-between rounded-xl border p-3 text-sm"><span>Phone approval required on all workstations</span><Switch checked={s.mobileRequiredForWorkstations} onCheckedChange={(c) => setS((x) => ({ ...x, mobileRequiredForWorkstations: c }))} /></label>
          <label className="flex items-center justify-between rounded-xl border p-3 text-sm"><span>Admin portal IP allowlist</span><Switch checked={s.adminIpAllowlistEnabled} onCheckedChange={(c) => setS((x) => ({ ...x, adminIpAllowlistEnabled: c }))} /></label>
        </Glass>
      </div>
      <div className="sticky bottom-0 flex justify-end gap-2 rounded-2xl border bg-card-solid/90 p-3 backdrop-blur"><span className="mr-auto self-center text-sm text-muted-foreground">{dirty ? 'You have unsaved changes' : 'All changes saved'}</span><Button variant="outline" disabled={!dirty} onClick={() => { setT(t0); setS(s0) }}><RotateCcw className="size-4" />Discard</Button><Button disabled={!dirty} onClick={save}><Save className="size-4" />Save</Button></div>
    </div>
  )
}
