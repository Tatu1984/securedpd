import { EventEmitter } from 'events'
import { useStore, setRequestContext, type RequestContext, type DeltaRow, type StatePayload } from '../data/store'
import { getAction } from '../data/action'
import { ValidationError, PermissionError } from '../data/errors'
import type { AuditRecord, DBState, Persona, Role } from '../data/types'
import { buildSeed } from '../data/seed'
import { installCampusPlans } from '../data/floorplans'
import { checkAction } from './policy'
import { buildMatrixDefaults } from '../data/seed'
import { ensureSchema, loadAll, seedAll, persist, loadSince, dbVersion, directUrl, COLLECTIONS, AUDIT_WINDOW, type Loaded } from './db'
import { Client } from 'pg'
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
  startListener()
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
 * Several servers may share a database: only the leader runs them (see startListener). SPD_JOBS=off disables them.
 */
function startScheduler() {
  if ((process.env.SPD_JOBS ?? '').toLowerCase() === 'off') return
  // Several servers may share the database: only the leader (advisory lock, see startListener) runs the jobs.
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
  global.__spdJobTick = () => { void tryLead().then((lead) => { if (lead) { tick(); biometrics(); anchor() } }) }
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
  if (!(await persist(delta.rows, delta.removed, delta.audit, newVer, mem.version))) return // another server upgraded first
  delta.commit()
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
  // Bookkeeping (row order, row versions, tombstones) is applied only by commit(), after the write succeeded:
  // when another server wrote first, the attempt is thrown away and nothing here may have changed.
  const newOrd: { k: string; id: string; ord: number }[] = []
  const minOf = new Map<string, number>()
  for (const k of COLLECTIONS) {
    if (before[k] === after[k]) continue
    const prev = new Map((before[k] as { id: string }[]).map((r) => [r.id, r]))
    const o = l.ord.get(k) ?? { min: 0, ids: new Map() }
    let min = o.min
    for (const r of after[k] as { id: string }[]) {
      if (prev.get(r.id) === r) { prev.delete(r.id); continue }
      let ord = o.ids.get(r.id)
      if (ord === undefined) { min -= 1; ord = min; newOrd.push({ k, id: r.id, ord }) }
      rows.push({ collection: k, id: r.id, ord, data: r })
      prev.delete(r.id)
    }
    minOf.set(k, min)
    for (const id of prev.keys()) removed.push({ collection: k, id })
  }
  if (before.settings !== after.settings) rows.push({ collection: '__meta', id: 'settings', ord: 0, data: after.settings })
  const lastSeq = before.audit.length ? before.audit[before.audit.length - 1].seq : 0
  const audit: AuditRecord[] = after.audit.filter((a) => a.seq > lastSeq)
  const commit = () => {
    for (const [k, min] of minOf) { const o = l.ord.get(k) ?? { min: 0, ids: new Map() }; o.min = Math.min(o.min, min); l.ord.set(k, o) }
    for (const n of newOrd) l.ord.get(n.k)!.ids.set(n.id, n.ord)
    for (const r of removed) l.ord.get(r.collection)?.ids.delete(r.id)
    for (const r of rows) l.rowVer.set(`${r.collection}/${r.id}`, newVer)
    for (const a of audit) l.auditVer.set(a.seq, newVer)
    for (const r of removed) mem.tombstones.push({ ...r, ver: newVer })
  }
  return { rows, removed, audit, commit }
}

/**
 * Applies what other SecuredPD servers wrote since this one's version (several servers may share a database).
 * Runs inside serial(). Returns true when anything changed.
 */
async function catchUp(): Promise<boolean> {
  const l = mem.loaded
  if (!l) return false
  const d0 = useStore.getState().db as DBState
  const lastSeq = d0.audit.length ? d0.audit[d0.audit.length - 1].seq : 0
  const ch = await loadSince(mem.version, lastSeq)
  if (ch.version <= mem.version && !ch.audit.length) return false
  const next = { ...d0 } as DBState
  const touched = new Set<string>()
  const byColl = new Map<string, Map<string, unknown>>()
  const coll = (k: string) => {
    if (!byColl.has(k)) byColl.set(k, new Map(((next as unknown as Record<string, { id: string }[]>)[k] ?? []).map((r) => [r.id, r])))
    return byColl.get(k)!
  }
  for (const r of ch.rows) {
    if (r.collection === '__meta') {
      if (r.id === 'settings') next.settings = r.data as DBState['settings']
      l.rowVer.set(`__meta/${r.id}`, r.ver)
      continue
    }
    coll(r.collection).set(r.id, r.data)
    touched.add(r.collection)
    const o = l.ord.get(r.collection) ?? { min: 0, ids: new Map() }
    o.ids.set(r.id, r.ord); o.min = Math.min(o.min, r.ord); l.ord.set(r.collection, o)
    l.rowVer.set(`${r.collection}/${r.id}`, r.ver)
  }
  for (const t of ch.tombstones) {
    // A record deleted and then written again later keeps its newer row.
    if ((l.rowVer.get(`${t.collection}/${t.id}`) ?? 0) > t.ver) continue
    coll(t.collection).delete(t.id)
    touched.add(t.collection)
    l.ord.get(t.collection)?.ids.delete(t.id)
    mem.tombstones.push(t)
  }
  for (const k of touched) {
    const o = l.ord.get(k)
    ;(next as unknown as Record<string, unknown[]>)[k] = [...coll(k).values()].sort((a, b) => (o?.ids.get((a as { id: string }).id) ?? 0) - (o?.ids.get((b as { id: string }).id) ?? 0))
  }
  if (ch.audit.length) {
    next.audit = [...d0.audit, ...ch.audit.map((a) => a.data)]
    for (const a of ch.audit) l.auditVer.set(a.seq, a.ver)
  }
  useStore.setState({ db: next })
  mem.version = Math.max(mem.version, ch.version)
  announce(mem.version)
  trimAudit()
  return true
}

