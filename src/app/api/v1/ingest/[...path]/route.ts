import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { execute } from '@/securedpd/server/engine'
import { contextFor, errorResponse } from '@/securedpd/server/http'
import { requireApiKey } from '@/securedpd/server/api-keys'
import type { ApiKey, Occupant } from '@/securedpd/data/types'
import { randomBytes } from 'crypto'
import { readState } from '@/securedpd/server/engine'
import { allTemplates, bestMatches, saveCapture, classifyFace, saveTemplates, cosine } from '@/securedpd/server/biometrics'
import { analyzeImage, mainFace } from '@/securedpd/server/face-client'
import { normPlate } from '@/securedpd/services/vehicles'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Device and integration ingest. Every call needs an API key with the endpoint's scope; events run as the
// system, named after the key ("SecuredPD · integration (Gate 2 ALPR)"), and are audited like any action.

const occupant = z.object({
  seat: z.enum(['driver', 'front', 'rear_left', 'rear_right', 'rear_middle']),
  personId: z.string().max(64).nullable(),
  visitId: z.string().max(64).nullable().default(null),
  confidence: z.number().min(0).max(1),
  quality: z.number().min(0).max(1),
  status: z.enum(['verified', 'unknown', 'low_confidence']),
  note: z.string().max(200).optional(),
})

const detectionEvent = z.object({
  cameraId: z.string().min(1).max(64),
  eventType: z.enum(['VEHICLE_DETECTED', 'VEHICLE_ENTERED_SLOT', 'VEHICLE_LEFT_SLOT', 'SLOT_OCCUPIED', 'SLOT_VACATED', 'LICENSE_PLATE_READ', 'ANOMALY_DETECTED']),
  objectType: z.string().max(64),
  confidence: z.number().min(0).max(1),
  bbox: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), width: z.number().min(0).max(1), height: z.number().min(0).max(1) }),
  trackingId: z.string().max(64).optional(),
  vehicleType: z.string().max(64).optional(),
  vehicleColor: z.string().max(64).optional(),
  licensePlate: z.string().max(20).optional(),
  frameUrl: z.string().url().max(500).optional(),
})

const gateCapture = z.object({
  gateId: z.string().max(64),
  plate: z.object({ text: z.string().min(4).max(20), confidence: z.number().min(0).max(1) }),
  faces: z.array(z.object({
    seat: z.enum(['driver', 'front', 'rear_left', 'rear_right', 'rear_middle']),
    embedding: z.array(z.number().finite()).length(128),
    quality: z.number().min(0).max(1),
    liveness: z.number().min(0).max(1),
    crop: z.string().max(120_000).regex(/^[A-Za-z0-9+/=]+$/).optional(), // base64 JPEG, unverified faces only
  })).max(5),
})

/**
 * A car at the gate: plate + face embeddings from the gate agent. SecuredPD matches each face against its
 * encrypted templates (the agent never sees them), then runs the normal gate decision.
 */
async function occupantsFrom(faces: z.infer<typeof gateCapture>['faces']): Promise<Occupant[]> {
  const t = await readState((d) => d.settings.thresholds)
  const templates = await allTemplates()
  const out: Occupant[] = []
  for (const f of faces) {
    const o: Occupant = classifyFace(f.seat, f.quality, f.liveness, bestMatches(f.embedding, templates)[0], t)
    if (o.status !== 'verified' && f.crop) {
      const id = `cap-${randomBytes(8).toString('hex')}`
      await saveCapture(id, Buffer.from(f.crop, 'base64'), o.personId)
      o.captureId = id
    }
    out.push(o)
  }
  return out
}

// Bulk face enrolment from photos (HR ID photos, or a demo dataset): 3–8 photos of one person, base64 JPEG/PNG.
const faceEnrol = z.object({
  empId: z.string().min(1).max(32),
  consent: z.literal(true),
  images: z.array(z.string().max(4_000_000).regex(/^[A-Za-z0-9+/=]+$/)).min(3).max(8),
})

