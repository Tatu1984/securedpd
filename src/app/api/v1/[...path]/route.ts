import { NextResponse, type NextRequest } from 'next/server'
import { execute, stateSince, readState, reseed, personaOf } from '@/securedpd/server/engine'
import { attemptAuditTamper } from '@/securedpd/server/db'
import { signSession, readSession, setSessionCookie, clearSessionCookie, contextFor, ensureDeviceCookie, deviceId, errorResponse } from '@/securedpd/server/http'
import { action } from '@/securedpd/data/action'
import { recordAudit } from '@/securedpd/data/store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Server-only action: records a blocked tamper attempt in the audit trail.
action('audit.tamperAttempt', function tamperAttempt(seq: number, message: string) {
  recordAudit({ action: 'AUDIT_TAMPER_BLOCKED', entity: { type: 'audit', id: String(seq), label: `Audit record #${seq}` }, reason: message, result: 'denied' })
  return true
})

type Ctx = { params: Promise<{ path: string[] }> }

async function requireSession(req: NextRequest) {
  const s = await readSession(req)
  if (!s) throw Object.assign(new Error('Please sign in'), { kind: 'auth' })
  const active = await readState((d) => d.sessions.some((x) => x.id === s.sid && !x.endedAt))
  if (!active) throw Object.assign(new Error('Your session was ended. Please sign in again.'), { kind: 'auth' })
  return s
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const path = (await params).path.join('/')
  try {
    if (path === 'health') return NextResponse.json({ ok: true, version: (await stateSince(-1)).version })
    if (path === 'auth/personas') return NextResponse.json(await readState((_d, p) => p))
    if (path === 'auth/me') {
      const s = await requireSession(req)
      const p = personaOf(s.pid)
      return NextResponse.json({ personaId: s.pid, sessionId: s.sid, name: p?.name, role: p?.role })
    }
    if (path === 'state') {
      await requireSession(req)
      const since = Number(req.nextUrl.searchParams.get('since') ?? 0)
      return NextResponse.json(await stateSince(since))
    }
    if (path.startsWith('pass/')) {
      const id = path.slice(5)
      const code = req.nextUrl.searchParams.get('c')
      const out = await readState((d) => {
        const v = d.visits.find((x) => x.id === id)
        if (!v || v.passCode !== code) return null
        const visitor = d.visitors.find((x) => x.id === v.visitorId)
        return { visit: v, visitor: { name: visitor?.name, company: visitor?.company }, host: d.employees.find((e) => e.id === v.hostId)?.name, zones: v.zoneIds.map((z) => d.zones.find((x) => x.id === z)?.name) }
      })
      return out ? NextResponse.json(out) : NextResponse.json({ error: 'Not a valid pass' }, { status: 404 })
    }
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const path = (await params).path.join('/')
  try {
    if (path === 'auth/login') {
      const { personaId } = await req.json()
      if (!personaOf(personaId) && !(await readState((_d, p) => p.some((x) => x.id === personaId)))) throw Object.assign(new Error('Unknown account'), { kind: 'validation' })
      const res = NextResponse.json({ ok: true })
      const dev = ensureDeviceCookie(req, res)
      const { result: sid } = await execute('auth.login', [], contextFor(req, personaId, dev))
      setSessionCookie(res, await signSession(String(sid), personaId))
      return res
    }
    if (path === 'auth/logout') {
      const s = await readSession(req)
      const res = NextResponse.json({ ok: true })
      if (s) await execute('auth.logout', [s.sid], contextFor(req, s.pid, deviceId(req))).catch(() => {})
      clearSessionCookie(res)
      return res
    }
    if (path === 'actions') {
      const s = await requireSession(req)
      const { name, args } = await req.json()
      if (typeof name !== 'string' || !Array.isArray(args)) throw Object.assign(new Error('Bad request'), { kind: 'validation' })
      if (name.startsWith('auth.') || name === 'audit.tamperAttempt') throw Object.assign(new Error('Not allowed'), { kind: 'permission' })
      const { result, payload } = await execute(name, args, contextFor(req, s.pid, deviceId(req)))
      return NextResponse.json({ result: result ?? null, ...payload })
    }
    if (path === 'admin/reset') {
      const s = await requireSession(req)
      const role = personaOf(s.pid)?.role
      if (role !== 'super_admin' && role !== 'cso') throw Object.assign(new Error('Only the Super Administrator or CSO can reset the demo data'), { kind: 'permission' })
      await reseed()
      const res = NextResponse.json({ ok: true })
      const dev = ensureDeviceCookie(req, res)
      const { result: sid } = await execute('auth.login', [], contextFor(req, s.pid, dev))
      setSessionCookie(res, await signSession(String(sid), s.pid))
      return res
    }
    if (path === 'audit/tamper-test') {
      const s = await requireSession(req)
      const r = await attemptAuditTamper()
      const { payload } = await execute('audit.tamperAttempt', [r.seq, r.message], contextFor(req, s.pid, deviceId(req)))
      return NextResponse.json({ ...r, ...payload })
    }
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  } catch (e) {
    return errorResponse(e)
  }
}
