// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'
import { buildSeed } from '@/securedpd/data/seed'
import { useStore, setRequestContext, db } from '@/securedpd/data/store'
import { faceSighting, cameraHealth, hrmsUpsert, detection, videoArrived } from '@/securedpd/services/ingest'
import { inside, edgeDistance } from '@/securedpd/data/geometry'

beforeEach(() => {
  const { db: d, personas } = buildSeed()
  useStore.setState({ db: d, personas })
  setRequestContext({ personaId: 'system:integration (test)', ip: '10.30.0.5', geo: { city: 'Local network', country: 'LAN' }, deviceLabel: 'API key', deviceId: 'key-test' })
})

describe('device ingest', () => {
  it('places a recognised face near the camera, inside its room', () => {
    const cam = db().cameras.find((c) => c.zoneId && c.pos && db().zones.find((z) => z.id === c.zoneId)?.classification === 'general')!
    const emp = db().employees.find((e) => e.status === 'active')!
    const r = faceSighting({ cameraId: cam.id, personId: emp.id, confidence: 0.97 })
    expect(r.result).toBe('located')
    const p = db().presence.find((x) => x.personId === emp.id)!
    const zone = db().zones.find((z) => z.id === cam.zoneId)!
    expect(p.zoneId).toBe(zone.id)
    expect(p.source).toBe('Face camera')
    expect(inside([p.x!, p.y!], zone.shape!) || edgeDistance([p.x!, p.y!], zone.shape!) < 0.2).toBe(true)
  })
  it('raises one incident for an unknown face in a restricted room, not one per frame', () => {
    const cam = db().cameras.find((c) => db().zones.find((z) => z.id === c.zoneId)?.classification === 'high_security')!
    const before = db().incidents.length
    const a = faceSighting({ cameraId: cam.id, personId: null, confidence: 0.2 })
    const b = faceSighting({ cameraId: cam.id, personId: null, confidence: 0.2 })
    expect(a.incident).toBe(b.incident)
    expect(db().incidents.length).toBe(before + 1)
  })
  it('records a camera fault once and alerts', () => {
    const cam = db().cameras.find((c) => c.status === 'online')!
    expect(cameraHealth({ cameraId: cam.id, status: 'offline', reason: 'No frames' }).changed).toBe(true)
    expect(cameraHealth({ cameraId: cam.id, status: 'offline', reason: 'No frames' }).changed).toBe(false)
    expect(db().audit.filter((a) => a.action === 'CAMERA_FAULT' && a.entity.id === cam.id).length).toBe(1)
  })
  it('syncs HRMS: creates, updates, terminates (revoking phones), and reports bad rows', () => {
    const leaver = db().employees.find((e) => e.status === 'active' && db().devices.some((d) => d.userId === e.id && d.status === 'active'))!
    const dep = db().departments.find((d) => d.id === leaver.departmentId)!
    const out = hrmsUpsert([
      { empId: 'HQ9001', name: 'Riya Sen', email: 'riya.sen@hqcampus.in', departmentCode: dep.code, designation: 'Analyst' },
      { empId: leaver.empId, name: leaver.name, email: leaver.email, departmentCode: dep.code, designation: leaver.designation, status: 'terminated' },
      { empId: 'HQ9002', name: 'X', email: 'x@hqcampus.in', departmentCode: 'NOPE', designation: 'X' },
    ])
    expect(out.created).toBe(1)
    expect(out.terminated).toBe(1)
    expect(out.errors).toEqual([{ empId: 'HQ9002', error: 'Unknown department code NOPE' }])
    expect(db().employees.find((e) => e.empId === 'HQ9001')!.role).toBe('employee')
    expect(db().devices.filter((d) => d.userId === leaver.id).every((d) => d.status !== 'active')).toBe(true)
  })

  it('maps pipeline detections: plate reads at a gate become one gate read, anomalies one incident', () => {
    const gateCam = db().cameras.find((c) => db().accessPoints.some((a) => a.id === c.accessPointId && (a.kind === 'barrier' || a.kind === 'gate')))!
    const box = { x: 0, y: 0, width: 0, height: 0 }
    const before = db().vehicleSessions.length
    const r = detection([
      { cameraId: gateCam.id, eventType: 'LICENSE_PLATE_READ', objectType: 'vehicle', confidence: 0.93, bbox: box, licensePlate: 'WB 02 AB 1234' },
      { cameraId: gateCam.id, eventType: 'LICENSE_PLATE_READ', objectType: 'vehicle', confidence: 0.93, bbox: box, licensePlate: 'WB02AB1234' },
      { cameraId: gateCam.id, eventType: 'VEHICLE_DETECTED', objectType: 'vehicle', confidence: 0.8, bbox: box },
      { cameraId: gateCam.id, eventType: 'ANOMALY_DETECTED', objectType: 'person', confidence: 0.7, bbox: box },
      { cameraId: gateCam.id, eventType: 'ANOMALY_DETECTED', objectType: 'person', confidence: 0.7, bbox: box },
      { cameraId: 'cam-nope', eventType: 'VEHICLE_DETECTED', objectType: 'vehicle', confidence: 0.8, bbox: box },
    ])
    expect(r.gateReads.length).toBe(1)
    expect(db().vehicleSessions.length).toBe(before + 1)
    expect(new Set(r.incidents).size).toBe(1)
    expect(r.seen).toBe(1)
    expect(r.errors.map((e) => e.cameraId)).toEqual(['cam-nope'])
  })
  it('marks a camera live and online when its video arrives', () => {
    const cam = db().cameras.find((c) => c.status === 'offline') ?? db().cameras[0]
    videoArrived(cam.id)
    const after = db().cameras.find((c) => c.id === cam.id)!
    expect(after.status).toBe('online')
    expect(after.liveAt).toBeTruthy()
    expect(videoArrived(cam.id)).toBe(false) // throttled
  })
})