// Vehicle register from a fleet / parking system, up to 200 per call. Owners by employee number.
const vehicleRows = z.object({
  vehicles: z.array(z.object({
    plate: z.string().min(4).max(20),
    make: z.string().max(60).default(''),
    model: z.string().max(60).default(''),
    color: z.string().max(40).default(''),
    kind: z.enum(['car', 'suv', 'two_wheeler', 'van', 'truck']).default('car'),
    ownerEmpIds: z.array(z.string().max(32)).min(1).max(10),
    status: z.enum(['authorised', 'suspended', 'blocked']).default('authorised'),
    statusReason: z.string().max(200).optional(),
    validTill: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
    schedule: z.enum(['any_time', 'office_hours', 'weekdays']).default('any_time'),
  })).min(1).max(200),
})

/** The employee parking area with the most free bays (a new car should be able to park). */
function freestArea(areas: { id: string; kind: string; deletedAt?: string | null; bays: { status: string }[] }[]): string {
  const free = (a: (typeof areas)[number]) => a.bays.filter((b) => b.status === 'free').length
  const pool = areas.filter((a) => !a.deletedAt && a.kind === 'employee')
  return [...(pool.length ? pool : areas)].sort((x, y) => free(y) - free(x))[0]?.id ?? ''
}

const ENDPOINTS: Record<string, { scope: string; schema: z.ZodType; run: (body: never) => [string, unknown[]] }> = {
  // ALPR + occupant faces at a vehicle gate (VEH-001…006). Returns the gate decision.
  'gate-read': {
    scope: 'gates:write',
    schema: z.object({ plate: z.string().min(4).max(20), plateConfidence: z.number().min(0).max(1), gateId: z.string().max(64), occupants: z.array(occupant).max(8), direction: z.enum(['in', 'out']).optional() }),
    run: (b) => ['vehicles.recordGateRead', [b]],
  },
  // A door controller asks whether to open for a credential (ZAC-003). Returns allow + reason.
  'door-decision': {
    scope: 'access:decide',
    schema: z.object({ accessPointId: z.string().max(64), personId: z.string().max(64) }),
    run: (b: { accessPointId: string; personId: string }) => ['access.tap', [b.personId, b.accessPointId]],
  },
  // A face recognised (or not) by a camera (CCTV-002/003/005).
  'face-sighting': {
    scope: 'cameras:write',
    schema: z.object({ cameraId: z.string().max(64), personId: z.string().max(64).nullable(), confidence: z.number().min(0).max(1) }),
    run: (b) => ['ingest.faceSighting', [b]],
  },
  // Camera health from the VMS / edge agent (CCTV-006, PLT-004).
  'camera-health': {
    scope: 'cameras:write',
    schema: z.object({ cameraId: z.string().max(64), status: z.enum(['online', 'offline', 'degraded', 'obstructed']), reason: z.string().max(200).optional() }),
    run: (b) => ['ingest.cameraHealth', [b]],
  },
  // Detections from the AI pipeline / MQTT translator / Node-RED, in the event format they already send:
  // one event, or { events: [...] } with up to 200.
  detection: {
    scope: 'cameras:write',
    schema: z.union([detectionEvent.transform((e) => ({ events: [e] })), z.object({ events: z.array(detectionEvent).min(1).max(200) })]),
    run: (b: { events: unknown[] }) => ['ingest.detection', [b.events]],
  },
  // Employees from the HRMS (PLT-003), up to 500 per call.
  'hrms/employees': {
    scope: 'employees:write',
    schema: z.object({ employees: z.array(z.object({ empId: z.string().min(1).max(32), name: z.string().min(1).max(120), email: z.string().email().max(160), phone: z.string().max(32).optional(), departmentCode: z.string().min(1).max(32), designation: z.string().min(1).max(120), status: z.enum(['active', 'suspended', 'terminated', 'on_leave']).optional(), managerEmpId: z.string().max(32).nullable().optional() })).min(1).max(500) }),
    run: (b: { employees: unknown[] }) => ['ingest.hrmsUpsert', [b.employees]],
  },
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const path = (await params).path.join('/')
  try {
    if (path === 'gate-capture') {
      const key: ApiKey = await requireApiKey(req, 'gates:write')
      const parsed = gateCapture.safeParse(await req.json().catch(() => null))
      if (!parsed.success) return NextResponse.json({ error: 'Invalid body', issues: parsed.error.issues.slice(0, 10).map((i) => ({ path: i.path.join('.'), message: i.message })) }, { status: 422 })
      const b = parsed.data
      const known = await readState((d) => d.accessPoints.some((a) => a.id === b.gateId && (a.kind === 'barrier' || a.kind === 'gate')))
      if (!known) return NextResponse.json({ error: `Unknown gate ${b.gateId}` }, { status: 422 })
      const occupants = await occupantsFrom(b.faces)
      const ctx = { ...contextFor(req, `system:integration (${key.name})`, null), deviceLabel: `API key ${key.prefix}…`, deviceId: key.id }
      const { result } = await execute('vehicles.recordGateRead', [{ plate: b.plate.text, plateConfidence: b.plate.confidence, gateId: b.gateId, occupants }], ctx, { internal: true })
      execute('ingest.keyUsed', [key.id], ctx, { internal: true }).catch(() => {})
      const s = result as { id: string; plate: string; status: string; reasons?: string[]; bayId?: string | null }
      // The agent learns the decision, never who matched.
      return NextResponse.json({ ok: true, result: { sessionId: s.id, plate: s.plate, status: s.status, reasons: s.reasons ?? [], bay: s.bayId ?? null } })
    }
    if (path === 'biometrics/enrol') {
      const key: ApiKey = await requireApiKey(req, 'biometrics:write')
      const parsed = faceEnrol.safeParse(await req.json().catch(() => null))
      if (!parsed.success) return NextResponse.json({ error: 'Invalid body', issues: parsed.error.issues.slice(0, 10).map((i) => ({ path: i.path.join('.'), message: i.message })) }, { status: 422 })
      const b = parsed.data
      const emp = await readState((d) => d.employees.find((e) => !e.deletedAt && e.empId.toLowerCase() === b.empId.toLowerCase()))
      if (!emp) return NextResponse.json({ error: `Unknown employee ${b.empId}` }, { status: 422 })
      const t = await readState((d) => d.settings.thresholds)
      const photos: { quality: number; liveness: number; ok: boolean; reason: string | null; embedding?: number[] }[] = []
      for (const img of b.images) {
        const { face, reason } = mainFace((await analyzeImage(Buffer.from(img, 'base64'))).faces)
        if (!face) { photos.push({ quality: 0, liveness: 0, ok: false, reason }); continue }
        const ok = face.quality >= t.quality && face.liveness >= t.liveness
        photos.push({ quality: face.quality, liveness: face.liveness, ok, reason: ok ? null : face.quality < t.quality ? 'Low quality' : 'Liveness check failed', embedding: face.embedding })
      }
      const report = photos.map((p) => ({ quality: p.quality, liveness: p.liveness, ok: p.ok, reason: p.reason }))
      const good = photos.filter((p) => p.ok) as { quality: number; liveness: number; embedding: number[] }[]
      if (good.length < 3) return NextResponse.json({ error: `At least 3 photos must pass quality and liveness; ${good.length} did`, photos: report }, { status: 422 })
      for (let i = 1; i < good.length; i++) if (cosine(good[0].embedding, good[i].embedding) < 0.363) return NextResponse.json({ error: 'The photos look like different people', photos: report }, { status: 422 })
      const others = (await allTemplates()).filter((x) => x.employeeId !== emp.id)
      let dup = 0
      for (const c of good) dup = Math.max(dup, bestMatches(c.embedding, others)[0]?.confidence ?? 0)
      const ctx = { ...contextFor(req, `system:integration (${key.name})`, null), deviceLabel: `API key ${key.prefix}…`, deviceId: key.id }
      if (dup >= t.faceMatch) {
        await execute('people.biometricRefused', [emp.id, 'Possible duplicate identity: the face matches another enrolled person'], ctx, { internal: true }).catch(() => {})
        return NextResponse.json({ error: 'Possible duplicate identity: this face matches another enrolled person', photos: report }, { status: 422 })
      }
      await saveTemplates(emp.id, good.map((c) => c.embedding))
      await execute('people.enrolBiometrics', [emp.id, good.map((c) => ({ quality: c.quality, liveness: c.liveness, match: dup })), true], ctx, { internal: true })
      execute('ingest.keyUsed', [key.id], ctx, { internal: true }).catch(() => {})
      return NextResponse.json({ ok: true, result: { employeeId: emp.id, templates: good.length, photos: report } })
    }
    if (path === 'vehicles') {
      const key: ApiKey = await requireApiKey(req, 'vehicles:write')
      const parsed = vehicleRows.safeParse(await req.json().catch(() => null))
      if (!parsed.success) return NextResponse.json({ error: 'Invalid body', issues: parsed.error.issues.slice(0, 10).map((i) => ({ path: i.path.join('.'), message: i.message })) }, { status: 422 })
      const ctx = { ...contextFor(req, `system:integration (${key.name})`, null), deviceLabel: `API key ${key.prefix}…`, deviceId: key.id }
      const out = { created: 0, updated: 0, errors: [] as { plate: string; error: string }[] }
      for (const v of parsed.data.vehicles) {
        try {
          const plate = normPlate(v.plate)
          const { ownerIds, missing, existing, areaId, areas } = await readState((d) => {
            const ids = v.ownerEmpIds.map((x) => d.employees.find((e) => !e.deletedAt && e.empId.toLowerCase() === x.toLowerCase())?.id ?? null)
            return { ownerIds: ids.filter((x): x is string => !!x), missing: v.ownerEmpIds.filter((_, i) => !ids[i]), existing: d.vehicles.find((x) => !x.deletedAt && x.plate === plate), areaId: freestArea(d.parkingAreas), areas: d.parkingAreas.map((a) => ({ id: a.id, free: a.bays.filter((b) => b.status === 'free').length })) }
          })
          const hasFree = (id: string | null) => areas.some((a) => a.id === id && a.free > 0)
          if (missing.length) throw new Error(`Unknown employee ${missing.join(', ')}`)
          const fields = { make: v.make, model: v.model, color: v.color, kind: v.kind, ownerIds, validTill: v.validTill, schedule: v.schedule, ...(existing && !hasFree(existing.parkingAreaId) ? { parkingAreaId: areaId } : {}) }
          let id = existing?.id
          if (!existing) {
            const { result } = await execute('vehicles.createVehicle', [{ plate, ...fields, parkingAreaId: areaId }], ctx, { internal: true })
            id = (result as { id: string }).id
            out.created++
          } else {
            await execute('vehicles.updateVehicle', [existing.id, fields], ctx, { internal: true })
            out.updated++
          }
          if ((existing?.status ?? 'authorised') !== v.status) await execute('vehicles.setVehicleStatus', [id, v.status, v.statusReason ?? 'Set by the vehicle register'], ctx, { internal: true })
        } catch (e) {
          out.errors.push({ plate: v.plate, error: (e as Error).message })
        }
      }
      execute('ingest.keyUsed', [key.id], ctx, { internal: true }).catch(() => {})
      return NextResponse.json({ ok: true, result: out })
    }
    const ep = ENDPOINTS[path]
    if (!ep) return NextResponse.json({ error: 'Not found', endpoints: Object.keys(ENDPOINTS) }, { status: 404 })
    const key: ApiKey = await requireApiKey(req, ep.scope)
    const parsed = ep.schema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: 'Invalid body', issues: parsed.error.issues.slice(0, 10).map((i) => ({ path: i.path.join('.'), message: i.message })) }, { status: 422 })
    const [name, args] = ep.run(parsed.data as never)
    const ctx = { ...contextFor(req, `system:integration (${key.name})`, null), deviceLabel: `API key ${key.prefix}…`, deviceId: key.id }
    const { result } = await execute(name, args, ctx, { internal: true })
    execute('ingest.keyUsed', [key.id], ctx, { internal: true }).catch(() => {})
    return NextResponse.json({ ok: true, result })
  } catch (e) {
    return errorResponse(e)
  }
}
