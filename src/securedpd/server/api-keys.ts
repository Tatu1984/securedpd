import type { NextRequest } from 'next/server'
import type { ApiKey } from '@/securedpd/data/types'
import { getSecret, putSecret, sha256 } from './secrets'
import { readState } from './engine'

// API keys for devices and connected systems. The secret is shown once when created; the server keeps only
// its SHA-256 (outside the shared state). Each call checks the key is still active and carries the scope.

// Hash → key id lookups are cached in memory: devices call many times a second and the database may be far
// away. Safe, because revocation and scopes are read from the live state on every call, not from this cache.
// The per-key rate limit is counted in memory too (one SecuredPD server per database, see ADMIN_GUIDE.md).
declare global {
  var __spdKeyIds: Map<string, { keyId: string; at: number }> | undefined
  var __spdKeyRate: Map<string, { n: number; until: number }> | undefined
}
const KEY_CACHE_MS = 5 * 60_000
const keyIds = () => (global.__spdKeyIds ??= new Map())
const keyRate = () => (global.__spdKeyRate ??= new Map())

async function keyIdFor(hash: string): Promise<string | null> {
  const hit = keyIds().get(hash)
  if (hit && Date.now() - hit.at < KEY_CACHE_MS) return hit.keyId
  const s = await getSecret<{ keyId: string }>('apikey', hash)
  if (s) keyIds().set(hash, { keyId: s.keyId, at: Date.now() })
  return s?.keyId ?? null
}

function keyRateOk(keyId: string, limit: number, windowSeconds: number) {
  const now = Date.now()
  const r = keyRate().get(keyId)
  if (!r || r.until < now) { keyRate().set(keyId, { n: 1, until: now + windowSeconds * 1000 }); return true }
  r.n += 1
  return r.n <= limit
}

export async function storeApiKey(secret: string, keyId: string) {
  await putSecret('apikey', sha256(secret), { keyId })
  keyIds().set(sha256(secret), { keyId, at: Date.now() })
}

export class KeyError extends Error {
  constructor(message: string, public kind: 'auth' | 'permission' | 'validation' = 'auth') {
    super(message)
  }
}

export async function requireApiKey(req: NextRequest, scope: string) {
  // Authorization: Bearer is preferred; x-api-key is accepted too (what the AI pipeline and MQTT translator send).
  const h = req.headers.get('authorization') ?? ''
  const secret = (h.startsWith('Bearer ') ? h.slice(7) : req.headers.get('x-api-key') ?? '').trim()
  if (!secret.startsWith('spd_live_')) throw new KeyError('Send an API key: Authorization: Bearer spd_live_… (or x-api-key)')
  const keyId = await keyIdFor(sha256(secret))
  if (!keyId) throw new KeyError('Unknown API key')
  const key = await readState((d) => d.apiKeys.find((k) => k.id === keyId && !k.deletedAt))
  if (!key || key.status !== 'active') throw new KeyError('This API key was revoked')
  if (!key.scopes.includes(scope)) throw new KeyError(`This key lacks the ${scope} scope`, 'permission')
  if (!keyRateOk(key.id, 1200, 60)) throw new KeyError('Rate limit: 1200 requests a minute per key', 'permission')
  return key
}

/** A station key paired to one door or gate may act only for that door or gate. */
export function requireBoundTo(key: ApiKey, accessPointId: string) {
  if (key.accessPointId && key.accessPointId !== accessPointId) throw new KeyError('This station key is paired to a different door or gate', 'permission')
}
