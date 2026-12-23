import { NextResponse, type NextRequest } from 'next/server'
import { randomBytes } from 'crypto'
import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'
import { execute, readState, personaOf } from '@/securedpd/server/engine'
import { contextFor, deviceId, errorResponse } from '@/securedpd/server/http'
import { requireSession } from '@/securedpd/server/caller'
import { requireApiKey } from '@/securedpd/server/api-keys'
import { levelOf } from '@/securedpd/server/policy'
import { analyzeScene, fromDataUrl } from '@/securedpd/server/face-client'
import { allTemplates, bestMatches, deleteCaptures, getCapture, saveCapture } from '@/securedpd/server/biometrics'
import type { Persona } from '@/securedpd/data/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Phase 2 in POC image mode: an operator uploads a snapshot from a CCTV camera (in production: one sampled
// frame of the live stream). The vision service finds people, faces and image problems; SecuredPD matches the
// faces and runs sightings, tailgating, people count and camera health. The snapshot is kept (encrypted) only
// when it becomes incident evidence.

const fail = (message: string, kind: 'validation' | 'permission') => Object.assign(new Error(message), { kind })
const DATASET = process.env.DATASET_DIR ?? path.join(os.homedir(), 'sparking-demo/datasets/securedpd-demo')
const TAP_WINDOW_MS = 2 * 60_000

async function caller(req: NextRequest, modules: string[], need: 'read' | 'full') {
  const s = await requireSession(req)
  const me = personaOf(s.pid) as Persona
  const level = await readState((d) => levelOf(d, me.role, modules))
  if (need === 'full' ? level !== 'full' : level === 'none') throw fail('Your role cannot use camera analytics', 'permission')
  return { s, me }
}

/** Badges accepted at the camera's door in the last 2 minutes (the default for "credentials presented"). */
async function recentCredentials(cameraId: string) {
  return readState((d) => {
    const cam = d.cameras.find((c) => c.id === cameraId)
    if (!cam?.accessPointId) return null
    const since = Date.now() - TAP_WINDOW_MS
    return d.audit.filter((a) => a.action === 'ACCESS_GRANTED' && a.entity.id === cam.accessPointId && new Date(a.at).getTime() >= since).length
  })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const p = (await params).path.join('/')
  try {
    if (p !== 'analyze') return NextResponse.json({ error: 'Not found' }, { status: 404 })
    // An operator in the console, or a door station with its own key (cameras:write).
    const station = (req.headers.get('authorization') ?? '').startsWith('Bearer spd_live_') ? await requireApiKey(req, 'cameras:write') : null
    const user = station ? null : await caller(req, ['Live monitoring', 'Cameras & workstations'], 'full')
    const body = await req.json().catch(() => ({}))
    const cameraId = String(body.cameraId ?? '')
    const cam = await readState((d) => d.cameras.find((c) => c.id === cameraId && !c.deletedAt))
    if (!cam) throw fail('Choose a camera', 'validation')
    // A door station's key may only send its own door's camera.
    if (station?.accessPointId && cam.accessPointId !== station.accessPointId) throw fail('This station key is paired to a different door', 'permission')
    const credentials = body.credentials === null || body.credentials === undefined || body.credentials === '' ? await recentCredentials(cameraId) : Math.max(0, Math.min(50, Math.floor(Number(body.credentials)) || 0))
    const img = fromDataUrl(body.image)
    const scene = await analyzeScene(img.buf, img.type)

    const t = await readState((d) => d.settings.thresholds)
    const templates = await allTemplates()
    const faces = scene.faces.map((f) => {
      const top = bestMatches(f.embedding, templates)[0]
      const identifiable = f.quality >= t.quality
      const known = identifiable && top && top.confidence >= t.faceMatch
      return { box: f.box, quality: f.quality, liveness: f.liveness, personId: known ? top.employeeId : null, confidence: identifiable ? top?.confidence ?? 0 : 0, identifiable }
    })

    const snapshotId = `snap-${randomBytes(8).toString('hex')}`
    await saveCapture(snapshotId, img.buf)
    const ctx = station
      ? { ...contextFor(req, `system:integration (${station.name})`, null), deviceLabel: `API key ${station.prefix}…`, deviceId: station.id }
      : { ...contextFor(req, user!.s.pid, deviceId(req)), personaId: `system:camera snapshot (uploaded by ${user!.me.name})` }
    const { result } = await execute('ingest.cameraSnapshot', [{ cameraId, people: scene.people.length, faces: faces.map((f) => ({ personId: f.personId, confidence: f.confidence, quality: f.quality })), health: { status: scene.health.status, reason: scene.health.reason }, credentials, snapshotId }], ctx, { internal: true })
    const r = result as { incidents: string[] }
    if (!r.incidents.length) await deleteCaptures([snapshotId]) // not evidence: not kept
    // A device learns counts and the outcome, never who was recognised.
    if (station) return NextResponse.json({ people: scene.people, faces: faces.map((f) => ({ ...f, personId: null })), health: scene.health, width: scene.width, height: scene.height, credentials, result: { ...(result as object), sightings: [] } })
    return NextResponse.json({ people: scene.people, faces, health: scene.health, width: scene.width, height: scene.height, credentials, result })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const parts = (await params).path
  try {
    // A snapshot attached to an incident. Every view is logged as a sensitive view.
    if (parts[0] === 'image' && parts.length === 2 && /^snap-[a-f0-9]+$/.test(parts[1])) {
      const { s } = await caller(req, ['Incidents', 'Footage & evidence'], 'read')
      const jpeg = await getCapture(parts[1])
      if (!jpeg) return NextResponse.json({ error: 'This snapshot is no longer kept' }, { status: 404 })
      await execute('audit.logSensitiveView', ['camera_snapshot', parts[1], 'Viewed a camera snapshot attached to an incident'], contextFor(req, s.pid, deviceId(req)), { internal: true }).catch(() => {})
      return new NextResponse(new Uint8Array(jpeg), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, no-store' } })
    }
    if ((req.headers.get('authorization') ?? '').startsWith('Bearer spd_live_')) await requireApiKey(req, 'cameras:write')
    else await caller(req, ['Live monitoring', 'Cameras & workstations'], 'read')
    if (parts[0] === 'credentials' && parts[1]) return NextResponse.json({ credentials: await recentCredentials(parts[1]) })
    if (parts[0] !== 'samples') return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (parts.length === 1) {
      const m = JSON.parse(await fs.readFile(path.join(DATASET, 'scenes/manifest.json'), 'utf8').catch(() => '{}'))
      return NextResponse.json({ scenarios: m.scenarios ?? [], source: m.source ?? null })
    }
    const file = path.resolve(DATASET, 'scenes', parts.slice(1).join('/'))
    if (!file.startsWith(path.resolve(DATASET, 'scenes') + path.sep) || !/\.(jpe?g|png)$/i.test(file)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const buf = await fs.readFile(file).catch(() => null)
    if (!buf) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return new NextResponse(new Uint8Array(buf), { headers: { 'content-type': /png$/i.test(file) ? 'image/png' : 'image/jpeg', 'cache-control': 'private, max-age=3600' } })
  } catch (e) {
    return errorResponse(e)
  }
}
