import { action } from '../data/action'
import { db, getActor, insert, notify, nowIso, patch, recordAudit, restoreRecord, softDelete, uid, ValidationError } from '../data/store'
import type { Occupant, ParkingArea, Vehicle, VehicleSession } from '../data/types'
import { raiseIncident } from './incidents'
import { regionNow, regionInfo, US_PLATE_RE, normUsPlate } from '../data/locale'

const IN_PLATE_RE = /^([A-Z]{2}\s?\d{1,2}\s?[A-Z]{1,3}\s?\d{1,4}|\d{2}\s?BH\s?\d{4}\s?[A-Z]{1,2})$/i
/** Plate format of the active region (India: state code + RTO + series + number; US: 2–8 letters and digits). */
export const PLATE_RE = { test: (p: string) => (regionNow() === 'US' ? US_PLATE_RE : IN_PLATE_RE).test(p) }
/** Letters and digits only: how plates are compared (a read has no spaces or dashes). */
export const plateKey = (p: string) => p.toUpperCase().replace(/[^A-Z0-9]/g, '')
export function normPlate(p: string) {
  if (regionNow() === 'US') return normUsPlate(p)
  const s = p.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const bh = s.match(/^(\d{2})BH(\d{4})([A-Z]{1,2})$/)
  if (bh) return `${bh[1]} BH ${bh[2]} ${bh[3]}`
  const m = s.match(/^([A-Z]{2})(\d{1,2})([A-Z]{1,3})(\d{1,4})$/)
  return m ? `${m[1]} ${m[2].padStart(2, '0')} ${m[3]} ${m[4]}` : p.toUpperCase().trim()
}

/** BR-003 / BR-004: every occupant accounted for; low-confidence → manual review. */
export function decide(plateConfidence: number, vehicle: Vehicle | undefined, occupants: Occupant[]): { status: VehicleSession['status']; reasons: string[] } {
  const t = db().settings.thresholds
  const reasons: string[] = []
  if (!vehicle) reasons.push('Plate not in the authorised vehicle register')
  else if (vehicle.status !== 'authorised') return { status: 'denied', reasons: [`Vehicle ${vehicle.status}`] }
  else if (new Date(vehicle.validTill) < new Date()) reasons.push('Vehicle authorisation expired')
  if (plateConfidence < t.alpr) reasons.push(`Plate read confidence ${(plateConfidence * 100).toFixed(0)}% below ${(t.alpr * 100).toFixed(0)}%`)
  const driver = occupants.find((o) => o.seat === 'driver')
  if (!driver) reasons.push('Driver face not captured')
  occupants.forEach((o) => {
    if (o.quality < t.quality) reasons.push(`${seatLabel(o.seat)}: image quality too low`)
    else if (o.status === 'unknown') reasons.push(`${seatLabel(o.seat)}: unidentified${o.note ? ` (${o.note.charAt(0).toLowerCase() + o.note.slice(1)})` : ''}`)
    else if (o.status === 'low_confidence' || o.confidence < t.faceMatch) reasons.push(`${seatLabel(o.seat)}: ${o.note ? o.note.charAt(0).toLowerCase() + o.note.slice(1) : 'low-confidence match'}`)
    else if (o.personId) {
      const e = db().employees.find((x) => x.id === o.personId)
      if (!e || e.status !== 'active') reasons.push(`${seatLabel(o.seat)}: identity ${e?.status ?? 'unknown'}`)
    }
  })
  if (vehicle && driver?.personId && !vehicle.ownerIds.includes(driver.personId) && driver.status === 'verified') reasons.push('Driver is not mapped to this vehicle')
  return { status: reasons.length ? 'manual_review' : 'allowed', reasons }
}
export function seatLabel(s: Occupant['seat']) {
  return { driver: 'Driver', front: 'Front passenger', rear_left: 'Rear-left passenger', rear_right: 'Rear-right passenger', rear_middle: 'Rear-middle passenger' }[s]
}

