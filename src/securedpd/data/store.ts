// Shared state for SecuredPD.
// Server: holds the authoritative state loaded from Postgres; services mutate it inside the action engine.
// Browser: a cache of the same state, filled from GET /api/v1/state and kept fresh by polling and action deltas.

import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import type { AuditChange, AuditRecord, CollectionName, Collections, DBState, Notification, Persona, Role } from './types'
import { hashRecord, HASH_ALG } from './hash'
import { DeviceRevoked } from './device-key'
import { ValidationError, PermissionError } from './errors'
import { setDeltaHandler, setAuthLostHandler, callAction, apiFetch, inDeviceMode, deviceTokenNow } from './action'

export { ValidationError, PermissionError }

type Rec = { id: string; deletedAt?: string | null; deletedBy?: string | null; deleteReason?: string | null; updatedAt?: string }

export interface DeltaRow { collection: string; id: string; data: unknown; removed?: boolean }
export interface StatePayload { version: number; full?: boolean; db?: DBState; personas?: Persona[]; rows?: DeltaRow[]; audit?: AuditRecord[] }

interface Store {
  db: DBState | null
  personas: Persona[]
  personaId: string
  /** The signed-in principal (a demo persona, or any employee who signed in with their phone). */
  me: Persona | null
  /** Whether demo persona sign-in is enabled on this server. */
  demoLogin: boolean
  /** Set when the console is opened from a network outside the IP allowlist (the IP address). */
  ipBlocked: string | null
  /** Whether this server runs the simulation (off in production by default). */
  simulationAvailable: boolean
  signedIn: boolean
  simulation: boolean
  hydrated: boolean
  version: number
  /** Demo region announced by the server (auth/config), used before the data arrives. */
  region: 'IN' | 'US'
  bootstrap: () => Promise<void>
  refresh: () => Promise<void>
  resetDemo: () => Promise<void>
  /** Rebuilds the demo data in another region (India / United States). */
  switchRegion: (region: 'IN' | 'US') => Promise<{ region: string; facesEnrolled: number; problems: string[] }>
  signIn: (personaId: string) => Promise<void>
  signedInWithPhone: () => Promise<Persona>
  signOut: () => Promise<void>
  setSimulation: (on: boolean) => void
}

const isBrowser = typeof window !== 'undefined'

