import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { execute } from '@/securedpd/server/engine'
import { contextFor, errorResponse } from '@/securedpd/server/http'
import { requireApiKey } from '@/securedpd/server/api-keys'
import type { ApiKey } from '@/securedpd/data/types'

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
