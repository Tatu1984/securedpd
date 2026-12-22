// Isomorphic action wrapper.
// On the server an action is the plain function: it runs against the authoritative state inside the
// action engine (src/securedpd/server/engine.ts), which persists the result to Postgres and audits it.
// In the browser the same export becomes an RPC call to POST /api/v1/actions; the response carries the
// changed records, which are merged into the local cache so every screen updates.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Impl = (...args: any[]) => any

const registry = new Map<string, Impl>()
export function getAction(name: string) {
  return registry.get(name)
}
export function listActions() {
  return [...registry.keys()]
}

let deviceAuth: (() => Promise<string>) | null = null
/** The employee app signs its requests with its bound phone's short-lived token (see device-key.ts). */
export function setDeviceAuth(fn: (() => Promise<string>) | null) {
  deviceAuth = fn
}
export function inDeviceMode() {
  return !!deviceAuth
}
/** The phone's current token (for the live stream URL), or null on the console. */
export async function deviceTokenNow() {
  return deviceAuth ? deviceAuth() : null
}
/** fetch for the API: adds the phone's token when running as the employee app. */
export async function apiFetch(url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  if (deviceAuth) headers.set('Authorization', `Bearer ${await deviceAuth()}`)
  return fetch(url, { ...init, headers })
}

import { ValidationError, PermissionError } from './errors'

export class ActionError extends Error {
  constructor(message: string, public kind: 'validation' | 'permission' | 'auth' | 'server') {
    super(message)
  }
}

type DeltaHandler = (payload: unknown) => void
let onDelta: DeltaHandler = () => {}
export function setDeltaHandler(h: DeltaHandler) {
  onDelta = h
}
let onAuthLost: () => void = () => {}
export function setAuthLostHandler(h: () => void) {
  onAuthLost = h
}

export async function callAction(name: string, args: unknown[]): Promise<any> {
  const res = await apiFetch('/api/v1/actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, args }),
  })
  const body = await res.json().catch(() => ({ error: 'The server returned an invalid response' }))
  if (!res.ok) {
    if (res.status === 401) onAuthLost()
    const kind = body.kind ?? (res.status === 403 ? 'permission' : res.status === 401 ? 'auth' : 'server')
    const msg = body.error ?? 'Request failed'
    if (kind === 'validation') throw new ValidationError(msg)
    if (kind === 'permission') throw new PermissionError(msg)
    throw new ActionError(msg, kind)
  }
  onDelta(body)
  return body.result
}

/** Returned value is awaitable in the browser and synchronous on the server. */
export function action<F extends Impl>(name: string, impl: F): (...a: Parameters<F>) => ReturnType<F> & PromiseLike<Awaited<ReturnType<F>>> {
  registry.set(name, impl)
  if (typeof window === 'undefined') return impl as any
  return ((...a: unknown[]) => callAction(name, a)) as any
}
