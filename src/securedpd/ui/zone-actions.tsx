'use client'

import { openDoorStation } from './gate-station'

import type { useRouter } from 'next/navigation'
import { Eye, Pencil, Lock, Unlock, DoorOpen, Trash2, Users, Plus, DoorClosed, RotateCcw, Siren, MonitorSmartphone } from 'lucide-react'
import { db } from '../data/store'
import type { AccessPoint, Zone } from '../data/types'
import { askReason, openForm, run } from './dialogs'
import type { MenuAction } from './kit'
import { createZone, updateZone, deleteZone, lockdownZone, createAccessPoint, setAccessPointMode, pulseOpen, deleteAccessPoint } from '../services/access'
import { raiseIncidentDialog } from './incident-dialogs'

export function zoneForm(existing?: Zone) {
  const d = db()
  const buildings = d.settings.facilities[0].buildings
  return openForm({
    title: existing ? `Edit ${existing.name}` : 'Create a zone', wide: true,
    description: 'Zones are the unit of access. High-security zones need two approvals for any rule and escorts for visitors.',
    fields: [
      { name: 'name', label: 'Zone name', required: true },
      { name: 'code', label: 'Code', required: true, pattern: /^[A-Za-z0-9-]{2,10}$/, patternMessage: '2–10 letters, digits or dashes' },
      { name: 'building', label: 'Building', type: 'select', required: true, options: buildings.map((b) => ({ value: b.name, label: b.name })) },
      { name: 'floor', label: 'Floor', type: 'select', required: true, options: [...new Set(buildings.flatMap((b) => b.floors))].map((f) => ({ value: f, label: f === 'G' ? 'Ground' : f })) },
      { name: 'classification', label: 'Classification', type: 'select', required: true, options: [{ value: 'general', label: 'General' }, { value: 'restricted', label: 'Restricted' }, { value: 'high_security', label: 'High security' }, { value: 'private', label: 'Private (aggregate counts only)' }] },
      { name: 'ownerDeptId', label: 'Owning department', type: 'select', required: true, options: d.departments.filter((x) => !x.deletedAt).map((x) => ({ value: x.id, label: x.name })) },
      { name: 'capacity', label: 'Capacity', type: 'number', required: true, min: 1, max: 5000 },
      { name: 'description', label: 'Description' },
      { name: 'antiPassback', label: 'Anti-passback', type: 'switch' },
      { name: 'tailgatingDetection', label: 'Tailgating detection', type: 'switch' },
      { name: 'escortRequired', label: 'Visitors need an escort', type: 'switch' },
    ],
    initial: existing ?? { building: 'Tower A', floor: 'G', classification: 'restricted', capacity: 20, antiPassback: true, tailgatingDetection: true, escortRequired: false },
    submitText: existing ? 'Save' : 'Create zone',
    onSubmit: (v) => {
      const payload = { name: v.name, code: v.code, facility: 'HQ Campus', building: v.building, floor: v.floor, classification: v.classification, ownerDeptId: v.ownerDeptId, capacity: Number(v.capacity), description: v.description ?? '', antiPassback: !!v.antiPassback, tailgatingDetection: !!v.tailgatingDetection, escortRequired: !!v.escortRequired }
      return existing ? run(() => updateZone(existing.id, payload), { success: 'Zone updated' }) : run(() => createZone(payload), { success: (z) => `${z.name} created`, description: 'Add access points and permission rules next' })
    },
  })
}

export function accessPointForm(zoneId: string) {
  const d = db()
  return openForm({
    title: 'Add an access point', wide: true,
    fields: [
      { name: 'name', label: 'Name', required: true, placeholder: 'e.g. Finance Records · Door 4' },
      { name: 'kind', label: 'Type', type: 'select', required: true, options: [{ value: 'door', label: 'Door' }, { value: 'turnstile', label: 'Turnstile' }, { value: 'gate', label: 'Gate' }, { value: 'barrier', label: 'Vehicle barrier' }] },
      { name: 'controller', label: 'Controller', required: true, placeholder: 'HID VertX #31' },
      { name: 'protocol', label: 'Protocol', type: 'select', required: true, options: ['OSDP v2', 'Wiegand', 'Vendor SDK'].map((p) => ({ value: p, label: p })) },
      { name: 'cameraId', label: 'Covering camera', type: 'select', colSpan: 2, options: d.cameras.filter((c) => !c.deletedAt).map((c) => ({ value: c.id, label: c.name })) },
    ],
    initial: { kind: 'door', protocol: 'OSDP v2' },
    submitText: 'Add access point',
    onSubmit: (v) => run(() => createAccessPoint({ name: v.name, zoneId, kind: v.kind, controller: v.controller, protocol: v.protocol, cameraId: v.cameraId || null }), { success: 'Access point added', description: 'Controller paired over OSDP secure channel' }),
  })
}

