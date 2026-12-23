import { NextResponse, type NextRequest } from 'next/server'
import { createHash, generateKeyPairSync, createPrivateKey, sign } from 'crypto'
import { execute, readState, personaOf } from '@/securedpd/server/engine'
import { contextFor, deviceId, errorResponse } from '@/securedpd/server/http'
import { requireSession } from '@/securedpd/server/caller'
import { requireApiKey, requireBoundTo, storeApiKey } from '@/securedpd/server/api-keys'
import { getSecret, putSecret, claimSecret, deleteSecret } from '@/securedpd/server/secrets'
import { levelOf } from '@/securedpd/server/policy'
import { evaluateAccess } from '@/securedpd/services/access'
import type { ApiKey, Persona } from '@/securedpd/data/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Phase 3 in POC mode: the door station stands in for a door controller and its reader (OSDP / Wiegand panels
// plug in later through the same calls). It authenticates with its own key (access:decide + cameras:write),
// asks SecuredPD for each tap while online, and keeps a SIGNED, versioned permission cache for this door so it
// can keep deciding when the network is down (PLT-005). Offline taps are queued on the device and synced on
// reconnect, each exactly once (event ids), in order. Suspensions, lockdown and door modes change the cache
// version, which the station polls every few seconds (IAM-005, EMG-005).

const fail = (message: string, kind: 'validation' | 'permission') => Object.assign(new Error(message), { kind })
const CACHE_VALID_HOURS = 8

async function station(req: NextRequest) {
  const key: ApiKey = await requireApiKey(req, 'access:decide')
  const ctx = { ...contextFor(req, `system:integration (${key.name})`, null), deviceLabel: `API key ${key.prefix}…`, deviceId: key.id }
  return { key, ctx }
}

/** The server's ECDSA P-256 key for door caches (created once, kept server-side). */
async function signingKey() {
  let k = await getSecret<{ priv: string; pub: JsonWebKey }>('doorsign', 'current')
  if (!k) {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    k = { priv: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, pub: publicKey.export({ format: 'jwk' }) as JsonWebKey }
    await putSecret('doorsign', 'current', k)
  }
  return k
}