export const useStore = create<Store>()((set, get) => ({
  db: null,
  personas: [],
  personaId: 'p-cso',
  me: null,
  demoLogin: false,
  ipBlocked: null,
  simulationAvailable: false,
  signedIn: false,
  simulation: isBrowser ? localStorage.getItem('securedpd-sim') !== 'off' : false,
  hydrated: false,
  version: 0,
  region: 'IN',
  bootstrap: async () => {
    const cfg: { demoLogin?: boolean; region?: 'IN' | 'US' } = await fetch('/api/v1/auth/config').then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
    if (cfg.region) set({ region: cfg.region })
    if (inDeviceMode()) {
      // The employee app: identity comes from the bound phone's key, not a console session.
      set({ demoLogin: !!cfg.demoLogin, signedIn: true })
      await get().refresh().catch(() => {})
      set({ hydrated: true })
      return
    }
    const [me, personas] = await Promise.all([
      fetch('/api/v1/auth/me').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/api/v1/auth/personas').then((r) => (r.ok ? r.json() : [])).catch(() => []),
    ])
    set({ personas, demoLogin: !!cfg.demoLogin, signedIn: !!me, personaId: me?.personaId ?? get().personaId, me: me?.persona ?? null, ipBlocked: me?.ipBlocked ?? null, simulationAvailable: !!me?.simulation })
    if (me && !me.ipBlocked) await get().refresh()
    set({ hydrated: true })
  },
  refresh: async () => {
    const since = get().db ? get().version : 0
    const r = await apiFetch(`/api/v1/state?since=${since}`)
    if (r.status === 401) {
      // A phone that was revoked or replaced: the app shows its binding screen instead of the console login.
      if (inDeviceMode()) throw new DeviceRevoked((await r.json().catch(() => ({}))).error ?? 'This phone is no longer authorised')
      handleAuthLost(); return
    }
    if (r.status === 403) {
      const body = await r.json().catch(() => ({}))
      if (body.kind === 'ip_blocked') set({ ipBlocked: body.ip ?? 'this network' })
      return
    }
    if (get().ipBlocked) set({ ipBlocked: null })
    if (!r.ok) return
    applyState((await r.json()) as StatePayload)
    startLive().catch(() => {})
  },
  resetDemo: async () => {
    const r = await fetch('/api/v1/admin/reset', { method: 'POST' })
    if (!r.ok) throw new PermissionError((await r.json().catch(() => ({}))).error ?? 'Reset failed')
    set({ db: null, version: 0 })
    await get().refresh()
  },
  switchRegion: async (region) => {
    const r = await fetch('/api/v1/admin/region', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ region }) })
    const body = await r.json().catch(() => ({}))
    if (!r.ok) throw new PermissionError(body.error ?? 'Switching region failed')
    stopLive()
    set({ db: null, version: 0, region })
    await get().refresh()
    return body
  },
  signIn: async (personaId) => {
    const r = await fetch('/api/v1/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ personaId }) })
    if (!r.ok) throw new ValidationError((await r.json().catch(() => ({}))).error ?? 'Sign-in failed')
    const me = await fetch('/api/v1/auth/me').then((x) => (x.ok ? x.json() : null)).catch(() => null)
    set({ personaId, me: me?.persona ?? null, signedIn: true, db: null, version: 0, ipBlocked: me?.ipBlocked ?? null, simulationAvailable: !!me?.simulation })
    if (!me?.ipBlocked) await get().refresh()
  },
  /** After a phone-approved sign-in the session cookie is set; load who we are and the state. */
  signedInWithPhone: async () => {
    const me = await fetch('/api/v1/auth/me').then((x) => (x.ok ? x.json() : null)).catch(() => null)
    if (!me) throw new ValidationError('Sign-in did not complete')
    set({ personaId: me.personaId, me: me.persona, signedIn: true, db: null, version: 0, ipBlocked: me.ipBlocked ?? null, simulationAvailable: !!me.simulation })
    if (!me.ipBlocked) await get().refresh()
    return me.persona as Persona
  },
  signOut: async () => {
    stopLive()
    await fetch('/api/v1/auth/logout', { method: 'POST' }).catch(() => {})
    set({ signedIn: false, me: null, db: null, version: 0 })
  },
  setSimulation: (on) => {
    if (isBrowser) localStorage.setItem('securedpd-sim', on ? 'on' : 'off')
    set({ simulation: on })
  },
}))

function handleAuthLost() {
  if (!useStore.getState().signedIn || inDeviceMode()) return
  stopLive()
  useStore.setState({ signedIn: false, db: null, version: 0 })
  if (isBrowser && !location.pathname.startsWith('/login') && !location.pathname.startsWith('/pass')) {
    location.href = new URL('/login?ended=1', location.origin).href
  }
}

/** Merge a state payload (full snapshot or delta) into the browser cache. */
export function applyState(p: StatePayload) {
  const s = useStore.getState()
  if (p.full && p.db) {
    useStore.setState({ db: p.db, personas: p.personas ?? s.personas, version: p.version })
    return
  }
  if (!s.db) return
  if (p.version <= s.version && !(p.rows?.length || p.audit?.length)) return
  const next: DBState = { ...s.db }
  for (const row of p.rows ?? []) {
    if (row.collection === '__meta') {
      if (row.id === 'settings') next.settings = row.data as DBState['settings']
      continue
    }
    const name = row.collection as CollectionName
    const list = (next[name] ?? []) as Rec[]
    const idx = list.findIndex((x) => x.id === row.id)
    let out: Rec[]
    if (row.removed) out = list.filter((x) => x.id !== row.id)
    else if (idx >= 0) { out = [...list]; out[idx] = row.data as Rec }
    else out = [row.data as Rec, ...list]
    ;(next as unknown as Record<string, unknown>)[name] = out
  }
  if (p.audit?.length) {
    const have = new Set(next.audit.slice(-500).map((a) => a.id))
    const add = p.audit.filter((a) => !have.has(a.id))
    if (add.length) next.audit = [...next.audit, ...add].sort((a, b) => a.seq - b.seq)
  }
  useStore.setState({ db: next, version: Math.max(s.version, p.version) })
}

