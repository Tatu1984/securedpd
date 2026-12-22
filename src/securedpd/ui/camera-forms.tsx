'use client'

import { Play, Lock, Unlock, Download, Trash2, Link2, Film } from 'lucide-react'
import { db, recordAudit } from '../data/store'
import type { Camera, Clip } from '../data/types'
import { askReason, openForm, run, openCustom } from './dialogs'
import type { MenuAction } from './kit'
import { createCamera, updateCamera, setLegalHold, deleteClip } from '../services/ops'
import { attachClip } from '../services/incidents'
import { CameraTile } from './camera-tile'
import { DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { dts } from '../lib/format'
import { downloadFile } from '../lib/format'
import { toast } from 'sonner'

export function cameraForm(existing?: Camera) {
  const d = db()
  return openForm({
    title: existing ? `Edit ${existing.name}` : 'Add a camera', wide: true,
    description: 'Cameras are discovered over ONVIF or added by RTSP URL. Credentials are stored in Vault, never in the configuration.',
    fields: [
      { name: 'name', label: 'Name', required: true, colSpan: 2 },
      { name: 'kind', label: 'Type', type: 'select', required: true, options: [{ value: 'cctv', label: 'CCTV (people analytics)' }, { value: 'face', label: 'Face recognition' }, { value: 'anpr', label: 'ANPR / ALPR' }] },
      { name: 'vendor', label: 'Vendor', type: 'select', required: true, options: ['Hikvision', 'Axis', 'Hanwha', 'Bosch', 'CP Plus', 'Dahua'].map((v) => ({ value: v, label: v })) },
      { name: 'ip', label: 'IP address', required: true, placeholder: '10.30.2.71' },
      { name: 'rtsp', label: 'RTSP URL', required: true, placeholder: 'rtsp://10.30.2.71:554/stream1', pattern: /^rtsp:\/\//, patternMessage: 'Must start with rtsp://' },
      { name: 'zoneId', label: 'Zone', type: 'select', required: true, options: d.zones.filter((z) => !z.deletedAt).map((z) => ({ value: z.id, label: z.name })) },
      { name: 'accessPointId', label: 'Watches access point', type: 'select', options: [{ value: '__none', label: 'None' }, ...d.accessPoints.filter((a) => !a.deletedAt).map((a) => ({ value: a.id, label: a.name }))] },
      { name: 'location', label: 'Location label', required: true, placeholder: 'Tower A · Floor 3' },
      { name: 'resolution', label: 'Resolution', type: 'select', required: true, options: ['1920×1080', '2688×1520', '3840×2160'].map((v) => ({ value: v, label: v })) },
      { name: 'fps', label: 'Frame rate', type: 'number', required: true, min: 5, max: 60 },
      { name: 'image', label: 'Preview still', type: 'select', options: ['1', '2', '3', '4', '5', '6', '7', '8'].map((v) => ({ value: v, label: `Still ${v}` })) },
    ],
    initial: existing ? { ...existing, image: String(existing.image), accessPointId: existing.accessPointId ?? '__none' } : { kind: 'cctv', vendor: 'Hikvision', resolution: '1920×1080', fps: 25, image: '2', accessPointId: '__none' },
    submitText: existing ? 'Save camera' : 'Add camera',
    onSubmit: (v) => {
      const analytics = v.kind === 'anpr' ? ['ALPR', 'Vehicle detection', 'Occupant count'] : v.kind === 'face' ? ['Face recognition', 'Liveness', 'People count', 'Tailgating'] : ['People count', 'Loitering', 'Obstruction']
      const payload = { name: v.name, kind: v.kind, vendor: v.vendor, ip: v.ip, rtsp: v.rtsp, zoneId: v.zoneId, accessPointId: v.accessPointId === '__none' ? null : v.accessPointId, location: v.location, resolution: v.resolution, fps: Number(v.fps), image: Number(v.image), analytics }
      return existing ? run(() => updateCamera(existing.id, payload), { success: 'Camera updated' }) : run(() => createCamera(payload), { success: (c) => `${c.name} added`, description: 'Stream connected · analytics running' })
    },
  })
}

export function playClip(c: Clip) {
  const cam = db().cameras.find((x) => x.id === c.cameraId)
  recordAudit({ action: 'VIEW_SENSITIVE', entity: { type: 'clip', id: c.id, label: c.label }, sensitive: true })
  return openCustom(() => (
    <DialogContent className="dark max-w-[min(1000px,95vw)] border-white/10 bg-[#05070d] text-white">
      <DialogHeader><DialogTitle className="flex items-center gap-2"><Film className="size-4" />{c.label}</DialogTitle><DialogDescription>{cam?.name} · {dts(c.from)} → {dts(c.to)} · SHA-256 {c.hash}{c.legalHold ? ' · legal hold' : ''}</DialogDescription></DialogHeader>
      {cam && <CameraTile cam={cam} className="aspect-video w-full" showMenu={false} />}
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10"><div className="h-full w-1/3 animate-pulse rounded-full bg-violet-400" /></div>
      <p className="text-xs text-white/60">Viewing this clip was recorded in the sensitive-access log with your name, IP and device.</p>
    </DialogContent>
  ))
}

export function clipActions(c: Clip): MenuAction[] {
  return [
    { label: 'Play clip', icon: Play, onSelect: () => playClip(c) },
    { label: 'Export (watermarked)', icon: Download, onSelect: () => { downloadFile(`${c.label.replace(/[^a-z0-9]+/gi, '-')}.txt`, `SecuredPD evidence export\nClip: ${c.label}\nCamera: ${c.cameraId}\nFrom: ${c.from}\nTo: ${c.to}\nHash: ${c.hash}\nExported by the signed-in user; watermark applied.\n`, 'text/plain'); recordAudit({ action: 'EXPORT', entity: { type: 'clip', id: c.id, label: c.label }, sensitive: true }); toast.success('Clip exported', { description: 'Watermarked with your identity · export logged' }) } },
    { label: 'Attach to incident…', icon: Link2, hidden: !!c.incidentId, onSelect: () => openForm({ title: 'Attach clip to incident', fields: [{ name: 'inc', label: 'Incident', type: 'select', required: true, options: db().incidents.filter((i) => !i.deletedAt && i.status !== 'closed').map((i) => ({ value: i.id, label: `#${i.number} ${i.title}` })) }], onSubmit: (v) => run(() => attachClip(String(v.inc), c), { success: 'Clip attached', description: 'Legal hold switched on' }) }) },
    c.legalHold
      ? { label: 'Release legal hold…', icon: Unlock, onSelect: async () => { const r = await askReason({ title: 'Release legal hold?', description: 'The clip will follow the normal 30-day retention again.', confirmText: 'Release' }); if (r) run(() => setLegalHold(c.id, false, r), { success: 'Legal hold released' }) } }
      : { label: 'Place legal hold', icon: Lock, onSelect: () => run(() => setLegalHold(c.id, true, 'Placed manually'), { success: 'Legal hold placed' }) },
    { label: 'Delete clip…', icon: Trash2, destructive: true, separatorBefore: true, onSelect: async () => { const r = await askReason({ title: `Delete “${c.label}”?`, confirmText: 'Delete', destructive: true }); if (r) run(() => deleteClip(c.id, r), { success: 'Clip deleted' }) } },
  ]
}
