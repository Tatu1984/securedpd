import { EventEmitter } from 'events'
import { useStore, setRequestContext, type RequestContext, type DeltaRow, type StatePayload } from '../data/store'
import { getAction } from '../data/action'
import { ValidationError, PermissionError } from '../data/errors'
import type { AuditRecord, DBState, Persona, Role } from '../data/types'
import { buildSeed } from '../data/seed'
import { installCampusPlans } from '../data/floorplans'
import { checkAction } from './policy'
import { buildMatrixDefaults } from '../data/seed'
import { ensureSchema, loadAll, seedAll, persist, COLLECTIONS, AUDIT_WINDOW, type Loaded } from './db'
import { planMessages, dispatch } from './notifier'
// Register every action (side-effect imports).
import '../services/people'
import '../services/access'
import '../services/vehicles'
import '../services/incidents'
import '../services/ops'
import '../services/audit-admin'
import '../services/misc'
import '../services/floorplans'
import '../services/jobs'
import '../services/ingest'
import '../sim/engine'

type Mem = { loaded: Loaded | null; version: number; tombstones: { collection: string; id: string; ver: number }[]; queue: Promise<unknown> }
declare global {
  // eslint-disable-next-line no-var
  var __spdMem: Mem | undefined
}
const mem: Mem = (global.__spdMem ??= { loaded: null, version: 0, tombstones: [], queue: Promise.resolve() })

declare global {
  // eslint-disable-next-line no-var
  var __spdBus: EventEmitter | undefined
}
/** Announces each new state version, so live streams can push the change at once. */
export const changes: EventEmitter = (global.__spdBus ??= Object.assign(new EventEmitter(), {}).setMaxListeners(2000))
const announce = (v: number) => changes.emit('version', v)

/** Serialise all state access: one action at a time against the authoritative state. */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = mem.queue.then(fn, fn)
  mem.queue = run.catch(() => {})
  return run
}

async function ensureLoaded() {
  // After a hot reload the store module can be fresh while this cache survives: reload from Postgres.
  if (mem.loaded && !useStore.getState().db) mem.loaded = null
  if (mem.loaded) return
  await ensureSchema()
  let l = await loadAll()
  if (!l) {
    const { db, personas } = buildSeed()
    await seedAll(db, personas)
    l = await loadAll()
  }
  mem.loaded = l!
  mem.version = l!.version
  mem.tombstones = []
  useStore.setState({ db: l!.db, personas: l!.personas, hydrated: true })
  await upgrade()
  startScheduler()
}

declare global {
  // eslint-disable-next-line no-var
  var __spdJobs: ReturnType<typeof setInterval> | undefined
  // eslint-disable-next-line no-var
  var __spdJobTick: (() => void) | undefined
}
/**
 * Scheduled jobs every 30 s in this server process (expiries, escalation, idle sessions, retention, reports).
 * One process owns the state: run one SecuredPD server per database. SPD_JOBS=off disables the scheduler.
 */
