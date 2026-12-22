import type { NextRequest } from 'next/server'
import { execute, readState, personaOf } from './engine'
import { readSession } from './http'
import { contextFor, deviceId, clientIp } from './http'
import { readDeviceToken } from './device-auth'
import { filterPayload, consoleAllowedFrom, type Viewer } from './policy'
import { rateLimit } from './secrets'
import type { DBState } from '../data/types'
import type { StatePayload } from '../data/store'

// Who is calling: a console session (cookie) or a bound phone (device token). Shared by the API routes.

const fail = (message: string, kind: 'auth' | 'validation' | 'permission') => Object.assign(new Error(message), { kind })

/**
 * A console session. Unless `allowBlocked`, the request must come from an allowlisted network or carry an
 * approved break-glass for this person and IP (AUD-010). A blocked request is audited once an hour per session.
 */
export async function requireSession(req: NextRequest, opts: { allowBlocked?: boolean } = {}) {
  const s = await readSession(req)
  if (!s) throw fail('Please sign in', 'auth')
  const ip = clientIp(req)
  const st = await readState((d) => {
    const p = personaOf(s.pid)
    return { active: d.sessions.some((x) => x.id === s.sid && !x.endedAt), p, allowed: !!p && (p.role === 'system' || consoleAllowedFrom(ip, p.employeeId, d)) }
  })
  if (!st.active) throw fail('Your session was ended. Please sign in again.', 'auth')
  if (!st.p) throw fail('Your account is no longer active', 'auth')
  if (!st.allowed && !opts.allowBlocked) {
    if (await rateLimit(`ipblock:${s.sid}:${ip}`, 1, 3600)) {
      await execute('audit.log', [{ action: 'IP_BLOCKED', entity: { type: 'ip', id: ip, label: `${ip} — console blocked (not on the allowlist)` }, reason: 'Admin console request from a network outside the IP allowlist', result: 'denied' }], contextFor(req, s.pid, deviceId(req)), { internal: true }).catch(() => {})
    }
    throw Object.assign(new Error(`This network (${ip}) is not approved for the console. Request break-glass access, or connect from the campus network or VPN.`), { kind: 'ip_blocked', ip })
  }
  touch(s.sid)
  return { ...s, blocked: !st.allowed }
}

/** Keeps a console session's last activity current (at most once a minute) so idle sessions can be ended. */
const touched = new Map<string, number>()
function touch(sid: string) {
  const now = Date.now()
  if ((touched.get(sid) ?? 0) > now - 60_000) return
  touched.set(sid, now)
  execute('jobs.touchSession', [sid], { personaId: 'system', ip: '127.0.0.1', geo: { city: 'Server', country: '—' }, deviceLabel: 'SecuredPD server', deviceId: 'server' }, { internal: true }).catch(() => {})
}

/** What the caller may see (policy.ts decides per role; phones see their owner's records). */
export async function viewerOf(pid: string, device: boolean): Promise<Viewer> {
  const p = personaOf(pid)!
  return { role: p.role, employeeId: p.employeeId, device }
}
export const visible = (payload: StatePayload, v: Viewer) => readState((d: DBState) => filterPayload(payload, d, v))

/** A bound phone: its token must be valid AND the phone and its owner still active (revocation is immediate). */
export async function requireDevice(req: NextRequest, allowQuery = false) {
  const t = await readDeviceToken(req, allowQuery)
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
export async function requireCaller(req: NextRequest, opts: { allowBlocked?: boolean; tokenInQuery?: boolean } = {}) {
  const dev = await requireDevice(req, opts.tokenInQuery)
  if (dev) return { kind: 'device' as const, ...dev, pid: `emp:${dev.userId}` }
  const s = await requireSession(req, opts)
  return { kind: 'console' as const, ...s }
}

