import type { NextRequest } from 'next/server'
import { getSecret, putSecret, sha256, rateLimit } from './secrets'
import { readState } from './engine'

// API keys for devices and connected systems. The secret is shown once when created; the server keeps only
// its SHA-256 (outside the shared state). Each call checks the key is still active and carries the scope.

export async function storeApiKey(secret: string, keyId: string) {
  await putSecret('apikey', sha256(secret), { keyId })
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
  const s = await getSecret<{ keyId: string }>('apikey', sha256(secret))
  if (!s) throw new KeyError('Unknown API key')
  const key = await readState((d) => d.apiKeys.find((k) => k.id === s.keyId && !k.deletedAt))
  if (!key || key.status !== 'active') throw new KeyError('This API key was revoked')
  if (!key.scopes.includes(scope)) throw new KeyError(`This key lacks the ${scope} scope`, 'permission')
  if (!(await rateLimit(`apikey:${key.id}`, 1200, 60))) throw new KeyError('Rate limit: 1200 requests a minute per key', 'permission')
  return key
}