// ---------- live updates (server-sent events) ----------
let live: EventSource | null = null
let liveRetry: ReturnType<typeof setTimeout> | null = null
let liveRenew: ReturnType<typeof setTimeout> | null = null
export function stopLive() {
  live?.close()
  live = null
  if (liveRetry) clearTimeout(liveRetry)
  if (liveRenew) clearTimeout(liveRenew)
  liveRetry = liveRenew = null
}
// A hidden tab (another tab in front, a minimised window) closes its stream after a minute and catches up when it is
// shown again: an idle browser costs the server nothing.
let hiddenTimer: ReturnType<typeof setTimeout> | null = null
let pausedHidden = false
if (isBrowser && typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hiddenTimer = setTimeout(() => { if (live) { stopLive(); pausedHidden = true } }, 60_000)
    } else {
      if (hiddenTimer) clearTimeout(hiddenTimer)
      hiddenTimer = null
      if (pausedHidden) { pausedHidden = false; useStore.getState().refresh().catch(() => {}) }
    }
  })
}
/** Opens the live stream; changes arrive as they happen. Reconnects on errors; polling remains as a fallback. */
export async function startLive() {
  if (!isBrowser || live || typeof EventSource === 'undefined') return
  if (typeof document !== 'undefined' && document.hidden) { pausedHidden = true; return }
  const s = useStore.getState()
  if (!s.signedIn || !s.db || s.ipBlocked) return
  let token: string | null = null
  try { token = await deviceTokenNow() } catch { return }
  const es = new EventSource(`/api/v1/stream?since=${useStore.getState().version}${token ? `&token=${encodeURIComponent(token)}` : ''}`)
  live = es
  es.addEventListener('state', (e) => applyState(JSON.parse((e as MessageEvent).data) as StatePayload))
  es.addEventListener('ended', () => {
    stopLive()
    // A phone's stream token is short-lived: reconnect with a fresh one. A console session that ended signs out.
    if (inDeviceMode()) liveRetry = setTimeout(() => { startLive().catch(() => {}) }, 1000)
    else handleAuthLost()
  })
  es.onerror = () => {
    stopLive()
    liveRetry = setTimeout(() => { startLive().catch(() => {}) }, 5000)
  }
  // Phones renew their stream before the token in its URL expires.
  if (token) liveRenew = setTimeout(() => { stopLive(); startLive().catch(() => {}) }, 8 * 60_000)
}

if (isBrowser) {
  setDeltaHandler((payload) => applyState(payload as StatePayload))
  setAuthLostHandler(handleAuthLost)
}

// ---------- selectors ----------
/** Select from the state. Arrays/objects are compared shallowly, so filtered lists don't cause render loops. */
export function useDB<T>(selector: (db: DBState) => T): T {
  return useStore(useShallow((s) => selector(s.db as DBState)))
}
export function useCollection<K extends CollectionName>(name: K, opts: { includeDeleted?: boolean } = {}): Collections[K] {
  return useStore(
    useShallow((s) => {
      const list = (s.db?.[name] ?? []) as Collections[K]
      return opts.includeDeleted ? list : (list.filter((r: Rec) => !r.deletedAt) as Collections[K])
    }),
  )
}
export function db(): DBState {
  return useStore.getState().db as DBState
}

// ---------- request context (server) ----------
export interface RequestContext { personaId: string; ip: string; geo: { city: string; country: string }; deviceLabel: string; deviceId: string; appUserId?: string | null; appDeviceId?: string | null }
let requestCtx: RequestContext | null = null
export function setRequestContext(ctx: RequestContext | null) {
  requestCtx = ctx
}
export function getRequestContext() {
  return requestCtx
}

