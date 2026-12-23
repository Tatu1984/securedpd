import { NextResponse, type NextRequest } from 'next/server'
import { randomBytes } from 'crypto'
import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'
import { execute, readState, personaOf } from '@/securedpd/server/engine'
import { contextFor, deviceId, errorResponse } from '@/securedpd/server/http'
import { requireSession } from '@/securedpd/server/caller'
import { requireApiKey, requireBoundTo, storeApiKey } from '@/securedpd/server/api-keys'
import { levelOf } from '@/securedpd/server/policy'
import { analyzeImage, fromDataUrl } from '@/securedpd/server/face-client'
import { allTemplates, bestMatches, classifyFace, saveCapture } from '@/securedpd/server/biometrics'
import type { ApiKey, Occupant, Persona } from '@/securedpd/data/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POC gate cameras: instead of live video, the officer uploads what the gate camera (plate) and the driver
// camera (face) captured. The images are read by the same local ALPR and face services as the gate agent and
// go through the same matching and gate decision. Images are not stored, except the driver photo as the
// review capture when the face is not verified (like the agent's crop).

const fail = (message: string, kind: 'validation' | 'permission') => Object.assign(new Error(message), { kind })
const DATASET = process.env.DATASET_DIR ?? path.join(os.homedir(), 'sparking-demo/datasets/securedpd-demo')

interface Plate { text: string; confidence: number; box?: { x1: number; y1: number; x2: number; y2: number } }

async function readPlates(buf: Buffer, type: string): Promise<Plate[]> {
  const url = (process.env.ALPR_URL ?? 'http://127.0.0.1:8090').replace(/\/$/, '')
  const key = process.env.ALPR_API_KEY ?? ''
  if (!key) throw fail('The plate reader is not configured (ALPR_API_KEY)', 'validation')
  const form = new FormData()
  form.append('image', new Blob([new Uint8Array(buf)], { type }), 'plate.jpg')
  let r: Response
  try {
    r = await fetch(`${url}/read`, { method: 'POST', body: form, headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) })
  } catch {
    throw fail('The plate reader is not reachable — start it with scripts/gate-ai.sh start', 'validation')
  }
  if (r.status === 400) throw fail('The plate photo could not be read', 'validation')
  if (!r.ok) throw fail(`The plate reader refused the photo (${r.status})`, 'validation')
  return ((await r.json()).plates ?? []) as Plate[]
}

async function caller(req: NextRequest, need: 'read' | 'full') {
  const s = await requireSession(req)
  const me = personaOf(s.pid) as Persona
  const level = await readState((d) => levelOf(d, me.role, ['Manual gate decisions', 'Vehicles & parking']))
  if (need === 'full' ? level !== 'full' : level === 'none') throw fail('Your role cannot use the gate cameras', 'permission')
  return { s, me }
}

