// The phone's credential. A non-extractable ECDSA P-256 key lives in IndexedDB: scripts on the page can ask it
// to sign, but nobody — not even this code — can read the private key out. (In the native app this is the
// Secure Enclave / StrongBox; the protocol is the same.)

const DB = 'securedpd-device'
const STORE = 'keys'
const BINDING = 'securedpd-binding'

export interface Binding { deviceId: string; userId: string; name: string; email: string }

function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE)
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  })
}
async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await idb()
  return new Promise((res, rej) => { const t = db.transaction(STORE).objectStore(STORE).get(key); t.onsuccess = () => res(t.result as T); t.onerror = () => rej(t.error) })
}
async function idbPut(key: string, v: unknown) {
  const db = await idb()
  return new Promise<void>((res, rej) => { const t = db.transaction(STORE, 'readwrite').objectStore(STORE).put(v, key); t.onsuccess = () => res(); t.onerror = () => rej(t.error) })
}
async function idbDel(key: string) {
  const db = await idb()
  return new Promise<void>((res, rej) => { const t = db.transaction(STORE, 'readwrite').objectStore(STORE).delete(key); t.onsuccess = () => res(); t.onerror = () => rej(t.error) })
}

/** A fresh key pair for a new binding (any old key is replaced). Returns the public half to register. */
export async function newDeviceKey(): Promise<JsonWebKey> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  await idbPut('device', pair)
  return crypto.subtle.exportKey('jwk', pair.publicKey)
}

async function sign(text: string) {
  const pair = await idbGet<CryptoKeyPair>('device')
  if (!pair) throw new Error('This phone has no SecuredPD key. Bind it again.')
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, new TextEncoder().encode(text))
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function getBinding(): Binding | null {
  try { return JSON.parse(localStorage.getItem(BINDING) ?? 'null') } catch { return null }
}
export function setBinding(b: Binding | null) {
  if (b) localStorage.setItem(BINDING, JSON.stringify(b))
  else localStorage.removeItem(BINDING)
  token = null
}
export async function forgetDevice() {
  setBinding(null)
  await idbDel('device').catch(() => {})
}

export class DeviceRevoked extends Error {}

let token: { value: string; exp: number } | null = null
let pending: Promise<string> | null = null

/** A valid short-lived device token, renewed by signing a fresh server nonce when needed. */
export async function deviceToken(): Promise<string> {
  const b = getBinding()
  if (!b) throw new DeviceRevoked('Not bound')
  if (token && token.exp - Date.now() > 60_000) return token.value
  pending ??= (async () => {
    try {
      const post = (path: string, body: unknown) => fetch(`/api/v1/device/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const c = await post('challenge', { deviceId: b.deviceId })
      if (c.status === 401) throw new DeviceRevoked((await c.json()).error)
      const { nonce } = await c.json()
      const signature = await sign(`securedpd-device:${b.deviceId}:${nonce}`)
      const s = await post('session', { deviceId: b.deviceId, nonce, signature })
      const body = await s.json()
      if (s.status === 401) throw new DeviceRevoked(body.error)
      if (!s.ok) throw new Error(body.error ?? 'Could not sign in the phone')
      token = { value: body.token, exp: new Date(body.expiresAt).getTime() }
      return body.token as string
    } finally {
      pending = null
    }
  })()
  return pending
}

/** Binds this phone with an email and the one-time code from an administrator. */
export async function bindPhone(email: string, code: string, model: string, os: string): Promise<Binding> {
  const publicKey = await newDeviceKey()
  const r = await fetch('/api/v1/device/bind', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, code, model, os, publicKey }) })
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(body.error ?? 'Binding failed')
  const b: Binding = { deviceId: body.deviceId, userId: body.userId, name: body.name, email }
  setBinding(b)
  return b
}

/** Demo: binds this browser as the chosen employee's phone without a code (demo servers only). */
export async function demoBindPhone(empId: string, model: string, os: string): Promise<Binding> {
  const publicKey = await newDeviceKey()
  const r = await fetch('/api/v1/device/demo-bind', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ empId, model, os, publicKey }) })
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(body.error ?? 'Could not open the app')
  const b: Binding = { deviceId: body.deviceId, userId: body.userId, name: body.name, email: body.email }
  setBinding(b)
  return b
}

/** A best guess at the phone's model and OS from the browser (the native app reads them from the system). */
export function describeThisDevice() {
  const ua = navigator.userAgent
  const os = /iPhone OS (\d+)_(\d+)/.exec(ua)?.slice(1, 3).join('.')
  if (/iPhone/.test(ua)) return { model: 'iPhone', os: os ? `iOS ${os}` : 'iOS' }
  const and = /Android (\d+)/.exec(ua)?.[1]
  if (/Android/.test(ua)) return { model: /; ([^;)]+) Build/.exec(ua)?.[1] ?? 'Android phone', os: and ? `Android ${and}` : 'Android' }
  if (/Mac OS X/.test(ua)) return { model: 'Browser on Mac (demo phone)', os: 'macOS' }
  if (/Windows/.test(ua)) return { model: 'Browser on Windows (demo phone)', os: 'Windows' }
  return { model: 'Browser (demo phone)', os: 'Unknown OS' }
}
