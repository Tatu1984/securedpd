import { NextResponse, type NextRequest } from 'next/server'
import { randomBytes } from 'crypto'
import { execute, readState, personaOf } from '@/securedpd/server/engine'
import { contextFor, deviceId, errorResponse } from '@/securedpd/server/http'
import { requireSession, requireCaller } from '@/securedpd/server/caller'
import { checkAction, levelOf } from '@/securedpd/server/policy'
import { putSecret, getSecret, deleteSecret } from '@/securedpd/server/secrets'
import { analyzeImage, mainFace, fromDataUrl } from '@/securedpd/server/face-client'
import { saveTemplates, allTemplates, bestMatches, cosine, getCapture } from '@/securedpd/server/biometrics'
import type { Persona } from '@/securedpd/data/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Real face enrolment and review crops. The browser only ever sees scores and pass/fail; embeddings stay on
// the server (15 minutes as a pending capture, then encrypted as templates), crops only through /capture.

interface PendingCapture { embedding: number[]; quality: number; liveness: number; ok: boolean; sid: string }
const fail = (message: string, kind: 'validation' | 'permission') => Object.assign(new Error(message), { kind })

async function caller(req: NextRequest) {
  const s = await requireSession(req)
  return { s, me: personaOf(s.pid) as Persona }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const path = (await params).path.join('/')
  try {
    const { s, me } = await caller(req)
    const body = await req.json().catch(() => ({}))

    if (path === 'analyze') {
      // Enrolling needs full rights on Employees & devices.
      const allowed = await readState((d) => levelOf(d, me.role, ['Employees & devices']) === 'full')
      if (!allowed) throw fail('Your role cannot enrol biometrics', 'permission')
      const { buf, type } = fromDataUrl(body.image)
      const { faces } = await analyzeImage(buf, type)
      const t = await readState((d) => d.settings.thresholds)
      const { face, reason } = mainFace(faces)
      const captureId = `fc-${randomBytes(9).toString('hex')}`
      if (!face) return NextResponse.json({ captureId: null, quality: 0, liveness: 0, ok: false, reason })
      const ok = face.quality >= t.quality && face.liveness >= t.liveness
      const why = ok ? 'Passed' : face.quality < t.quality ? 'Low quality — more light, face the camera, hold still' : 'Liveness check failed (possible photo or screen)'
      await putSecret<PendingCapture>('facecap', captureId, { embedding: face.embedding, quality: face.quality, liveness: face.liveness, ok, sid: s.sid }, 15 * 60)
      return NextResponse.json({ captureId, quality: face.quality, liveness: face.liveness, ok, reason: why })
    }

    if (path === 'enrol') {
      const employeeId = String(body.employeeId ?? '')
      const ids: string[] = Array.isArray(body.captureIds) ? body.captureIds.map(String).slice(0, 8) : []
      if (body.consent !== true) throw fail('Biometric consent must be recorded before enrolment (DPDP Act 2023)', 'validation')
      const why = await readState((d) => checkAction('people.enrolBiometrics', [employeeId], d, me))
      if (why) throw fail(why, 'permission')
      const caps = (await Promise.all(ids.map((id) => getSecret<PendingCapture>('facecap', id)))).filter((c): c is PendingCapture => !!c && c.sid === s.sid)
      const good = caps.filter((c) => c.ok)
      const t = await readState((d) => d.settings.thresholds)
      if (good.length < 3) throw fail(`At least 3 captures must pass quality and liveness; ${good.length} did (captures expire after 15 minutes)`, 'validation')
      // All captures must be the same person.
      for (let i = 1; i < good.length; i++) if (cosine(good[0].embedding, good[i].embedding) < 0.363) throw fail('The captures look like different people — start over with one person in front of the camera', 'validation')
      // Duplicate identity: no one else may already match this face.
      const others = (await allTemplates()).filter((x) => x.employeeId !== employeeId)
      let dup = 0
      for (const c of good) dup = Math.max(dup, bestMatches(c.embedding, others)[0]?.confidence ?? 0)
      if (dup >= t.faceMatch) {
        await execute('people.biometricRefused', [employeeId, 'Possible duplicate identity: the face matches another enrolled person'], contextFor(req, s.pid, deviceId(req)), { internal: true }).catch(() => {})
        throw fail('Possible duplicate identity: this face matches another enrolled person above the threshold. Send to biometric review.', 'validation')
      }
      await saveTemplates(employeeId, good.map((c) => c.embedding))
      const { result } = await execute('people.enrolBiometrics', [employeeId, good.map((c) => ({ quality: c.quality, liveness: c.liveness, match: dup })), true], contextFor(req, s.pid, deviceId(req)), { internal: true })
      await Promise.all(ids.map((id) => deleteSecret('facecap', id)))
      return NextResponse.json({ ok: true, employee: result, templates: good.length })
    }
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  } catch (e) {
    return errorResponse(e)
  }
}

/** A gate face crop for an officer's review. Every view is logged as a sensitive view. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const parts = (await params).path
  try {
    // A console session, or an officer's bound phone (Gate tab): the same role check applies to both.
    const c = await requireCaller(req)
    const me = personaOf(c.pid) as Persona
    if (parts[0] !== 'capture' || parts.length !== 2 || !/^cap-[a-z0-9-]+$/i.test(parts[1])) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const allowed = await readState((d) => ['read', 'full'].includes(levelOf(d, me.role, ['Manual gate decisions', 'Vehicles & parking'])))
    if (!allowed) throw fail('Your role cannot view gate captures', 'permission')
    const jpeg = await getCapture(parts[1])
    if (!jpeg) return NextResponse.json({ error: 'This capture was deleted (the review was decided or it expired)' }, { status: 404 })
    await execute('audit.logSensitiveView', ['gate_capture', parts[1], c.kind === 'device' ? 'Viewed a gate face capture for review (officer phone)' : 'Viewed a gate face capture for review'], c.kind === 'device' ? contextFor(req, c.pid, null, c) : contextFor(req, c.pid, deviceId(req)), { internal: true }).catch(() => {})
    return new NextResponse(new Uint8Array(jpeg), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, no-store' } })
  } catch (e) {
    return errorResponse(e)
  }
}
