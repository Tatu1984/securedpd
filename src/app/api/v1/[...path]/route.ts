import { NextResponse, type NextRequest } from 'next/server'
import { execute, stateSince, readState, reseed, personaOf } from '@/securedpd/server/engine'
import { attemptAuditTamper } from '@/securedpd/server/db'
import { signSession, readSession, setSessionCookie, clearSessionCookie, contextFor, ensureDeviceCookie, deviceId, errorResponse, demoLoginEnabled, clientIp, geoFor, deviceLabel } from '@/securedpd/server/http'
import { readDeviceToken, storeBindingCode, checkBindingCode, storeDeviceKey, issueNonce, openDeviceSession, AuthError } from '@/securedpd/server/device-auth'
import { startLogin, collect, pendingFor, decide, findAccount } from '@/securedpd/server/login-requests'
import { action } from '@/securedpd/data/action'
import { recordAudit } from '@/securedpd/data/store'
import type { Device } from '@/securedpd/data/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Server-only action: records a blocked tamper attempt in the audit trail.
action('audit.tamperAttempt', function tamperAttempt(seq: number, message: string) {
  recordAudit({ action: 'AUDIT_TAMPER_BLOCKED', entity: { type: 'audit', id: String(seq), label: `Audit record #${seq}` }, reason: message, result: 'denied' })
  return true
})

type Ctx = { params: Promise<{ path: string[] }> }
const fail = (message: string, kind: 'auth' | 'validation' | 'permission') => Object.assign(new Error(message), { kind })
const SERVER_ONLY = /^(auth\.|audit\.tamperAttempt$)/

async function requireSession(req: NextRequest) {
  const s = await readSession(req)
  if (!s) throw fail('Please sign in', 'auth')
  const active = await readState((d) => d.sessions.some((x) => x.id === s.sid && !x.endedAt))
  if (!active) throw fail('Your session was ended. Please sign in again.', 'auth')
  if (!personaOf(s.pid)) throw fail('Your account is no longer active', 'auth')
  return s
}

/** A bound phone: its token must be valid AND the phone and its owner still active (revocation is immediate). */
async function requireDevice(req: NextRequest) {
  const t = await readDeviceToken(req)
  if (!t) return null
  const ok = await readState((d) => {
    const dev = d.devices.find((x) => x.id === t.deviceId)
    const emp = d.employees.find((x) => x.id === t.userId)
    return !!dev && dev.status === 'active' && dev.userId === t.userId && !!emp && emp.status === 'active' && !emp.deletedAt
  })
  if (!ok) throw fail('This phone is no longer authorised. Bind it again with a new code.', 'auth')
  return t
}

/** Either a console session or a bound phone. */
async function requireCaller(req: NextRequest) {
  const dev = await requireDevice(req)
  if (dev) return { kind: 'device' as const, ...dev, pid: `emp:${dev.userId}` }
  const s = await requireSession(req)
  return { kind: 'console' as const, ...s }
}

const LOGIN_ERRORS: Record<string, string> = {
  unknown: 'No account uses that email',
  inactive: 'This account is suspended. Contact Security.',
  no_console: 'This account uses the SecuredPD phone app, not the console',
  no_phone: 'No phone is bound to this account yet. Ask an administrator for a binding code, then set up the SecuredPD app.',
}