declare global {
  // eslint-disable-next-line no-var
  var __spdListener: { client: Client | null; leader: boolean; started: boolean; poll: ReturnType<typeof setInterval> | null } | undefined
}
const listener = (global.__spdListener ??= { client: null, leader: false, started: false, poll: null })
/** This server runs the scheduler (one leader per database, by a Postgres advisory lock). */
export const isLeader = () => listener.leader

/**
 * Follows writes from other servers on the same database: LISTEN spd_version on a direct connection, with a
 * 3-second version poll as the fallback. The same connection holds the scheduler's advisory lock, so exactly one
 * server runs scheduled jobs; if it goes away, its lock is released and another takes over within 30 seconds.
 */
function startListener() {
  if (listener.started) return
  listener.started = true
  const follow = () => { void serial(async () => { if (mem.loaded) await catchUp() }).catch((e) => console.error('[securedpd] catch-up failed', e)) }
  const connect = async () => {
    try {
      const raw = new URL(directUrl())
      const ssl = raw.searchParams.get('sslmode') !== 'disable' && !/^(localhost|127\.)/.test(raw.hostname)
      raw.searchParams.delete('sslmode'); raw.searchParams.delete('channel_binding')
      const c = new Client({ connectionString: raw.toString(), ssl: ssl ? { rejectUnauthorized: true } : undefined, keepAlive: true })
      c.on('notification', (n) => { if (Number(n.payload) > mem.version) follow() })
      c.on('error', (e) => { console.error('[securedpd] change listener lost:', e.message); listener.client = null; listener.leader = false; setTimeout(connect, 5000) })
      c.on('end', () => { if (listener.client === c) { listener.client = null; listener.leader = false; setTimeout(connect, 5000) } })
      await c.connect()
      await c.query('LISTEN spd_version')
      listener.client = c
      follow() // anything written while not listening
    } catch (e) {
      console.error('[securedpd] change listener unavailable, polling instead:', (e as Error).message)
      setTimeout(connect, 30_000)
    }
  }
  void connect()
  // Fallback and safety net: compare versions every 3 s (one tiny query).
  listener.poll = setInterval(() => {
    if (listener.client) return
    dbVersion().then((v) => { if (v > mem.version) follow() }).catch(() => {})
  }, 3000)
}

async function tryLead(): Promise<boolean> {
  if ((process.env.SPD_JOBS ?? '').toLowerCase() === 'off') return false
  if (listener.leader) return true
  const c = listener.client
  if (!c) return false
  try {
    const r = await c.query(`SELECT pg_try_advisory_lock(hashtext('securedpd-scheduler')) AS ok`)
    listener.leader = !!r.rows[0].ok
    if (listener.leader) console.log('[securedpd] this server runs the scheduler')
  } catch { listener.leader = false }
  return listener.leader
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
    // Optimistic concurrency: if another server on this database wrote first, catch up and run the action again
    // against the fresh state (its permission checks and decisions included).
    let result: unknown
    let delta: ReturnType<typeof computeDelta> = { rows: [], removed: [], audit: [], commit: () => {} }
    let before = snapshot()
    for (let attempt = 1; ; attempt++) {
      before = snapshot()
      setRequestContext(ctx)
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
      delta = computeDelta(before, after, newVer)
      if (!delta.rows.length && !delta.removed.length && !delta.audit.length) break
      let written: boolean
      try {
        written = await persist(delta.rows, delta.removed, delta.audit, newVer, mem.version)
      } catch (e) {
        useStore.setState({ db: before })
        mem.loaded = null // reload from the database on next request
        throw e
      }
      if (written) {
        delta.commit()
        mem.version = newVer
        announce(newVer)
        trimAudit()
        // Off-screen alerts (SMS, email, push) for new notifications and approved visits. Simulated background
        // activity stays in-app only, so the outbox shows real events.
        if (!ctx.personaId.startsWith('system:simulation')) {
          const msgs = planMessages(before, after)
          if (msgs.length) void dispatch(msgs).catch((err) => console.error('[securedpd] notifier', err))
        }
        break
      }
      useStore.setState({ db: before })
      await catchUp()
      if (attempt >= 12) throw new ValidationError('The system is busy: please try again')
      // Another server keeps winning the race: a short random pause spreads the retries out.
      if (attempt >= 2) await new Promise((r) => setTimeout(r, Math.random() * 40 * attempt))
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
