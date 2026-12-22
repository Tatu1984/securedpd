import { webcrypto } from 'crypto'
import { SignJWT, jwtVerify } from 'jose'
import type { NextRequest } from 'next/server'
import { getSecret, putSecret, takeSecret, deleteSecret, sha256, randomToken, safeEqual, rateLimit } from './secrets'

// Phones are bound with a one-time code, then prove themselves with a key that never leaves the phone.
// The app keeps a non-extractable ECDSA P-256 key (WebCrypto, IndexedDB). To get a session it signs a fresh
// server nonce; the server checks the signature against the public key stored at binding and issues a
// short-lived token (MOB-004 / SYS-002). Every app request carries that token, never an employee id.

const TOKEN_TTL = 10 * 60 // seconds
const BIND_TTL = 15 * 60
const BIND_ATTEMPTS = 5

function secret() {
  const s = process.env.JWT_SECRET
  if (!s && process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET is not set')
  return new TextEncoder().encode(`${s ?? 'dev-only-secret-key-min-32-chars-long!'}:device`)
}

export class AuthError extends Error {
  kind = 'auth' as const
}
export class InputError extends Error {
  kind = 'validation' as const
}

interface BindSecret { hash: string; salt: string; attempts: number; issuedBy: string }
export interface DeviceKey { userId: string; jwk: JsonWebKey; boundAt: string }

/** Stores a binding code as a salted hash. The code itself is shown once to the administrator. */
export async function storeBindingCode(userId: string, code: string, issuedBy: string) {
  const salt = randomToken(12)
  await putSecret<BindSecret>('bind', userId, { hash: sha256(`${salt}:${code}`), salt, attempts: 0, issuedBy }, BIND_TTL)
}

/** Checks a binding code; a code works once and is destroyed after 5 wrong tries. */
export async function checkBindingCode(userId: string, code: string, ip: string) {
  if (!(await rateLimit(`bind-ip:${ip}`, 20, 15 * 60))) throw new AuthError('Too many binding attempts from this network. Try again in 15 minutes.')
  const s = await getSecret<BindSecret>('bind', userId)
  if (!s) throw new AuthError('No valid binding code for this account. Ask an administrator for a new one.')
  if (!safeEqual(sha256(`${s.salt}:${String(code).trim()}`), s.hash)) {
    const attempts = s.attempts + 1
    if (attempts >= BIND_ATTEMPTS) { await deleteSecret('bind', userId); throw new AuthError('Too many wrong codes. This code is now cancelled — ask for a new one.') }
    await putSecret<BindSecret>('bind', userId, { ...s, attempts }, BIND_TTL)
    throw new AuthError(`That code is not right. ${BIND_ATTEMPTS - attempts} tries left.`)
  }
  await deleteSecret('bind', userId)
}

export async function storeDeviceKey(deviceId: string, userId: string, jwk: JsonWebKey) {
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.x || !jwk.y || jwk.d) throw new InputError('The phone sent an invalid key')
  const pub: JsonWebKey = { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ext: true }
  await importKey(pub)
  await putSecret<DeviceKey>('devkey', deviceId, { userId, jwk: pub, boundAt: new Date().toISOString() })
}

export async function hasDeviceKey(deviceId: string) {
  return !!(await getSecret<DeviceKey>('devkey', deviceId))
}

function importKey(jwk: JsonWebKey) {
  return webcrypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
}

export async function issueNonce(deviceId: string) {
  const nonce = randomToken(24)
  await putSecret('nonce', nonce, { deviceId }, 120)
  return nonce
}

/** Verifies the phone's signature over a server nonce (used once), then issues a short-lived device token. */
export async function openDeviceSession(deviceId: string, nonce: string, signatureB64: string) {
  const n = await takeSecret<{ deviceId: string }>('nonce', nonce)
  if (!n || n.deviceId !== deviceId) throw new AuthError('This sign-in challenge expired. Try again.')
  const key = await getSecret<DeviceKey>('devkey', deviceId)
  if (!key) throw new AuthError('This phone is not bound. Bind it again with a new code.')
  const sig = Buffer.from(signatureB64, 'base64url')
  const ok = await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await importKey(key.jwk), sig, new TextEncoder().encode(`securedpd-device:${deviceId}:${nonce}`))
  if (!ok) throw new AuthError('The phone’s signature did not match its bound key')
  const token = await new SignJWT({ did: deviceId, uid: key.userId, typ: 'device' }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime(`${TOKEN_TTL}s`).sign(secret())
  return { token, userId: key.userId, expiresAt: new Date(Date.now() + TOKEN_TTL * 1000).toISOString() }
}

/** The phone's token from the Authorization header, or (for the live stream only, which EventSource opens) `?token=`. */
export async function readDeviceToken(req: NextRequest, allowQuery = false): Promise<{ deviceId: string; userId: string } | null> {
  const h = req.headers.get('authorization')
  const raw = h?.startsWith('Bearer ') ? h.slice(7) : allowQuery ? req.nextUrl.searchParams.get('token') : null
  if (!raw || raw.startsWith('spd_live_')) return null
  try {
    const { payload } = await jwtVerify(raw, secret())
    if (payload.typ !== 'device') return null
    return { deviceId: String(payload.did), userId: String(payload.uid) }
  } catch {
    return null
  }
}