function startScheduler() {
  if ((process.env.SPD_JOBS ?? '').toLowerCase() === 'off') return
  const ctx: RequestContext = { personaId: 'system:scheduler', ip: '127.0.0.1', geo: { city: 'Server', country: '—' }, deviceLabel: 'SecuredPD server', deviceId: 'server' }
  const tick = () => execute('jobs.run', [], ctx, { internal: true }).then(({ result }) => {
    const r = result as Record<string, unknown>
    const did = Object.entries(r).filter(([, v]) => (typeof v === 'number' ? v > 0 : v && typeof v === 'object' && Object.values(v).some((x) => Number(x) > 0)))
    if (did.length) console.log('[securedpd] jobs:', JSON.stringify(Object.fromEntries(did)))
  }).catch((e) => console.error('[securedpd] jobs failed', e))
  // Biometric housekeeping outside the shared state: templates of people with no enrolled references (deleted
  // biometrics, retention purge) are removed, and review crops older than their retention are deleted.
  const biometrics = async () => {
    try {
      const { allTemplates, deleteStaleTemplates, purgeCaptures } = await import('./biometrics')
      if (!process.env.SPD_BIOMETRIC_KEY) return
      const d = useStore.getState().db as DBState
      const enrolled = new Set(d.employees.filter((e) => e.faceRefs > 0 && !e.deletedAt).map((e) => e.id))
      for (const id of new Set((await allTemplates()).map((t) => t.employeeId))) if (!enrolled.has(id)) await deleteStaleTemplates(id)
      const days = d.settings.retention.find((r) => r.category === 'Gate captures')?.days ?? 30
      await purgeCaptures(days)
    } catch (e) {
      console.error('[securedpd] biometric housekeeping failed', e)
    }
  }
  // The timer is created once per process but always calls the newest copy of this code: after a hot reload in
  // development, an old copy must never keep writing with its own (stale) state.
  // Signed audit anchors: the chain head is signed every 5 minutes (when it moved), with a key kept outside the
  // database (server/anchors.ts).
  let lastAnchor = 0
  const anchor = async () => {
    if (Date.now() - lastAnchor < 5 * 60_000) return
    lastAnchor = Date.now()
    try {
      const { anchorHead } = await import('./anchors')
      await anchorHead()
    } catch (e) {
      console.error('[securedpd] audit anchor failed', e)
    }
  }
  global.__spdJobTick = () => { tick(); biometrics(); anchor() }
  if (global.__spdJobs) return
  global.__spdJobs = setInterval(() => global.__spdJobTick?.(), 30_000)
  setTimeout(() => global.__spdJobTick?.(), 2_000)
}

/** One-time data upgrades for databases seeded by an older build. Each step is idempotent. */
async function upgrade() {
  const before = snapshot()
  let after = before
  const notes: string[] = []
  if (!after.floorPlans.length) {
    // Floor plans arrived after the first seed: draw the campus and place zones, doors, cameras and people on it.
    after = { ...after, ...installCampusPlans(after, new Date().toISOString()) }
    notes.push('floor plans')
  }
  // New role-matrix modules (server-enforced permissions): add any that are missing, with their defaults.
  const defaults = buildMatrixDefaults()
  const missing = Object.keys(defaults).filter((m) => !after.settings.roleMatrix[m])
  if (missing.length) {
    after = { ...after, settings: { ...after.settings, roleMatrix: { ...after.settings.roleMatrix, ...Object.fromEntries(missing.map((m) => [m, defaults[m]])) } } }
    notes.push(`role modules: ${missing.join(', ')}`)
  }
  // The allowlist is enforced now: keep this computer allowed so a local demo cannot lock itself out.
  if (!after.ipRules.some((r) => r.cidr === '127.0.0.0/8')) {
    const now = new Date().toISOString()
    after = { ...after, ipRules: [...after.ipRules, { id: 'ip-loopback', createdAt: now, updatedAt: now, cidr: '127.0.0.0/8', label: 'This computer (local demo)', addedBy: 'SecuredPD upgrade' }] }
    notes.push('loopback allowlist rule')
  }
  // Face crops kept for gate reviews have their own retention.
  if (!after.settings.retention.some((r) => r.category === 'Gate captures')) {
    after = { ...after, settings: { ...after.settings, retention: [...after.settings.retention, { category: 'Gate captures', days: 30, legalHold: false }] } }
    notes.push('retention category Gate captures')
  }
  if (after === before) return
  const newVer = mem.version + 1
  const delta = computeDelta(before, after, newVer)
  await persist(delta.rows, delta.removed, delta.audit, newVer)
  useStore.setState({ db: after })
  mem.version = newVer
  announce(newVer)
  console.log(`[securedpd] upgraded data (v${newVer}): ${notes.join('; ')}`)
}

export async function reseed() {
  return serial(async () => {
    await ensureSchema()
    const { db, personas } = buildSeed()
    await seedAll(db, personas)
    mem.loaded = null
    await ensureLoaded()
    return true
  })
}