export function getActor(): Persona {
  const s = useStore.getState()
  if (requestCtx) {
    if (requestCtx.appUserId) {
      const e = s.db?.employees.find((x) => x.id === requestCtx!.appUserId)
      if (e) return { id: `app-${e.id}`, employeeId: e.id, name: e.name, role: e.role, title: e.designation, ip: requestCtx.ip, geo: requestCtx.geo, device: { id: requestCtx.deviceId, label: requestCtx.deviceLabel }, site: e.site }
    }
    const pid = requestCtx.personaId
    const e = pid.startsWith('emp:') ? s.db?.employees.find((x) => x.id === pid.slice(4)) : undefined
    const p: Persona = e ? { id: pid, employeeId: e.id, name: e.name, role: e.role, title: e.designation, ip: '', geo: requestCtx.geo, device: { id: '', label: '' }, site: e.site }
      : pid === 'anon' ? { id: 'anon', employeeId: '', name: 'Unauthenticated user', role: 'employee', title: 'Not signed in', ip: '', geo: requestCtx.geo, device: { id: '', label: '' }, site: '' }
      : pid.startsWith('system') ? { id: pid, employeeId: '', name: pid === 'system' ? 'SecuredPD system' : `SecuredPD · ${pid.slice(7)}`, role: 'system', title: 'Automated', ip: '', geo: requestCtx.geo, device: { id: '', label: '' }, site: 'HQ Campus' }
      : s.personas.find((x) => x.id === pid) ?? s.personas[0]
    return { ...p, ip: requestCtx.ip, geo: requestCtx.geo, device: { id: requestCtx.deviceId, label: requestCtx.deviceLabel } }
  }
  return s.me ?? s.personas.find((p) => p.id === s.personaId) ?? s.personas[0]
}
const NOBODY: Persona = { id: 'anon', employeeId: '', name: 'Signed out', role: 'employee', title: '', ip: '', geo: { city: '', country: '' }, device: { id: '', label: '' }, site: '' }
export function usePersona(): Persona {
  return useStore((s) => s.me ?? s.personas.find((p) => p.id === s.personaId) ?? s.personas[0] ?? NOBODY)
}

// ---------- audit ----------
export interface AuditInput {
  action: string
  entity: { type: string; id: string; label: string }
  changes?: AuditChange[]
  reason?: string | null
  sensitive?: boolean
  result?: AuditRecord['result']
  subject?: AuditRecord['subject']
  occurredAt?: string
}
/** Server: appends a hash-chained record. Browser: asks the server to log a UI event (exports, views…). */
export function recordAudit(input: AuditInput): AuditRecord {
  if (isBrowser) {
    void callAction('audit.log', [input]).catch(() => {})
    return null as unknown as AuditRecord
  }
  const d = useStore.getState().db as DBState
  const a = getActor()
  const last = d.audit[d.audit.length - 1]
  const rec: AuditRecord = {
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    seq: (last?.seq ?? 0) + 1,
    at: new Date().toISOString(),
    actor: { id: a.employeeId, name: a.name, role: a.role },
    action: input.action,
    entity: input.entity,
    changes: input.changes ?? [],
    reason: input.reason ?? null,
    ip: a.ip,
    geo: a.geo,
    deviceId: a.device.id,
    deviceLabel: a.device.label,
    site: a.site,
    result: input.result ?? 'success',
    sensitive: !!input.sensitive,
    ...(input.subject ? { subject: input.subject } : {}),
    ...(input.occurredAt ? { occurredAt: input.occurredAt } : {}),
    hashAlg: HASH_ALG,
    prevHash: last?.hash ?? 'GENESIS',
    hash: '',
  }
  rec.hash = hashRecord(rec)
  const cur = useStore.getState().db as DBState
  useStore.setState({ db: { ...cur, audit: [...cur.audit, rec] } })
  return rec
}