export function allocateBay(areaId: string, plate: string): string | null {
  const area = db().parkingAreas.find((a) => a.id === areaId) ?? db().parkingAreas[0]
  const bay = area.bays.find((b) => b.status === 'free')
  if (!bay) return null
  patch('parkingAreas', area.id, { bays: area.bays.map((b) => (b.id === bay.id ? { ...b, status: 'occupied', plate } : b)) }, { type: 'parking_area', silent: true })
  return bay.code
}

export const recordGateRead = action('vehicles.recordGateRead', function recordGateRead(input: { plate: string; plateConfidence: number; gateId: string; occupants: Occupant[]; direction?: 'in' | 'out' }) {
  const d = db()
  const plate = normPlate(input.plate)
  const v = d.vehicles.find((x) => !x.deletedAt && plateKey(x.plate) === plateKey(plate))
  const { status, reasons } = decide(input.plateConfidence, v, input.occupants)
  const now = nowIso()
  const bay = status === 'allowed' && v ? allocateBay(v.parkingAreaId ?? 'pa-p1', plate) : null
  const s: VehicleSession = { id: uid('vs'), createdAt: now, updatedAt: now, vehicleId: v?.id ?? null, plate, plateConfidence: input.plateConfidence, gateId: input.gateId, at: now, direction: input.direction ?? 'in', occupants: input.occupants, status, reasons, decidedBy: status === 'allowed' ? 'SecuredPD (automatic)' : null, decisionNote: null, bayId: bay, image: 1, exitAt: null }
  insert('vehicleSessions', s, { type: 'vehicle_session', label: `${plate} at gate`, action: status === 'allowed' ? 'VEHICLE_ENTRY_ALLOWED' : 'VEHICLE_HELD_FOR_REVIEW' })
  if (status === 'manual_review') {
    notify({ title: `Vehicle held at gate · ${plate}`, body: reasons.join(' · '), kind: 'access', href: `/vehicles/sessions/${s.id}`, forRoles: ['security_officer', 'security_supervisor', 'cso'] })
  }
  return s
})

export const manualDecision = action('vehicles.manualDecision', function manualDecision(id: string, approve: boolean, note: string, links: Record<number, string> = {}) {
  if (!note.trim()) throw new ValidationError('Record how the occupants were verified (or why entry was refused)')
  const s = db().vehicleSessions.find((x) => x.id === id)!
  const v = db().vehicles.find((x) => x.id === s.vehicleId)
  const occupants = s.occupants.map((o, i) => (links[i] ? { ...o, personId: links[i].startsWith('vt-') ? null : links[i], visitId: links[i].startsWith('vt-') ? links[i] : null, status: links[i].startsWith('vt-') ? 'visitor' as const : 'verified' as const, note: 'Verified manually by officer' } : o))
  const bay = approve ? allocateBay(v?.parkingAreaId ?? 'pa-pv', s.plate) : null
  const out = patch('vehicleSessions', id, { status: approve ? 'manual_approved' : 'denied', decidedBy: getActor().name, decisionNote: note, occupants, bayId: bay }, { type: 'vehicle_session', label: `${s.plate} at gate`, action: approve ? 'VEHICLE_MANUAL_APPROVE' : 'VEHICLE_MANUAL_DENY', reason: note })
  if (!approve) raiseIncident({ title: `Vehicle refused entry · ${s.plate}`, description: `${s.reasons.join('; ')}. Officer note: ${note}`, type: 'vehicle_exception', severity: 'medium', zoneId: 'zn-g-2', cameraId: 'cam-02', personIds: s.occupants.map((o) => o.personId).filter(Boolean) as string[], source: 'Gate 2 officer' })
  return out
})

