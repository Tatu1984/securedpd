// Events from devices and connected systems (cameras, gates, door controllers, HRMS), received through
// /api/v1/ingest with a scoped API key. They run as the system, named after the key that sent them.
import { action } from '../data/action'
import { db, insert, notify, nowIso, patch, recordAudit, uid } from '../data/store'
import { ValidationError } from '../data/errors'
import type { CameraStatus, Employee, EmployeeStatus } from '../data/types'
import { placeInZone } from '../data/floorplans'
import { stepInside } from '../data/geometry'
import { raiseIncident } from './incidents'
import { createEmployee, setEmployeeStatus } from './people'
import { recordGateRead } from './vehicles'

const MIN = 60_000

/** A face seen by a camera: the person's location becomes "detected" near that camera (CCTV-002/003/005, LOC). */
export const faceSighting = action('ingest.faceSighting', function faceSighting(v: { cameraId: string; personId: string | null; confidence: number }) {
  const d = db()
  const cam = d.cameras.find((c) => c.id === v.cameraId && !c.deletedAt)
  if (!cam || !cam.zoneId) throw new ValidationError('Unknown camera, or the camera has no zone')
  const zone = d.zones.find((z) => z.id === cam.zoneId)!
  const now = nowIso()
  patch('cameras', cam.id, { lastFrameAt: now }, { type: 'camera', silent: true })
  const threshold = d.settings.thresholds.faceMatch
  const known = v.personId ? d.employees.find((e) => e.id === v.personId && !e.deletedAt) : undefined
  if (known && v.confidence >= threshold) {
    const near = cam.pos && zone.shape?.length ? stepInside(cam.pos, zone.shape, 3) : null
    const pos = near ? { x: near[0], y: near[1], accuracy: 2 } : placeInZone(zone, 'detected', 'Face camera', d.accessPoints)
    const p = d.presence.find((x) => x.personId === known.id)
    if (p) patch('presence', p.id, { zoneId: zone.id, at: now, confidence: 'detected', source: 'Face camera', ...pos }, { type: 'presence', silent: true })
    else insert('presence', { id: uid('pr'), createdAt: now, updatedAt: now, personId: known.id, visitId: null, zoneId: zone.id, at: now, confidence: 'detected', source: 'Face camera', ...pos }, { type: 'presence', label: `${known.name} seen in ${zone.name}`, action: 'PRESENCE' })
    // Seen in a zone they may not enter: an unauthorised-presence incident (ZAC-006 / ALT-002).
    const allowed = known.clearance === 'high_security' || (known.clearance === 'restricted' && zone.classification !== 'high_security') || zone.classification === 'general' || zone.classification === 'private'
    if (!allowed) return { result: 'unauthorised', incident: openOnce(cam.id, zone.id, `${known.name} in ${zone.name} without clearance`, 'restricted_zone', [known.id]) }
    return { result: 'located', personId: known.id, zone: zone.name }
  }
  // An unknown (or low-confidence) face in a restricted area is an incident; in general areas it is only logged.
  if (zone.classification === 'restricted' || zone.classification === 'high_security') {
    return { result: 'unknown', incident: openOnce(cam.id, zone.id, `Unknown person in ${zone.name}`, 'unknown_person', []) }
  }
  recordAudit({ action: 'UNKNOWN_FACE_SEEN', entity: { type: 'camera', id: cam.id, label: cam.name }, reason: `Confidence ${v.confidence.toFixed(2)} below ${threshold} in ${zone.name}` })
  return { result: 'unknown' }
})

/** One incident per camera and kind within 5 minutes, so a person standing in view does not raise dozens. */
function openOnce(cameraId: string, zoneId: string, title: string, type: 'unknown_person' | 'restricted_zone', personIds: string[]) {
  const recent = db().incidents.find((i) => i.cameraId === cameraId && i.type === type && Date.now() - new Date(i.createdAt).getTime() < 5 * MIN)
  if (recent) {
    const more = personIds.filter((p) => !recent.personIds.includes(p))
    if (more.length) patch('incidents', recent.id, { personIds: [...recent.personIds, ...more] }, { type: 'incident', silent: true })
    return recent.id
  }
  const zone = db().zones.find((z) => z.id === zoneId)
  return raiseIncident({ title, description: `Reported by camera ${cameraId}${zone ? ` in ${zone.name}` : ''}.`, type, severity: zone?.classification === 'high_security' ? 'critical' : 'high', zoneId, cameraId, personIds, source: 'Face recognition' }).id
}

