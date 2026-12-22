'use client'

import { useRouter } from 'next/navigation'
import { Plus, Pencil, Eye, Radar, Trash2, PowerOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { ModuleNav, PageHeader, StatusBadge, Pill } from '@/securedpd/ui/kit'
import { cameraForm } from '@/securedpd/ui/camera-forms'
import { cameraActions } from '@/securedpd/ui/camera-tile'
import { askReason, run, openForm } from '@/securedpd/ui/dialogs'
import { deleteCamera, setCameraEnabled, createCamera } from '@/securedpd/services/ops'
import { ago } from '@/securedpd/lib/format'
import type { Camera } from '@/securedpd/data/types'
import { toast } from 'sonner'

export default function Registry() {
  const router = useRouter()
  const cams = useDB((d) => d.cameras.filter((c) => !c.deletedAt))
  const zones = useDB((d) => d.zones)
  const discover = () => {
    toast('Scanning 10.30.0.0/22 for ONVIF devices…')
    setTimeout(() => openForm({
      title: 'ONVIF discovery found 2 new cameras', description: 'Choose which to add. Default credentials are rejected; set unique credentials in Vault first.',
      fields: [{ name: 'add', label: 'Cameras to add', type: 'multiselect', required: true, options: [{ value: '10.30.2.71', label: 'Axis P3265-LVE', hint: '10.30.2.71' }, { value: '10.30.2.72', label: 'Hanwha XNV-8082R', hint: '10.30.2.72' }] }, { name: 'zoneId', label: 'Assign to zone', type: 'select', required: true, options: zones.filter((z) => !z.deletedAt).map((z) => ({ value: z.id, label: z.name })) }],
      submitText: 'Add selected',
      onSubmit: (v) => run(() => Promise.all((v.add as string[]).map((ip, i) => createCamera({ name: `${zones.find((z) => z.id === v.zoneId)?.name} · Cam N${i + 1}`, kind: 'cctv', vendor: i ? 'Hanwha' : 'Axis', ip, rtsp: `rtsp://${ip}:554/stream1`, zoneId: v.zoneId, accessPointId: null, location: zones.find((z) => z.id === v.zoneId)?.building ?? '', resolution: '2688×1520', fps: 25, image: 2, analytics: ['People count', 'Loitering', 'Obstruction'] }))), { success: `${(v.add as string[]).length} cameras added` }),
    }), 1400)
  }
  return (
    <div>
      <PageHeader title="Camera registry" description="Every camera, where it points and what analytics it runs." actions={<><Button variant="outline" onClick={discover}><Radar className="size-4" />Discover (ONVIF)</Button><Button onClick={() => cameraForm()}><Plus className="size-4" />Add camera</Button></>}>
        <ModuleNav base="/cameras" />
      </PageHeader>
      <DataTable<Camera>
        rows={cams}
        exportName="camera-registry"
        exportRow={(c) => ({ name: c.name, kind: c.kind, vendor: c.vendor, ip: c.ip, rtsp: c.rtsp, zone: zones.find((z) => z.id === c.zoneId)?.name, resolution: c.resolution, fps: c.fps, status: c.status, uptime: c.uptime.toFixed(2), recording: c.recording })}
        search={{ placeholder: 'Search name, IP, vendor…', text: (c) => `${c.name} ${c.ip} ${c.vendor}` }}
        filters={[
          { key: 'kind', label: 'Types', options: ['cctv', 'face', 'anpr'].map((k) => ({ value: k, label: k.toUpperCase() })), predicate: (c, v) => c.kind === v },
          { key: 'status', label: 'Statuses', options: ['online', 'degraded', 'obstructed', 'offline', 'disabled'].map((k) => ({ value: k, label: k })), predicate: (c, v) => c.status === v },
          { key: 'vendor', label: 'Vendors', options: [...new Set(cams.map((c) => c.vendor))].map((k) => ({ value: k, label: k })), predicate: (c, v) => c.vendor === v },
        ]}
        columns={[
          { key: 'name', header: 'Camera', cell: (c) => <span><span className="block font-medium">{c.name}</span><span className="text-xs text-muted-foreground">{c.location}</span></span>, sort: (c) => c.name },
          { key: 'kind', header: 'Type', cell: (c) => <Pill tone={c.kind === 'anpr' ? 'info' : c.kind === 'face' ? 'violet' : 'muted'}>{c.kind.toUpperCase()}</Pill> },
          { key: 'ip', header: 'IP', cell: (c) => <span className="mono text-xs">{c.ip}</span>, sort: (c) => c.ip },
          { key: 'vendor', header: 'Vendor', cell: (c) => c.vendor, hideable: true },
          { key: 'stream', header: 'Stream', cell: (c) => <span className="text-xs">{c.resolution} @ {c.fps}</span>, hideable: true },
          { key: 'frame', header: 'Last frame', cell: (c) => <span className="text-xs">{ago(c.lastFrameAt)}</span>, sort: (c) => c.lastFrameAt, hideable: true },
          { key: 'status', header: 'Status', cell: (c) => <StatusBadge status={c.status} />, sort: (c) => c.status },
        ]}
        onRowClick={(c) => router.push(`/cameras/${c.id}`)}
        rowActions={(c) => [
          { label: 'Open camera', icon: Eye, onSelect: () => router.push(`/cameras/${c.id}`) },
          { label: 'Edit', icon: Pencil, onSelect: () => cameraForm(c) },
          ...cameraActions(c, router).filter((a) => !['Open full screen', 'View camera activity'].includes(a.label)),
          { label: 'Remove camera…', icon: Trash2, destructive: true, onSelect: async () => { const r = await askReason({ title: `Remove ${c.name}?`, description: 'Recorded footage is kept per retention policy.', confirmText: 'Remove', destructive: true }); if (r) run(() => deleteCamera(c.id, r), { success: 'Camera removed' }) } },
        ]}
        bulk={[{ label: 'Disable', icon: PowerOff, destructive: true, run: async (rows) => { const r = await askReason({ title: `Disable ${rows.length} cameras?`, confirmText: 'Disable', destructive: true }); if (r) run(() => Promise.all(rows.map((c) => setCameraEnabled(c.id, false, r))), { success: `${rows.length} cameras disabled` }) } }]}
      />
    </div>
  )
}