export async function GET(req: NextRequest, { params }: Ctx) {
  const path = (await params).path.join('/')
  try {
    if (path === 'health') return NextResponse.json({ ok: true, version: (await stateSince(-1)).version })
    if (path === 'auth/config') return NextResponse.json({ demoLogin: demoLoginEnabled() })
    if (path === 'auth/personas') return NextResponse.json(demoLoginEnabled() ? await readState((_d, p) => p) : [])
    if (path === 'auth/me') {
      const s = await requireSession(req)
      const p = personaOf(s.pid)!
      return NextResponse.json({ personaId: s.pid, sessionId: s.sid, name: p.name, role: p.role, persona: { ...p, ip: clientIp(req), geo: geoFor(clientIp(req)), device: { id: deviceId(req) ?? '', label: deviceLabel(req.headers.get('user-agent') ?? '') } } })
    }
    if (path === 'auth/status') {
      const id = req.nextUrl.searchParams.get('id') ?? ''
      const key = req.nextUrl.searchParams.get('key') ?? ''
      const r = await collect(id, key)
      if (r.status === 'pending' || r.status === 'expired') return NextResponse.json({ status: r.status })
      const lr = r.request!
      const ctx = contextFor(req, `emp:${lr.employeeId}`, deviceId(req))
      if (r.status === 'denied') {
        await execute('auth.loginFailed', [lr.email, lr.employeeId, lr.reason ?? 'Denied on phone'], ctx, { internal: true })
        return NextResponse.json({ status: 'denied', reason: lr.reason })
      }
      const res = NextResponse.json({ status: 'approved' })
      const dev = ensureDeviceCookie(req, res)
      const { result: sid } = await execute('auth.login', ['mobile_approval', lr.deviceId ?? null], contextFor(req, `emp:${lr.employeeId}`, dev), { internal: true })
      setSessionCookie(res, await signSession(String(sid), `emp:${lr.employeeId}`))
      return res
    }
    if (path === 'state') {
      await requireCaller(req)
      const since = Number(req.nextUrl.searchParams.get('since') ?? 0)
      return NextResponse.json(await stateSince(since))
    }
    if (path === 'device/requests') {
      const t = await requireDevice(req)
      if (!t) throw fail('Phone not signed in', 'auth')
      return NextResponse.json(await pendingFor(t.userId))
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
    // ---------- console sign-in ----------
    if (path === 'auth/login') {
      if (!demoLoginEnabled()) throw fail('Demo sign-in is turned off. Sign in with your work email and approve on your phone.', 'permission')
      const { personaId } = await req.json()
      if (typeof personaId !== 'string' || !personaId.startsWith('p-') || !(await readState((_d, p) => p.some((x) => x.id === personaId)))) throw fail('Unknown account', 'validation')
      const res = NextResponse.json({ ok: true })
      const dev = ensureDeviceCookie(req, res)
      const { result: sid } = await execute('auth.login', ['passkey'], contextFor(req, personaId, dev), { internal: true })
      setSessionCookie(res, await signSession(String(sid), personaId))
      return res
    }
    if (path === 'auth/start') {
      const { email } = await req.json()
      const ctx = contextFor(req, 'anon', deviceId(req))
      const r = await startLogin(String(email ?? ''), { ip: ctx.ip, geo: ctx.geo, deviceLabel: ctx.deviceLabel })
      if ('error' in r && r.error) {
        await execute('auth.loginFailed', [String(email ?? ''), 'employeeId' in r ? r.employeeId ?? null : null, LOGIN_ERRORS[r.error]], { ...ctx, personaId: 'employeeId' in r && r.employeeId ? `emp:${r.employeeId}` : 'anon' }, { internal: true })
        throw fail(LOGIN_ERRORS[r.error], 'validation')
      }
      const ok = r as { id: string; key: string; number: number; expiresIn: number }
      return NextResponse.json({ id: ok.id, key: ok.key, number: ok.number, expiresIn: ok.expiresIn })
    }
    if (path === 'auth/logout') {
      const s = await readSession(req)
      const res = NextResponse.json({ ok: true })
      if (s && personaOf(s.pid)) await execute('auth.logout', [s.sid], contextFor(req, s.pid, deviceId(req)), { internal: true }).catch(() => {})
      clearSessionCookie(res)
      return res
    }

    // ---------- phone binding and phone sessions ----------
    if (path === 'device/bind') {
      const { email, code, model, os, publicKey } = await req.json()
      const acct = await findAccount(String(email ?? ''))
      if (!acct) throw new AuthError('No account uses that email')
      await checkBindingCode(acct.emp.id, String(code ?? ''), clientIp(req))
      const ctx = contextFor(req, `emp:${acct.emp.id}`, null)
      const { result } = await execute('people.bindDevice', [acct.emp.id, String(model || 'Phone'), String(os || 'Unknown OS')], ctx, { internal: true })
      const dev = result as Device
      await storeDeviceKey(dev.id, acct.emp.id, publicKey)
      return NextResponse.json({ deviceId: dev.id, userId: acct.emp.id, name: acct.emp.name })
    }
    if (path === 'device/challenge') {
      const { deviceId: did } = await req.json()
      const ok = await readState((d) => d.devices.some((x) => x.id === did && x.status === 'active'))
      if (!ok) throw new AuthError('This phone is no longer authorised. Bind it again with a new code.')
      return NextResponse.json({ nonce: await issueNonce(String(did)) })
    }
    if (path === 'device/session') {
      const { deviceId: did, nonce, signature } = await req.json()
      const ok = await readState((d) => d.devices.some((x) => x.id === did && x.status === 'active'))
      if (!ok) throw new AuthError('This phone is no longer authorised. Bind it again with a new code.')
      return NextResponse.json(await openDeviceSession(String(did), String(nonce), String(signature)))
    }
    if (path.startsWith('device/requests/')) {
      const t = await requireDevice(req)
      if (!t) throw fail('Phone not signed in', 'auth')
      const { approve, number } = await req.json()
      const r = await decide(path.slice('device/requests/'.length), t.userId, t.deviceId, !!approve, typeof number === 'number' ? number : null)
      await execute('auth.phoneDecision', [r.status === 'approved', r.request.ip, r.request.deviceLabel, r.reason], contextFor(req, `emp:${t.userId}`, null, t), { internal: true })
      return NextResponse.json({ status: r.status, reason: r.reason })
    }

    // ---------- actions ----------
    if (path === 'actions') {
      const c = await requireCaller(req)
      const { name, args } = await req.json()
      if (typeof name !== 'string' || !Array.isArray(args)) throw fail('Bad request', 'validation')
      if (SERVER_ONLY.test(name)) throw fail('Not allowed', 'permission')
      const ctx = c.kind === 'device' ? contextFor(req, c.pid, null, c) : contextFor(req, c.pid, deviceId(req))
      const { result, payload } = await execute(name, args, ctx)
      // Binding codes are shown to the administrator once; only a salted hash is kept, outside the shared state.
      if (name === 'people.issueBindingCode') await storeBindingCode(String(args[0]), String((result as { code: string }).code), personaOf(c.pid)?.name ?? c.pid)
      return NextResponse.json({ result: result ?? null, ...payload })
    }
    if (path === 'admin/reset') {
      const s = await requireSession(req)
      const role = personaOf(s.pid)?.role
      if (role !== 'super_admin' && role !== 'cso') throw fail('Only the Super Administrator or CSO can reset the demo data', 'permission')
      await reseed()
      const res = NextResponse.json({ ok: true })
      const dev = ensureDeviceCookie(req, res)
      // The reseed wipes sessions; sign the same principal back in (personas survive a reseed, employees too).
      const { result: sid } = await execute('auth.login', ['passkey'], contextFor(req, s.pid, dev), { internal: true })
      setSessionCookie(res, await signSession(String(sid), s.pid))
      return res
    }
    if (path === 'audit/tamper-test') {
      const s = await requireSession(req)
      const r = await attemptAuditTamper()
      const { payload } = await execute('audit.tamperAttempt', [r.seq, r.message], contextFor(req, s.pid, deviceId(req)), { internal: true })
      return NextResponse.json({ ...r, ...payload })
    }
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  } catch (e) {
    return errorResponse(e)
  }
}