export const markExit = action('vehicles.markExit', function markExit(id: string) {
  const s = db().vehicleSessions.find((x) => x.id === id)!
  if (s.bayId) {
    const area = db().parkingAreas.find((a) => a.bays.some((b) => b.code === s.bayId))
    if (area) patch('parkingAreas', area.id, { bays: area.bays.map((b) => (b.code === s.bayId ? { ...b, status: 'free', plate: null } : b)) }, { type: 'parking_area', silent: true })
  }
  return patch('vehicleSessions', id, { status: 'exited', exitAt: nowIso() }, { type: 'vehicle_session', label: `${s.plate}`, action: 'VEHICLE_EXIT' })
})

/**
 * A vehicle leaving through a gate camera: its plate closes the open entry (allowed or officer-approved, not yet
 * exited) and frees its bay. A plate with no entry on record still gets an exit record, flagged as such.
 */
export const recordGateExit = action('vehicles.recordGateExit', function recordGateExit(input: { plate: string; plateConfidence: number; gateId: string }) {
  const plate = normPlate(input.plate)
  const open = db().vehicleSessions
    .filter((x) => plateKey(x.plate) === plateKey(plate) && (x.status === 'allowed' || x.status === 'manual_approved') && !x.exitAt)
    .sort((a, b) => b.at.localeCompare(a.at))[0]
  if (open) {
    const done = markExit(open.id) as VehicleSession
    return { id: open.id, plate: open.plate, status: 'exited' as const, reasons: [] as string[], bayId: open.bayId, enteredAt: open.at, exitAt: done.exitAt, matched: true }
  }
  const now = nowIso()
  const v = db().vehicles.find((x) => !x.deletedAt && plateKey(x.plate) === plateKey(plate))
  const s: VehicleSession = { id: uid('vs'), createdAt: now, updatedAt: now, vehicleId: v?.id ?? null, plate, plateConfidence: input.plateConfidence, gateId: input.gateId, at: now, direction: 'out', occupants: [], status: 'exited', reasons: ['No entry on record for this plate'], decidedBy: 'SecuredPD (automatic)', decisionNote: null, bayId: null, image: 1, exitAt: now }
  insert('vehicleSessions', s, { type: 'vehicle_session', label: plate, action: 'VEHICLE_EXIT' })
  return { id: s.id, plate, status: 'exited' as const, reasons: s.reasons, bayId: null, enteredAt: null, exitAt: now, matched: false }
})

// ---------- register ----------
export const createVehicle = action('vehicles.createVehicle', function createVehicle(v: { plate: string; make: string; model: string; color: string; kind: Vehicle['kind']; ownerIds: string[]; validTill: string; parkingAreaId: string; schedule: Vehicle['schedule'] }) {
  const plate = normPlate(v.plate)
  if (!PLATE_RE.test(plate)) throw new ValidationError(regionInfo().plateHelp)
  if (db().vehicles.some((x) => !x.deletedAt && x.plate === plate)) throw new ValidationError(`${plate} is already registered`)
  if (!v.ownerIds.length) throw new ValidationError('Map the vehicle to at least one person')
  const now = nowIso()
  const rec: Vehicle = { ...v, plate, id: uid('veh'), createdAt: now, updatedAt: now, status: 'authorised' }
  return insert('vehicles', rec, { type: 'vehicle', label: plate })
})
export const updateVehicle = action('vehicles.updateVehicle', function updateVehicle(id: string, v: Partial<Vehicle>) {
  if (v.plate) {
    v.plate = normPlate(v.plate)
    if (!PLATE_RE.test(v.plate)) throw new ValidationError(regionInfo().plateHelp)
  }
  return patch('vehicles', id, v, { type: 'vehicle' })
})
export const setVehicleStatus = action('vehicles.setVehicleStatus', function setVehicleStatus(id: string, status: Vehicle['status'], reason: string) {
  if (status !== 'authorised' && !reason.trim()) throw new ValidationError('A reason is required')
  return patch('vehicles', id, { status, statusReason: reason || undefined }, { type: 'vehicle', action: status === 'authorised' ? 'VEHICLE_REAUTHORISE' : status === 'blocked' ? 'VEHICLE_BLOCK' : 'VEHICLE_SUSPEND', reason })
})
export const deleteVehicle = action('vehicles.deleteVehicle', function deleteVehicle(id: string, reason: string) {
  const out = softDelete('vehicles', id, reason, 'vehicle')
  // bulk-delete detection
  const me = getActor()
  const since = Date.now() - 10 * 60_000
  const recent = db().audit.filter((a) => a.action === 'DELETE' && a.actor.id === me.employeeId && new Date(a.at).getTime() > since).length
  const threshold = db().settings.security.bulkDeleteThreshold
  if (recent === threshold) {
    const now = nowIso()
    insert('risks', { id: uid('risk'), createdAt: now, updatedAt: now, userId: me.employeeId, kind: 'bulk_delete', at: now, detail: `${recent} records deleted in 10 minutes by ${me.name}`, severity: 'high', status: 'open', ip: me.ip }, { type: 'risk_detection', label: 'Bulk deletion', action: 'RISK_DETECTED' })
    notify({ title: 'Bulk deletion detected', body: `${me.name} deleted ${recent} records in 10 minutes`, kind: 'security', href: '/audit/risk', forRoles: ['cso', 'auditor'] })
  }
  return out
})
export const restoreVehicle = action('vehicles.restoreVehicle', function restoreVehicle(id: string) {
  return restoreRecord('vehicles', id, 'vehicle', 'Undo delete')
})

