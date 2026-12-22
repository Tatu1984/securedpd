import { NextResponse, type NextRequest } from 'next/server'
import { SignJWT, jwtVerify } from 'jose'
import type { RequestContext } from '../data/store'

const COOKIE = 'spd_session'
const DEVICE_COOKIE = 'spd_device'

function secret() {
  const s = process.env.JWT_SECRET
  if (!s && process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET is not set')
  return new TextEncoder().encode(s ?? 'dev-only-secret-key-min-32-chars-long!')
}

export async function signSession(sid: string, personaId: string) {
  return new SignJWT({ sid, pid: personaId }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('12h').sign(secret())
}
export async function readSession(req: NextRequest): Promise<{ sid: string; pid: string } | null> {
  const token = req.cookies.get(COOKIE)?.value
  if (!token) return null
  try {
    const { payload } = await jwtVerify(token, secret())
    return { sid: String(payload.sid), pid: String(payload.pid) }
  } catch {
    return null
  }
}
export function setSessionCookie(res: NextResponse, token: string) {
  res.cookies.set(COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/', secure: process.env.NODE_ENV === 'production', maxAge: 12 * 3600 })
}
export function clearSessionCookie(res: NextResponse) {
  res.cookies.set(COOKIE, '', { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 0 })
}

let warned = false
/**
 * The caller's IP address, which the allowlist and the audit trail rely on.
 * 1. server.js stamps the socket address with a per-process secret: trusted as is.
 * 2. Behind reverse proxies (SPD_TRUSTED_PROXY_HOPS=n): the address the outermost trusted proxy saw.
 * 3. Plain `next dev` / `next start`: Next's own X-Forwarded-For, which a client can forge — logged as unverified.
 */
export function clientIp(req: NextRequest) {
  const norm = (ip: string) => (ip === '::1' ? '127.0.0.1' : ip.replace(/^::ffff:/, ''))
  const edge = process.env.SPD_EDGE_TOKEN
  const stamped = req.headers.get('x-spd-client-ip')
  if (edge && stamped && req.headers.get('x-spd-edge') === edge) return norm(stamped)
  const chain = (req.headers.get('x-forwarded-for') ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  const hops = Number(process.env.SPD_TRUSTED_PROXY_HOPS ?? 0)
  if (hops > 0 && chain.length >= hops) return norm(chain[chain.length - hops])
  if (!warned && process.env.NODE_ENV === 'production') {
    warned = true
    console.warn('[securedpd] client IPs are not verified: run through server.js or set SPD_TRUSTED_PROXY_HOPS behind a proxy')
  }
  return norm(chain[chain.length - 1] ?? '127.0.0.1')
}
function isPrivate(ip: string) {
  return /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|fc|fd|fe80)/i.test(ip)
}
export function geoFor(ip: string) {
  return isPrivate(ip) ? { city: 'Local network', country: 'LAN' } : { city: 'Unknown', country: '—' }
}

/** Short, readable device label from the user agent, e.g. "Chrome 131 · macOS". */
export function deviceLabel(ua: string) {
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows NT/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Unknown OS'
  const m = ua.match(/(Edg|OPR|Chrome|Firefox|Version)\/(\d+)/)
  const browser = !m ? 'Browser' : m[1] === 'Edg' ? `Edge ${m[2]}` : m[1] === 'OPR' ? `Opera ${m[2]}` : m[1] === 'Version' ? `Safari ${m[2]}` : `${m[1]} ${m[2]}`
  return `${browser} · ${os}`
}

export function deviceId(req: NextRequest) {
  return req.cookies.get(DEVICE_COOKIE)?.value ?? null
}
export function ensureDeviceCookie(req: NextRequest, res: NextResponse) {
  let id = deviceId(req)
  if (!id) {
    id = `dev-web-${crypto.randomUUID().slice(0, 8)}`
    res.cookies.set(DEVICE_COOKIE, id, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 400 * 86400 })
  }
  return id
}

/** Request context for an action. A phone's identity comes only from its verified device token (`app`). */
export function contextFor(req: NextRequest, personaId: string, devId: string | null, app?: { userId: string; deviceId: string } | null): RequestContext {
  const ip = clientIp(req)
  return { personaId, ip, geo: geoFor(ip), deviceLabel: deviceLabel(req.headers.get('user-agent') ?? ''), deviceId: app?.deviceId ?? devId ?? 'dev-web-unknown', appUserId: app?.userId ?? null, appDeviceId: app?.deviceId ?? null }
}

/** Simulated events and walk-through scenarios. Off in production unless SPD_SIMULATION=on. */
export function simulationEnabled() {
  const v = (process.env.SPD_SIMULATION ?? '').toLowerCase()
  if (['on', 'true', '1'].includes(v)) return true
  if (['off', 'false', '0'].includes(v)) return false
  return process.env.NODE_ENV !== 'production'
}

/** Demo persona sign-in (no proof of identity) is for demos only. Off in production unless SPD_DEMO_LOGIN=on. */
export function demoLoginEnabled() {
  const v = (process.env.SPD_DEMO_LOGIN ?? '').toLowerCase()
  if (v === 'on' || v === 'true' || v === '1') return true
  if (v === 'off' || v === 'false' || v === '0') return false
  return process.env.NODE_ENV !== 'production'
}

export function errorResponse(e: unknown) {
  const err = e as Error & { kind?: string }
  const kind = err.kind ?? 'server'
  const status = kind === 'validation' ? 422 : kind === 'permission' || kind === 'ip_blocked' ? 403 : kind === 'auth' ? 401 : 500
  if (status === 500) console.error('[securedpd]', err)
  return NextResponse.json({ error: err.message ?? 'Server error', kind, ...((err as { ip?: string }).ip ? { ip: (err as { ip?: string }).ip } : {}) }, { status })
}