// ---------- authorisation: console callers follow the role matrix (policy.ts) ----------
// What a bound phone may do, and only as its own employee. The employee comes from the phone's signed
// device token, never from the request. Each rule checks that the arguments refer to that employee.
type AppRule = (args: unknown[], uid: string, d: DBState) => boolean
const self = (v: unknown, uid: string) => v === uid
const APP_RULES: Record<string, AppRule> = {
  'access.tap': (a, u) => self(a[0], u),
  'access.submitAccessRequest': (a, u) => self((a[0] as { personId?: string })?.personId, u),
  'access.cancelAccessRequest': (a, u, d) => d.accessRequests.some((r) => r.id === a[0] && r.personId === u),
  'ops.registerVisit': (a, u) => self((a[0] as { hostId?: string })?.hostId, u),
  'ops.approveVisit': (a, u, d) => d.visits.some((v) => v.id === a[0] && v.hostId === u),
  'ops.approveChallenge': (a, u, d) => self(a[1], u) && d.challenges.some((c) => c.id === a[0] && (!c.targetId || c.targetId === u)),
  'ops.denyChallenge': (a, u, d) => d.challenges.some((c) => c.id === a[0] && (!c.targetId || c.targetId === u)),
  'people.markDeviceLost': (a, u, d) => d.devices.some((x) => x.id === a[0] && x.userId === u),
  'vehicles.manualDecision': (_a, u, d) => ['security_officer', 'security_supervisor', 'cso'].includes(d.employees.find((e) => e.id === u)?.role ?? ''),
  'incidents.raiseIncident': () => true,
  'audit.log': () => true,
  'notifications.markRead': () => true,
}

export interface ExecResult { result: unknown; payload: StatePayload }

function snapshot(): DBState {
  return { ...(useStore.getState().db as DBState) }
}

function computeDelta(before: DBState, after: DBState, newVer: number) {
  const l = mem.loaded!
  const rows: { collection: string; id: string; ord: number; data: unknown }[] = []
  const removed: { collection: string; id: string }[] = []
  for (const k of COLLECTIONS) {
    if (before[k] === after[k]) continue
    const prev = new Map((before[k] as { id: string }[]).map((r) => [r.id, r]))
    const o = l.ord.get(k) ?? { min: 0, ids: new Map() }
    l.ord.set(k, o)
    for (const r of after[k] as { id: string }[]) {
      if (prev.get(r.id) === r) { prev.delete(r.id); continue }
      let ord = o.ids.get(r.id)
      if (ord === undefined) { o.min -= 1; ord = o.min; o.ids.set(r.id, ord) }
      rows.push({ collection: k, id: r.id, ord, data: r })
      prev.delete(r.id)
    }
    for (const id of prev.keys()) { removed.push({ collection: k, id }); o.ids.delete(id) }
  }
  if (before.settings !== after.settings) rows.push({ collection: '__meta', id: 'settings', ord: 0, data: after.settings })
  const lastSeq = before.audit.length ? before.audit[before.audit.length - 1].seq : 0
  const audit: AuditRecord[] = after.audit.filter((a) => a.seq > lastSeq)
  for (const r of rows) l.rowVer.set(`${r.collection}/${r.id}`, newVer)
  for (const a of audit) l.auditVer.set(a.seq, newVer)
  for (const r of removed) mem.tombstones.push({ ...r, ver: newVer })
  return { rows, removed, audit }
}

/** A signed-in principal: a demo persona (p-…) or any employee (emp:<id>) who signed in with their phone. */
export function personaOf(id: string): Persona | undefined {
  const s = useStore.getState()
  const p = s.personas.find((x) => x.id === id)
  if (p) return p
  if (id.startsWith('system')) return { id, employeeId: '', name: id === 'system' ? 'SecuredPD system' : `SecuredPD · ${id.slice(7)}`, role: 'system', title: 'Automated', ip: '', geo: { city: '', country: '' }, device: { id: '', label: '' }, site: 'HQ Campus' }
  if (!id.startsWith('emp:') || !s.db) return undefined
  const e = s.db.employees.find((x) => x.id === id.slice(4) && !x.deletedAt)
  if (!e) return undefined
  return { id, employeeId: e.id, name: e.name, role: e.role, title: e.designation, ip: '', geo: { city: '', country: '' }, device: { id: '', label: '' }, site: e.site }
}

