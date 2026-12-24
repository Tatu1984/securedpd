'use client'

import type { useRouter } from 'next/navigation'
import { regionInfo } from '@/securedpd/data/locale'
import { Pencil, Ban, PauseCircle, PlayCircle, Trash2, Eye, Users } from 'lucide-react'
import { db } from '../data/store'
import type { MenuAction } from './kit'
import { askReason } from './dialogs'
import { setVehicleStatus, deleteVehicle, restoreVehicle } from '../services/vehicles'
import type { Vehicle } from '../data/types'
import { openForm, run } from './dialogs'
import { createVehicle, updateVehicle } from '../services/vehicles'

export function vehicleFormDialog(initial: Partial<Vehicle> = {}, existing?: Vehicle) {
  const d = db()
  const in1y = new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10)
  return openForm({
    title: existing ? `Edit ${existing.plate}` : 'Register a vehicle',
    description: existing ? 'Changes are recorded with before/after values.' : 'The vehicle can enter only when the plate, the driver and every occupant are verified.',
    wide: true,
    fields: [
      { name: 'plate', label: 'Number plate', required: true, placeholder: regionInfo().plateExample, help: regionInfo().plateHelp.replace(/^Enter a valid /, 'Format: ') },
      { name: 'kind', label: 'Type', type: 'select', required: true, options: [{ value: 'car', label: 'Car' }, { value: 'suv', label: 'SUV' }, { value: 'two_wheeler', label: 'Two-wheeler' }, { value: 'van', label: 'Van' }, { value: 'truck', label: 'Truck' }] },
      { name: 'make', label: 'Make', required: true },
      { name: 'model', label: 'Model', required: true },
      { name: 'color', label: 'Colour', required: true },
      { name: 'validTill', label: 'Authorised until', type: 'date', required: true },
      { name: 'parkingAreaId', label: 'Default parking', type: 'select', required: true, options: d.parkingAreas.filter((a) => !a.deletedAt).map((a) => ({ value: a.id, label: a.name })) },
      { name: 'schedule', label: 'Entry schedule', type: 'select', required: true, options: [{ value: 'any_time', label: 'Any time' }, { value: 'office_hours', label: 'Office hours' }, { value: 'weekdays', label: 'Weekdays only' }] },
      { name: 'ownerIds', label: 'Mapped people (drivers)', type: 'multiselect', required: true, colSpan: 2, options: d.employees.filter((e) => !e.deletedAt && e.status === 'active').map((e) => ({ value: e.id, label: e.name, hint: e.empId })) },
    ],
    initial: { kind: 'car', validTill: in1y, parkingAreaId: 'pa-p1', schedule: 'any_time', ...(existing ?? {}), ...initial, ...(existing ? { validTill: existing.validTill.slice(0, 10) } : {}) },
    submitText: existing ? 'Save changes' : 'Register vehicle',
    onSubmit: (v) => {
      const payload = { plate: String(v.plate), make: String(v.make), model: String(v.model), color: String(v.color), kind: v.kind, ownerIds: v.ownerIds as string[], validTill: new Date(String(v.validTill)).toISOString(), parkingAreaId: String(v.parkingAreaId), schedule: v.schedule }
      if (existing) return run(() => updateVehicle(existing.id, payload), { success: 'Vehicle updated' })
      return run(() => createVehicle(payload), { success: (r) => `${r.plate} registered`, description: 'Authorised for entry' })
    },
  })
}

export function vehicleActions(v: Vehicle, router: ReturnType<typeof useRouter>, inDetail = false): MenuAction[] {
  return [
    { label: 'Open vehicle', icon: Eye, hidden: inDetail, onSelect: () => router.push(`/vehicles/register/${v.id}`) },
    { label: 'Edit details', icon: Pencil, onSelect: () => vehicleFormDialog({}, v) },
    { label: 'Change drivers…', icon: Users, onSelect: () => openForm({ title: `Drivers of ${v.plate}`, fields: [{ name: 'ownerIds', label: 'Mapped people', type: 'multiselect', required: true, options: db().employees.filter((e) => !e.deletedAt && e.status === 'active').map((e) => ({ value: e.id, label: e.name, hint: e.empId })) }], initial: { ownerIds: v.ownerIds }, onSubmit: (x) => run(() => updateVehicle(v.id, { ownerIds: x.ownerIds }), { success: 'Drivers updated' }) }) },
    v.status === 'authorised'
      ? { label: 'Suspend…', icon: PauseCircle, onSelect: async () => { const r = await askReason({ title: `Suspend ${v.plate}?`, description: 'The plate is refused at the gate until reauthorised.', confirmText: 'Suspend', destructive: true }); if (r) run(() => setVehicleStatus(v.id, 'suspended', r), { success: `${v.plate} suspended`, undo: () => setVehicleStatus(v.id, 'authorised', 'Undo') }) } }
      : { label: 'Reauthorise', icon: PlayCircle, onSelect: () => run(() => setVehicleStatus(v.id, 'authorised', ''), { success: `${v.plate} reauthorised` }) },
    { label: 'Block…', icon: Ban, destructive: true, hidden: v.status === 'blocked', onSelect: async () => { const r = await askReason({ title: `Block ${v.plate}?`, description: 'Blocked plates raise an alert if they reach any gate.', confirmText: 'Block', destructive: true }); if (r) run(() => setVehicleStatus(v.id, 'blocked', r), { success: `${v.plate} blocked` }) } },
    { label: 'Delete…', icon: Trash2, destructive: true, separatorBefore: true, onSelect: async () => { const r = await askReason({ title: `Delete ${v.plate}?`, description: 'Recorded in the deleted-records register with your IP and device. Restorable with approval.', confirmText: 'Delete', destructive: true }); if (r) { const ok = await run(() => deleteVehicle(v.id, r), { success: `${v.plate} deleted`, undo: () => restoreVehicle(v.id) }); if (ok && inDetail) router.push('/vehicles/register') } } },
  ]
}