/** A gate station screen (device key with gates:write) or a signed-in officer. */
type Who = { kind: 'station'; key: ApiKey } | { kind: 'user'; s: Awaited<ReturnType<typeof requireSession>>; me: Persona }
async function who(req: NextRequest, need: 'read' | 'full'): Promise<Who> {
  const h = req.headers.get('authorization') ?? ''
  if (h.startsWith('Bearer spd_live_')) return { kind: 'station', key: await requireApiKey(req, 'gates:write') }
  return { kind: 'user', ...(await caller(req, need)) }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const p = (await params).path.join('/')
  try {
    if (p === 'pair') {
      // An officer opens a gate station screen: a device key (gates:write) for it, shown once, in the link only.
      const { s, me } = await caller(req, 'full')
      const body = await req.json().catch(() => ({}))
      const gate = await readState((d) => d.accessPoints.find((a) => a.id === String(body.gateId ?? '') && (a.kind === 'barrier' || a.kind === 'gate')))
      if (!gate) throw fail('Choose a vehicle gate', 'validation')
      const ctx = { ...contextFor(req, s.pid, deviceId(req)), personaId: `system:gate station pairing (by ${me.name})` }
      const { result } = await execute('ops.createApiKey', [`Gate station · ${gate.name}`, ['gates:write'], gate.id], ctx, { internal: true })
      const r = result as { secret: string; key: { id: string } }
      await storeApiKey(r.secret, r.key.id)
      return NextResponse.json({ secret: r.secret, gateId: gate.id, gateName: gate.name })
    }
    if (p !== 'capture') return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const w = await who(req, 'full')
    const body = await req.json().catch(() => ({}))
    const gateId = String(body.gateId ?? '')
    if (w.kind === 'station') requireBoundTo(w.key, gateId)
    const gate = await readState((d) => d.accessPoints.find((a) => a.id === gateId && (a.kind === 'barrier' || a.kind === 'gate')))
    if (!gate) throw fail('Choose a vehicle gate', 'validation')
    const plateImg = fromDataUrl(body.plateImage)
    const plates = await readPlates(plateImg.buf, plateImg.type)
    const best = plates.find((x) => x.confidence >= 0.5 && x.text.replace(/[^A-Z0-9]/gi, '').length >= 4)

    let face: { quality: number; liveness: number; box: { x: number; y: number; w: number; h: number } } | null = null
    let occupants: Occupant[] = []
    let driverBuf: Buffer | null = null
    if (body.driverImage) {
      const d = fromDataUrl(body.driverImage)
      driverBuf = d.buf
      const { faces } = await analyzeImage(d.buf, d.type)
      if (faces[0]) {
        const f = faces[0]
        face = { quality: f.quality, liveness: f.liveness, box: f.box }
        const t = await readState((x) => x.settings.thresholds)
        occupants = [classifyFace('driver', f.quality, f.liveness, bestMatches(f.embedding, await allTemplates())[0], t)]
      }
    }
    const readings = { plates: plates.map((x) => ({ text: x.text, confidence: x.confidence, box: x.box ?? null })), face }
    if (!best) return NextResponse.json({ sent: false, reason: 'No readable plate in the gate camera image — use a capture where the plate is sharp and large enough', ...readings })

    if (occupants[0] && occupants[0].status !== 'verified' && driverBuf && driverBuf.length < 400_000) {
      const id = `cap-${randomBytes(8).toString('hex')}`
      await saveCapture(id, driverBuf, occupants[0].personId)
      occupants[0].captureId = id
    }
    const ctx = w.kind === 'station'
      ? { ...contextFor(req, `system:integration (${w.key.name})`, null), deviceLabel: `API key ${w.key.prefix}…`, deviceId: w.key.id }
      : { ...contextFor(req, w.s.pid, deviceId(req)), personaId: `system:gate camera (images uploaded by ${w.me.name})` }
    const { result } = await execute('vehicles.recordGateRead', [{ plate: best.text, plateConfidence: best.confidence, gateId, occupants }], ctx, { internal: true })
    const r = result as { id: string; plate: string; status: string; reasons?: string[]; bayId?: string | null; occupants: Occupant[] }
    if (w.kind === 'station') {
      execute('ingest.keyUsed', [w.key.id], ctx, { internal: true }).catch(() => {})
      // A gate device learns the decision, never who matched.
      return NextResponse.json({ sent: true, ...readings, session: { id: r.id, plate: r.plate, status: r.status, reasons: r.reasons ?? [], bay: r.bayId ?? null, driver: r.occupants[0] ? { personId: null, status: r.occupants[0].status, confidence: r.occupants[0].confidence } : null } })
    }
    return NextResponse.json({ sent: true, ...readings, session: { id: r.id, plate: r.plate, status: r.status, reasons: r.reasons ?? [], bay: r.bayId ?? null, driver: r.occupants[0] ? { personId: r.occupants[0].personId, status: r.occupants[0].status, confidence: r.occupants[0].confidence } : null } })
  } catch (e) {
    return errorResponse(e)
  }
}

/** Demo captures (scripts/demo-dataset): GET samples → list, GET samples/<file> → the image. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const parts = (await params).path
  try {
    const w = await who(req, 'read')
    if (parts[0] === 'station' && parts[1]) {
      if (w.kind === 'station') requireBoundTo(w.key, parts[1])
      // The station's header: which gate this screen is.
      const gate = await readState((d) => d.accessPoints.find((a) => a.id === parts[1] && (a.kind === 'barrier' || a.kind === 'gate')))
      if (!gate) return NextResponse.json({ error: 'Unknown gate' }, { status: 404 })
      return NextResponse.json({ gate: { id: gate.id, name: gate.name, mode: gate.mode, status: gate.status }, station: w.kind === 'station' ? w.key.name : null })
    }
    if (parts[0] !== 'samples') return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (parts.length === 1) {
      const m = JSON.parse(await fs.readFile(path.join(DATASET, 'manifest.json'), 'utf8').catch(() => '{}'))
      if (!m.scenarios) return NextResponse.json({ scenarios: [], cars: [], drivers: [] })
      const drivers = [
        ...m.employees.flatMap((e: { name: string; gate: string[] }) => e.gate.map((g, i) => ({ file: g, label: `${e.name}${i ? ' (2)' : ''}` }))),
        ...m.strangers.map((x: { photo: string }, i: number) => ({ file: x.photo, label: `Stranger ${i + 1}` })),
      ]
      const cars = [...m.vehicles.map((v: { photo: string; plate: string }) => ({ file: v.photo, label: v.plate })), { file: `cars/${m.unregisteredPlate}.jpg`, label: `${m.unregisteredPlate} (unregistered)` }]
      return NextResponse.json({ scenarios: m.scenarios, cars, drivers, source: m.source })
    }
    const rel = parts.slice(1).join('/')
    const file = path.resolve(DATASET, rel)
    if (!file.startsWith(path.resolve(DATASET) + path.sep) || !/\.(jpe?g|png)$/i.test(file)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const buf = await fs.readFile(file).catch(() => null)
    if (!buf) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return new NextResponse(new Uint8Array(buf), { headers: { 'content-type': /png$/i.test(file) ? 'image/png' : 'image/jpeg', 'cache-control': 'private, max-age=3600' } })
  } catch (e) {
    return errorResponse(e)
  }
}