const CAM_STATUS: CameraStatus[] = ['online', 'offline', 'degraded', 'obstructed']
/** Camera health from the VMS or edge agent (CCTV-006, PLT-004): changes are audited and alert security. */
export const cameraHealth = action('ingest.cameraHealth', function cameraHealth(v: { cameraId: string; status: CameraStatus; reason?: string }) {
  const cam = db().cameras.find((c) => c.id === v.cameraId && !c.deletedAt)
  if (!cam) throw new ValidationError('Unknown camera')
  if (!CAM_STATUS.includes(v.status)) throw new ValidationError(`Status must be one of ${CAM_STATUS.join(', ')}`)
  const now = nowIso()
  if (cam.status === v.status) {
    if (v.status === 'online') patch('cameras', cam.id, { lastFrameAt: now }, { type: 'camera', silent: true })
    return { changed: false }
  }
  patch('cameras', cam.id, { status: v.status, statusReason: v.reason ?? undefined, ...(v.status === 'online' ? { lastFrameAt: now } : {}) }, { type: 'camera', action: v.status === 'online' ? 'CAMERA_RECOVERED' : 'CAMERA_FAULT', reason: v.reason ?? v.status })
  if (v.status !== 'online') notify({ title: v.status === 'obstructed' ? 'Camera obstructed' : `Camera ${v.status}`, body: `${cam.name}${v.reason ? ` — ${v.reason}` : ''}`, kind: 'system', href: `/cameras/${cam.id}`, forRoles: ['cso', 'security_supervisor', 'security_officer'] })
  return { changed: true }
})

export interface HrmsRow { empId: string; name: string; email: string; phone?: string; departmentCode: string; designation: string; status?: EmployeeStatus; managerEmpId?: string | null }
/**
 * Employees from the HRMS (PLT-003). New people are created with the basic 'employee' role (platform roles are
 * managed in SecuredPD); changes are applied field by field; leavers are terminated, which revokes their phones
 * and ends their sessions at once (IAM-005).
 */
export const hrmsUpsert = action('ingest.hrmsUpsert', function hrmsUpsert(rows: HrmsRow[]) {
  const d = db()
  const out = { created: 0, updated: 0, terminated: 0, unchanged: 0, errors: [] as { empId: string; error: string }[] }
  for (const r of rows) {
    try {
      const dep = d.departments.find((x) => !x.deletedAt && x.code.toLowerCase() === r.departmentCode.trim().toLowerCase())
      if (!dep) throw new ValidationError(`Unknown department code ${r.departmentCode}`)
      const existing = db().employees.find((e) => !e.deletedAt && e.empId.toLowerCase() === r.empId.trim().toLowerCase())
      const managerId = r.managerEmpId ? db().employees.find((e) => e.empId.toLowerCase() === r.managerEmpId!.toLowerCase())?.id ?? null : null
      if (!existing) {
        if (r.status === 'terminated') { out.unchanged++; continue }
        const created = createEmployee({ empId: r.empId, name: r.name, email: r.email, phone: r.phone ?? '', departmentId: dep.id, designation: r.designation, managerId, role: 'employee', clearance: 'general', joinedAt: '' })
        // A person who arrives already suspended (or on leave) in HR starts that way here too, not as active.
        if (r.status && r.status !== created.status) setEmployeeStatus(created.id, r.status, `Marked ${r.status.replace('_', ' ')} in HRMS`)
        out.created++
        continue
      }
      const want: Partial<Employee> = { name: r.name.trim(), email: r.email.trim().toLowerCase(), departmentId: dep.id, designation: r.designation.trim(), ...(r.phone !== undefined ? { phone: r.phone.trim() } : {}), ...(r.managerEmpId !== undefined ? { managerId } : {}) }
      const changed = Object.fromEntries(Object.entries(want).filter(([k, v]) => (existing as unknown as Record<string, unknown>)[k] !== v))
      if (Object.keys(changed).length) { patch('employees', existing.id, changed, { type: 'employee', action: 'HRMS_UPDATE', reason: 'Synchronised from HRMS' }); out.updated++ }
      if (r.status && r.status !== existing.status) {
        setEmployeeStatus(existing.id, r.status, r.status === 'active' ? 'Reactivated in HRMS' : `Marked ${r.status.replace('_', ' ')} in HRMS`)
        if (r.status === 'terminated') out.terminated++
        else if (!Object.keys(changed).length) out.updated++
      } else if (!Object.keys(changed).length) out.unchanged++
    } catch (e) {
      out.errors.push({ empId: r.empId, error: (e as Error).message })
    }
  }
  recordAudit({ action: 'HRMS_SYNC', entity: { type: 'integration', id: 'hrms', label: 'HRMS synchronisation' }, changes: [{ field: 'employees', before: `${rows.length} rows received`, after: `${out.created} created, ${out.updated} updated, ${out.terminated} terminated, ${out.errors.length} rejected` }] })
  return out
})