/** Runs an action. `internal` is for the server's own steps (sign-in, binding, jobs), which are checked by their endpoint. */
export async function execute(name: string, args: unknown[], ctx: RequestContext, opts: { internal?: boolean } = {}): Promise<ExecResult> {
  return serial(async () => {
    await ensureLoaded()
    const impl = getAction(name)
    if (!impl) throw new ValidationError(`Unknown action ${name}`)
    if (!opts.internal) {
      if (ctx.appUserId) {
        const rule = APP_RULES[name]
        if (!rule) throw new PermissionError('This action is not available in the employee app')
        if (!rule(args, ctx.appUserId, useStore.getState().db as DBState)) throw new PermissionError('The app can only do this for your own account')
      } else {
        const who = personaOf(ctx.personaId)
        if (!who) throw new PermissionError('Your account is no longer active')
        const why = checkAction(name, args, useStore.getState().db as DBState, who)
        if (why) throw new PermissionError(why)
      }
    }
    const before = snapshot()
    setRequestContext(ctx)
    let result: unknown
    try {
      result = await impl(...args)
    } catch (e) {
      useStore.setState({ db: before })
      throw e
    } finally {
      setRequestContext(null)
    }
    const after = useStore.getState().db as DBState
    const newVer = mem.version + 1
    const delta = computeDelta(before, after, newVer)
    if (delta.rows.length || delta.removed.length || delta.audit.length) {
      try {
        await persist(delta.rows, delta.removed, delta.audit, newVer)
        mem.version = newVer
        announce(newVer)
        trimAudit()
        // Off-screen alerts (SMS, email, push) for new notifications and approved visits. Simulated background
        // activity stays in-app only, so the outbox shows real events.
        if (!ctx.personaId.startsWith('system:simulation')) {
          const msgs = planMessages(before, after)
          if (msgs.length) void dispatch(msgs).catch((err) => console.error('[securedpd] notifier', err))
        }
      } catch (e) {
        useStore.setState({ db: before })
        mem.loaded = null // reload from the database on next request
        throw e
      }
    }
    const payload: StatePayload = {
      version: mem.version,
      rows: [...delta.rows.map((r): DeltaRow => ({ collection: r.collection, id: r.id, data: r.data })), ...delta.removed.map((r): DeltaRow => ({ ...r, data: null, removed: true }))],
      audit: delta.audit,
    }
    return { result, payload }
  })
}

/** Keeps only the newest AUDIT_WINDOW records in memory (they are all in Postgres already). */
function trimAudit() {
  const d = useStore.getState().db as DBState
  if (d.audit.length <= AUDIT_WINDOW + 250) return
  const drop = d.audit.slice(0, d.audit.length - AUDIT_WINDOW)
  for (const a of drop) mem.loaded?.auditVer.delete(a.seq)
  useStore.setState({ db: { ...d, audit: d.audit.slice(-AUDIT_WINDOW) } })
}

export async function stateSince(since: number): Promise<StatePayload> {
  return serial(async () => {
    await ensureLoaded()
    const s = useStore.getState()
    const d = s.db as DBState
    if (!since || since > mem.version) return { version: mem.version, full: true, db: d, personas: s.personas }
    if (since === mem.version) return { version: mem.version }
    const l = mem.loaded!
    const rows: DeltaRow[] = []
    for (const k of COLLECTIONS) for (const r of d[k] as { id: string }[]) if ((l.rowVer.get(`${k}/${r.id}`) ?? 0) > since) rows.push({ collection: k, id: r.id, data: r })
    if ((l.rowVer.get('__meta/settings') ?? 0) > since) rows.push({ collection: '__meta', id: 'settings', data: d.settings })
    for (const t of mem.tombstones) if (t.ver > since) rows.push({ collection: t.collection, id: t.id, data: null, removed: true })
    const audit = d.audit.filter((a) => (l.auditVer.get(a.seq) ?? 0) > since)
    return { version: mem.version, rows, audit }
  })
}

export async function readState<T>(fn: (d: DBState, personas: Persona[]) => T): Promise<T> {
  return serial(async () => {
    await ensureLoaded()
    const s = useStore.getState()
    return fn(s.db as DBState, s.personas)
  })
}