// ---------- parking ----------
export const setBayStatus = action('vehicles.setBayStatus', function setBayStatus(areaId: string, bayId: string, status: ParkingArea['bays'][number]['status'], reservedFor?: string) {
  const area = db().parkingAreas.find((a) => a.id === areaId)!
  const bay = area.bays.find((b) => b.id === bayId)!
  if (status === 'free' && bay.status === 'occupied') recordAudit({ action: 'BAY_CLEARED', entity: { type: 'bay', id: bayId, label: `${area.name} ${bay.code}` }, changes: [{ field: 'plate', before: bay.plate, after: null }] })
  return patch('parkingAreas', areaId, { bays: area.bays.map((b) => (b.id === bayId ? { ...b, status, plate: status === 'occupied' ? b.plate : null, reservedFor: status === 'reserved' ? reservedFor ?? 'Reserved' : null } : b)) }, { type: 'parking_area', label: `${area.name} ${bay.code}`, action: 'BAY_UPDATE' })
})
export const addBays = action('vehicles.addBays', function addBays(areaId: string, count: number) {
  const area = db().parkingAreas.find((a) => a.id === areaId)!
  const prefix = area.bays[0]?.code.split('-')[0] ?? 'X'
  const start = area.bays.length
  const bays = [...area.bays, ...Array.from({ length: count }, (_, k) => ({ id: `${prefix}-${String(start + k + 1).padStart(2, '0')}`, code: `${prefix}-${String(start + k + 1).padStart(2, '0')}`, status: 'free' as const, plate: null, reservedFor: null }))]
  return patch('parkingAreas', areaId, { bays }, { type: 'parking_area', label: area.name, action: 'BAYS_ADDED' })
})
export const createParkingArea = action('vehicles.createParkingArea', function createParkingArea(name: string, level: string, kind: ParkingArea['kind'], bays: number) {
  const now = nowIso()
  const prefix = name.replace(/[^A-Z]/gi, '').slice(0, 1).toUpperCase() || 'Z'
  const a: ParkingArea = { id: uid('pa'), createdAt: now, updatedAt: now, name, level, kind, bays: Array.from({ length: bays }, (_, k) => ({ id: `${prefix}-${String(k + 1).padStart(2, '0')}`, code: `${prefix}-${String(k + 1).padStart(2, '0')}`, status: 'free', plate: null, reservedFor: null })) }
  return insert('parkingAreas', a, { type: 'parking_area', label: name })
})