/** This door's permission cache: every person's decision, the door's mode and the zone's lockdown. */
async function doorCache(apId: string) {
  return readState((d) => {
    const ap = d.accessPoints.find((a) => a.id === apId && !a.deletedAt)
    if (!ap) return null
    const z = d.zones.find((x) => x.id === ap.zoneId)
    const now = new Date()
    const entries = d.employees.filter((e) => !e.deletedAt).map((e) => {
      const dec = evaluateAccess(e.id, ap.zoneId, now)
      return { personId: e.id, name: e.name, empId: e.empId, allow: dec.allow, reason: dec.reason }
    })
    const lastPulse = [...d.audit].reverse().find((a) => a.action === 'MANUAL_OPEN' && a.entity.id === ap.id)
    const body = { doorId: ap.id, door: ap.name, zone: z?.name ?? '', mode: ap.mode, zoneLockedDown: z?.status === 'locked_down', cameraId: ap.cameraId, entries }
    const version = createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 16)
    return { body, version, pulseAt: lastPulse?.at ?? null, pulseReason: lastPulse?.reason ?? null }
  })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const p = (await params).path.join('/')
  try {
    if (p === 'pair') {
      // An officer opens a door station screen for one door: a device key for it, shown once, in the link only.
      const s = await requireSession(req)
      const me = personaOf(s.pid) as Persona
      const ok = await readState((d) => levelOf(d, me.role, ['Live monitoring', 'Zones & rules']) === 'full')
      if (!ok) throw fail('Your role cannot set up door stations', 'permission')
      const body = await req.json().catch(() => ({}))
      const ap = await readState((d) => d.accessPoints.find((a) => a.id === String(body.accessPointId ?? '') && !a.deletedAt && (a.kind === 'door' || a.kind === 'turnstile')))
      if (!ap) throw fail('Choose a door or turnstile', 'validation')
      const ctx = { ...contextFor(req, s.pid, deviceId(req)), personaId: `system:door station pairing (by ${me.name})` }
      const { result } = await execute('ops.createApiKey', [`Door station · ${ap.name}`, ['access:decide', 'cameras:write'], ap.id], ctx, { internal: true })
      const r = result as { secret: string; key: { id: string } }
      await storeApiKey(r.secret, r.key.id)
      return NextResponse.json({ secret: r.secret, accessPointId: ap.id, name: ap.name })
    }

    const { key, ctx } = await station(req)
    const body = await req.json().catch(() => ({}))
    const apId = String(body.accessPointId ?? '')
    requireBoundTo(key, apId)

    if (p === 'tap') {
      // Online: SecuredPD decides (the same rules, door mode and lockdown as everywhere else).
      const personId = String(body.personId ?? '')
      const { result } = await execute('access.tap', [personId, apId], ctx, { internal: true })
      execute('ingest.keyUsed', [key.id], ctx, { internal: true }).catch(() => {})
      return NextResponse.json(result)
    }

    if (p === 'sync') {
      // Offline taps, recorded once each (event ids), in the order they happened.
      const events = (Array.isArray(body.events) ? body.events : []).slice(0, 500).filter((e: Record<string, unknown>) => typeof e?.eventId === 'string' && typeof e?.personId === 'string' && typeof e?.at === 'string' && !Number.isNaN(Date.parse(String(e.at))))
      const fresh: { eventId: string; personId: string; at: string; allow: boolean; reason: string }[] = []
      let duplicates = 0
      // Each event id is claimed atomically (several servers may receive the same resend at once).
      for (const e of events) {
        const eventId = String(e.eventId).slice(0, 64)
        const at = new Date(String(e.at)).toISOString()
        if (!(await claimSecret('doorevent', `${apId}:${eventId}`, { at }, 90 * 86400))) { duplicates++; continue }
        fresh.push({ eventId, personId: String(e.personId), at, allow: !!e.allow, reason: String(e.reason ?? '').slice(0, 200) })
      }
      let flagged = 0
      if (fresh.length) {
        try {
          const { result } = await execute('access.offlineTaps', [apId, fresh], ctx, { internal: true })
          flagged = (result as { flagged: number }).flagged
        } catch (err) {
          // Not recorded: release the claims so the station's next resend is accepted.
          for (const e of fresh) await deleteSecret('doorevent', `${apId}:${e.eventId}`).catch(() => {})
          throw err
        }
      }
      execute('ingest.keyUsed', [key.id], ctx, { internal: true }).catch(() => {})
      return NextResponse.json({ recorded: fresh.length, duplicates, flagged })
    }
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  } catch (e) {
    return errorResponse(e)
  }
}

/** GET state/<accessPointId>[?v=<version>]: the signed cache when it changed, plus the latest manual open. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const parts = (await params).path
  try {
    const { key } = await station(req)
    if (parts[0] !== 'state' || !parts[1]) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    requireBoundTo(key, parts[1])
    const c = await doorCache(parts[1])
    if (!c) return NextResponse.json({ error: 'Unknown door' }, { status: 404 })
    const out: Record<string, unknown> = { version: c.version, pulseAt: c.pulseAt, pulseReason: c.pulseReason }
    if (req.nextUrl.searchParams.get('v') !== c.version) {
      const k = await signingKey()
      const issuedAt = new Date()
      const payload = JSON.stringify({ ...c.body, version: c.version, issuedAt: issuedAt.toISOString(), validUntil: new Date(issuedAt.getTime() + CACHE_VALID_HOURS * 3600_000).toISOString() })
      const signature = sign('sha256', Buffer.from(payload), { key: createPrivateKey(k.priv), dsaEncoding: 'ieee-p1363' }).toString('base64')
      Object.assign(out, { payload, signature, publicKey: k.pub })
    }
    return NextResponse.json(out)
  } catch (e) {
    return errorResponse(e)
  }
}