export function zoneActions(z: Zone, router: ReturnType<typeof useRouter>, inDetail = false): MenuAction[] {
  return [
    { label: 'Open zone', icon: Eye, hidden: inDetail, onSelect: () => router.push(`/zones/${z.id}`) },
    { label: 'Edit zone', icon: Pencil, onSelect: () => zoneForm(z) },
    { label: 'Who has access', icon: Users, onSelect: () => router.push(`/zones/${z.id}?tab=access`) },
    { label: 'Add access point', icon: Plus, onSelect: () => accessPointForm(z.id) },
    { label: 'Raise incident here…', icon: Siren, onSelect: () => raiseIncidentDialog(router, { zoneId: z.id }) },
    z.status === 'locked_down'
      ? { label: 'Lift lockdown…', icon: Unlock, separatorBefore: true, onSelect: async () => { const r = await askReason({ title: `Lift lockdown on ${z.name}?`, confirmText: 'Lift lockdown' }); if (r) run(() => lockdownZone(z.id, false, r), { success: 'Lockdown lifted' }) } }
      : { label: 'Lock down…', icon: Lock, destructive: true, separatorBefore: true, onSelect: async () => { const r = await askReason({ title: `Lock down ${z.name}?`, description: 'Every door in the zone locks; only Security can open them. Fire-panel release still works (life safety).', confirmText: 'Lock down', destructive: true }); if (r) run(() => lockdownZone(z.id, true, r), { success: `${z.name} locked down`, undo: () => lockdownZone(z.id, false, 'Undo lockdown') }) } },
    { label: 'Delete zone…', icon: Trash2, destructive: true, onSelect: async () => { const r = await askReason({ title: `Delete ${z.name}?`, description: 'Only zones without access points can be deleted.', confirmText: 'Delete', destructive: true }); if (r) { const ok = await run(() => deleteZone(z.id, r), { success: 'Zone deleted' }); if (ok && inDetail) router.push('/zones') } } },
  ]
}

export function accessPointActions(a: AccessPoint): MenuAction[] {
  return [
    { label: 'Open door station', icon: MonitorSmartphone, hidden: a.kind !== 'door' && a.kind !== 'turnstile', onSelect: () => openDoorStation(a.id) },
    { label: 'Open once (pulse)…', icon: DoorOpen, onSelect: async () => { const r = await askReason({ title: `Open ${a.name}?`, description: 'Releases the lock for 5 seconds.', confirmText: 'Open now' }); if (r) run(() => pulseOpen(a.id, r), { success: `${a.name} opened` }) } },
    { label: 'Hold unlocked…', icon: Unlock, hidden: a.mode === 'unlocked', onSelect: async () => { const r = await askReason({ title: `Hold ${a.name} unlocked?`, description: 'The door stays unlocked until set back to normal. Alerts fire if left open.', confirmText: 'Hold unlocked', destructive: true }); if (r) run(() => setAccessPointMode(a.id, 'unlocked', r), { success: 'Door held unlocked', undo: () => setAccessPointMode(a.id, 'normal', 'Undo') }) } },
    { label: 'Lock (deny all)…', icon: DoorClosed, hidden: a.mode === 'locked', onSelect: async () => { const r = await askReason({ title: `Lock ${a.name}?`, description: 'Credentials are refused until set back to normal.', confirmText: 'Lock', destructive: true }); if (r) run(() => setAccessPointMode(a.id, 'locked', r), { success: 'Door locked', undo: () => setAccessPointMode(a.id, 'normal', 'Undo') }) } },
    { label: 'Back to normal', icon: RotateCcw, hidden: a.mode === 'normal', onSelect: () => run(() => setAccessPointMode(a.id, 'normal', 'Return to normal schedule'), { success: 'Door back to normal' }) },
    { label: 'Remove access point…', icon: Trash2, destructive: true, separatorBefore: true, onSelect: async () => { const r = await askReason({ title: `Remove ${a.name}?`, confirmText: 'Remove', destructive: true }); if (r) run(() => deleteAccessPoint(a.id, r), { success: 'Access point removed' }) } },
  ]
}