export function diff(before: Record<string, unknown>, after: Record<string, unknown>): AuditChange[] {
  const skip = new Set(['updatedAt', 'createdAt'])
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  const out: AuditChange[] = []
  keys.forEach((k) => {
    if (skip.has(k)) return
    const b = before[k], c = after[k]
    if (JSON.stringify(b) !== JSON.stringify(c)) out.push({ field: k, before: b ?? null, after: c ?? null })
  })
  return out
}

// ---------- generic mutations (server-side, inside the action engine) ----------
function setCollection<K extends CollectionName>(name: K, list: Collections[K]) {
  const d = useStore.getState().db as DBState
  useStore.setState({ db: { ...d, [name]: list } })
}

export function insert<K extends CollectionName>(name: K, rec: Collections[K][number], audit: { type: string; label: string; action?: string; reason?: string }) {
  const list = db()[name] as Collections[K][number][]
  setCollection(name, [rec, ...list] as Collections[K])
  recordAudit({ action: audit.action ?? 'CREATE', entity: { type: audit.type, id: (rec as Rec).id, label: audit.label }, changes: [], reason: audit.reason })
  return rec
}

export function patch<K extends CollectionName>(
  name: K,
  id: string,
  changes: Partial<Collections[K][number]>,
  audit: { type: string; label?: string; action?: string; reason?: string | null; sensitive?: boolean; silent?: boolean },
) {
  const list = db()[name] as Collections[K][number][]
  const idx = list.findIndex((r) => (r as Rec).id === id)
  if (idx < 0) throw new ValidationError('Record not found')
  const before = list[idx] as unknown as Record<string, unknown>
  const after = { ...before, ...changes, updatedAt: new Date().toISOString() }
  const next = [...list]
  next[idx] = after as unknown as Collections[K][number]
  setCollection(name, next as Collections[K])
  if (!audit.silent) {
    recordAudit({ action: audit.action ?? 'UPDATE', entity: { type: audit.type, id, label: audit.label ?? labelOf(before) }, changes: diff(before, after), reason: audit.reason ?? null, sensitive: audit.sensitive })
  }
  return after as unknown as Collections[K][number]
}

export function softDelete<K extends CollectionName>(name: K, id: string, reason: string, type: string) {
  if (!reason || !reason.trim()) throw new ValidationError('A reason is required to delete a record')
  const a = getActor()
  return patch(name, id, { deletedAt: new Date().toISOString(), deletedBy: a.name, deleteReason: reason.trim() } as Partial<Collections[K][number]>, { type, action: 'DELETE', reason: reason.trim() })
}

export function restoreRecord<K extends CollectionName>(name: K, id: string, type: string, reason: string) {
  return patch(name, id, { deletedAt: null, deletedBy: null, deleteReason: null } as Partial<Collections[K][number]>, { type, action: 'RESTORE', reason })
}

export function hardRemove<K extends CollectionName>(name: K, id: string) {
  const list = db()[name] as Collections[K][number][]
  setCollection(name, list.filter((r) => (r as Rec).id !== id) as Collections[K])
}

export function labelOf(r: Record<string, unknown>): string {
  return String(r.name ?? r.title ?? r.plate ?? r.label ?? r.cidr ?? r.code ?? r.id)
}

export function notify(n: Omit<Notification, 'id' | 'createdAt' | 'updatedAt' | 'read'> & { read?: boolean }) {
  const now = new Date().toISOString()
  const rec: Notification = { id: `ntf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, createdAt: now, updatedAt: now, read: false, ...n }
  setCollection('notifications', [rec, ...db().notifications])
  return rec
}

export const ROLE_LABEL: Record<Role, string> = {
  super_admin: 'Super Administrator',
  institution_admin: 'Institutional Administrator',
  cso: 'Chief Security Officer',
  security_supervisor: 'Security Supervisor',
  security_officer: 'Security Officer',
  department_head: 'Department Head',
  reporting_manager: 'Reporting Manager',
  employee: 'Employee',
  receptionist: 'Receptionist',
  auditor: 'Auditor',
  emergency_officer: 'Emergency Response Officer',
  dpo: 'Data Protection Officer',
  system: 'SecuredPD (automated)',
}

export function uid(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}
export function nowIso() {
  return new Date().toISOString()
}