/** Marks when an API key was last used (at most once a minute). */
export const keyUsed = action('ingest.keyUsed', function keyUsed(keyId: string) {
  const k = db().apiKeys.find((x) => x.id === keyId)
  if (k && (!k.lastUsed || Date.now() - new Date(k.lastUsed).getTime() > MIN)) patch('apiKeys', keyId, { lastUsed: nowIso() }, { type: 'api_key', silent: true })
  return true
})

/** A detection from the AI pipeline / video analytics, in the event format the pipeline already sends. */
export interface DetectionEvent {
  cameraId: string
  eventType: 'VEHICLE_DETECTED' | 'VEHICLE_ENTERED_SLOT' | 'VEHICLE_LEFT_SLOT' | 'SLOT_OCCUPIED' | 'SLOT_VACATED' | 'LICENSE_PLATE_READ' | 'ANOMALY_DETECTED'
  objectType: string
  confidence: number
  bbox: { x: number; y: number; width: number; height: number }
  trackingId?: string
  vehicleType?: string
  vehicleColor?: string
  licensePlate?: string
  frameUrl?: string
}

const lastPlate = new Map<string, number>() // `${gate}:${plate}` -> time, so a pipeline resending a read does not open twice

/**
 * Maps pipeline detections into SecuredPD:
 * - LICENSE_PLATE_READ on a camera at a gate becomes a gate read (decision, bay, audit), once per plate per minute
 * - ANOMALY_DETECTED opens an incident (one per camera every 5 minutes)
 * - every event marks the camera as sending frames; vehicle and slot detections are counted
 */
export const detection = action('ingest.detection', function detection(events: DetectionEvent[]) {
  const d = db()
  const out = { accepted: 0, seen: 0, gateReads: [] as { plate: string; status: string }[], incidents: [] as string[], errors: [] as { cameraId: string; error: string }[] }
  const touched = new Set<string>()
  for (const ev of events) {
    const cam = d.cameras.find((c) => c.id === ev.cameraId && !c.deletedAt)
    if (!cam) { out.errors.push({ cameraId: ev.cameraId, error: 'Unknown camera — use the SecuredPD camera id (Cameras → camera → id)' }); continue }
    out.accepted++
    if (!touched.has(cam.id)) { touched.add(cam.id); patch('cameras', cam.id, { lastFrameAt: nowIso() }, { type: 'camera', silent: true }) }
    if (ev.eventType === 'LICENSE_PLATE_READ' && ev.licensePlate) {
      const ap = d.accessPoints.find((a) => a.id === cam.accessPointId && (a.kind === 'barrier' || a.kind === 'gate'))
      if (!ap) { out.errors.push({ cameraId: cam.id, error: 'Plate read from a camera that is not at a gate' }); continue }
      const plate = ev.licensePlate.toUpperCase().replace(/[^A-Z0-9]/g, '')
      const key = `${ap.id}:${plate}`
      if (Date.now() - (lastPlate.get(key) ?? 0) < MIN) continue
      lastPlate.set(key, Date.now())
      const s = recordGateRead({ plate: ev.licensePlate, plateConfidence: ev.confidence, gateId: ap.id, occupants: [] })
      out.gateReads.push({ plate: s.plate, status: s.status })
      continue
    }
    if (ev.eventType === 'ANOMALY_DETECTED') {
      const zone = cam.zoneId ? d.zones.find((z) => z.id === cam.zoneId) : undefined
      const recent = db().incidents.find((i) => i.cameraId === cam.id && i.source === 'Video analytics' && Date.now() - new Date(i.createdAt).getTime() < 5 * MIN)
      out.incidents.push(recent ? recent.id : raiseIncident({ title: `Anomaly on ${cam.name}`, description: `${ev.objectType} flagged by video analytics (confidence ${ev.confidence.toFixed(2)})${zone ? ` in ${zone.name}` : ''}.`, type: 'other', severity: 'medium', zoneId: cam.zoneId, cameraId: cam.id, personIds: [], source: 'Video analytics' }).id)
      continue
    }
    out.seen++
  }
  return out
})

/** The edge agent uploaded live video for a camera: mark it live (and online), at most every 20 seconds. */
export const videoArrived = action('ingest.videoArrived', function videoArrived(cameraId: string) {
  const cam = db().cameras.find((c) => c.id === cameraId && !c.deletedAt)
  if (!cam) throw new ValidationError('Unknown camera')
  if (cam.liveAt && Date.now() - new Date(cam.liveAt).getTime() < 20_000) return false
  const now = nowIso()
  if (cam.status !== 'online') patch('cameras', cam.id, { status: 'online', statusReason: undefined, liveAt: now, lastFrameAt: now }, { type: 'camera', action: 'CAMERA_RECOVERED', reason: 'Live video arriving from the edge agent' })
  else patch('cameras', cam.id, { liveAt: now, lastFrameAt: now }, { type: 'camera', silent: true })
  return true
})

/**
 * One analysed camera snapshot (Phase 2 in POC image mode; the same as one sampled frame from live video):
 * image health → camera status; people counted; each identifiable face → a sighting (Live Location, unknown or
 * unauthorised people in restricted zones → incident); at a door with tailgating detection, more people than
 * credentials presented → a tailgating incident. Incidents raised get the snapshot as evidence.
 */
export const cameraSnapshot = action('ingest.cameraSnapshot', function cameraSnapshot(v: {
  cameraId: string
  people: number
  faces: { personId: string | null; confidence: number; quality: number }[]
  health: { status: CameraStatus; reason?: string | null }
  credentials: number | null
  snapshotId: string | null
}) {
  const d = db()
  const cam = d.cameras.find((c) => c.id === v.cameraId && !c.deletedAt)
  if (!cam) throw new ValidationError('Unknown camera')
  const zone = cam.zoneId ? d.zones.find((z) => z.id === cam.zoneId) : undefined
  const now = nowIso()
  const health = cameraHealth({ cameraId: cam.id, status: v.health.status, reason: v.health.reason ?? undefined })
  const out = { health: v.health.status, healthChanged: health.changed, people: v.people, sightings: [] as { personId: string | null; result: string }[], incidents: [] as string[], tailgating: false }
  if (v.health.status === 'obstructed') return out
  patch('cameras', cam.id, { peopleCount: v.people, peopleCountAt: now, lastFrameAt: now }, { type: 'camera', silent: true })
  const t = d.settings.thresholds
  for (const f of v.faces) {
    if (f.quality < t.quality) continue // too small or blurred to identify: counted, not identified
    if (!cam.zoneId) break
    const r = faceSighting({ cameraId: cam.id, personId: f.personId, confidence: f.confidence }) as { result: string; incident?: string }
    out.sightings.push({ personId: r.result === 'unknown' ? null : f.personId, result: r.result })
    if (r.incident && !out.incidents.includes(r.incident)) out.incidents.push(r.incident)
  }
  // Tailgating (ALT-001 / ZAC-007): people through a controlled door vs credentials presented.
  if (zone?.tailgatingDetection && cam.accessPointId && v.credentials !== null && v.people > v.credentials) {
    const ap = d.accessPoints.find((a) => a.id === cam.accessPointId)
    const recent = db().incidents.find((i) => i.cameraId === cam.id && i.type === 'tailgating' && Date.now() - new Date(i.createdAt).getTime() < 2 * MIN)
    const known = v.faces.filter((f) => f.personId && f.confidence >= t.faceMatch).map((f) => f.personId!) 
    const id = recent?.id ?? raiseIncident({ title: `Tailgating at ${ap?.name ?? cam.name}`, description: `${v.people} people passed on ${v.credentials} credential${v.credentials === 1 ? '' : 's'} (camera snapshot).`, type: 'tailgating', severity: zone.classification === 'high_security' ? 'critical' : 'high', zoneId: zone.id, cameraId: cam.id, personIds: [...new Set(known)], source: 'Video analytics' }).id
    out.tailgating = true
    if (!out.incidents.includes(id)) out.incidents.push(id)
  }
  if (v.snapshotId) {
    for (const id of out.incidents) {
      const inc = db().incidents.find((i) => i.id === id)
      if (!inc || inc.snapshotIds?.includes(v.snapshotId)) continue
      patch('incidents', id, { snapshotIds: [...(inc.snapshotIds ?? []), v.snapshotId], timeline: [...inc.timeline, { at: now, actor: 'Video analytics', kind: 'evidence', text: `Camera snapshot from ${cam.name} attached (${v.people} ${v.people === 1 ? 'person' : 'people'} in view)` }] }, { type: 'incident', silent: true })
    }
  }
  return out
})
