import { useStore, setRequestContext, type RequestContext, type DeltaRow, type StatePayload } from '../data/store'
import { getAction } from '../data/action'
import { ValidationError, PermissionError } from '../data/errors'
import type { AuditRecord, DBState, Persona, Role } from '../data/types'
import { buildSeed } from '../data/seed'
import { installCampusPlans } from '../data/floorplans'
import { ensureSchema, loadAll, seedAll, persist, COLLECTIONS, type Loaded } from './db'
// Register every action (side-effect imports).
import '../services/people'
import '../services/access'
import '../services/vehicles'
import '../services/incidents'
import '../services/ops'
import '../services/audit-admin'
import '../services/misc'
import '../services/floorplans'
import '../sim/engine'

type Mem = { loaded: Loaded | null; version: number; tombstones: { collection: string; id: string; ver: number }[]; queue: Promise<unknown> }
declare global {
  // eslint-disable-next-line no-var
  var __spdMem: Mem | undefined
}
const mem: Mem = (global.__spdMem ??= { loaded: null, version: 0, tombstones: [], queue: Promise.resolve() })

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
}

/** One-time data upgrades for databases seeded by an older build. */
async function upgrade() {
  const before = snapshot()
  if (before.floorPlans.length) return
  // Floor plans arrived after the first seed: draw the campus and place zones, doors, cameras and people on it.
  const placed = installCampusPlans(before, new Date().toISOString())
  const after = { ...before, ...placed }
  const newVer = mem.version + 1
  const delta = computeDelta(before, after, newVer)
  await persist(delta.rows, delta.removed, delta.audit, newVer)
  useStore.setState({ db: after })
  mem.version = newVer
  console.log(`[securedpd] installed ${placed.floorPlans.length} floor plans (v${newVer})`)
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

// ---------- authorisation ----------
const ADMIN: Role[] = ['super_admin', 'institution_admin', 'cso']
const ACTION_ROLES: Record<string, Role[]> = {
  'ops.updateSettings': [...ADMIN, 'dpo'],
  'ops.createApiKey': ADMIN,
  'ops.revokeApiKey': ADMIN,
  'people.deleteEmployee': ADMIN,
  'people.setEmployeeStatus': [...ADMIN, 'security_supervisor'],
  'people.createDepartment': ADMIN,
  'people.deleteDepartment': ADMIN,
  'access.createRule': [...ADMIN, 'department_head'],
  'access.lockdownZone': [...ADMIN, 'security_supervisor'],
  'ops.startEmergency': [...ADMIN, 'emergency_officer', 'security_supervisor'],
  'ops.closeEmergency': [...ADMIN, 'emergency_officer', 'security_supervisor'],
  'audit.addIpRule': ADMIN,
  'audit.removeIpRule': ADMIN,
  'audit.decideBreakGlass': ['cso'],
  'plans.create': ADMIN,
  'plans.update': ADMIN,
  'plans.delete': ADMIN,
  'plans.saveLayout': ADMIN,
}
// Actions the employee app / workstation simulator may perform as an employee (x-spd-app-user).
const APP_ACTIONS = new Set(['people.bindDevice', 'people.markDeviceLost', 'access.tap', 'access.submitAccessRequest', 'access.cancelAccessRequest', 'ops.registerVisit', 'ops.approveVisit', 'ops.approveChallenge', 'ops.denyChallenge', 'ops.createChallenge', 'ops.passwordSignIn', 'ops.lockWorkstation', 'vehicles.manualDecision', 'incidents.raiseIncident', 'audit.log', 'notifications.markRead'])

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
  const audit: AuditRecord[] = after.audit.slice(before.audit.length)
  for (const r of rows) l.rowVer.set(`${r.collection}/${r.id}`, newVer)
  for (const a of audit) l.auditVer.set(a.seq, newVer)
  for (const r of removed) mem.tombstones.push({ ...r, ver: newVer })
  return { rows, removed, audit }
}

export function personaOf(id: string): Persona | undefined {
  return useStore.getState().personas.find((p) => p.id === id)
}

export async function execute(name: string, args: unknown[], ctx: RequestContext): Promise<ExecResult> {
  return serial(async () => {
    await ensureLoaded()
    const impl = getAction(name)
    if (!impl) throw new ValidationError(`Unknown action ${name}`)
    if (ctx.appUserId && !APP_ACTIONS.has(name)) throw new PermissionError('This action is not available in the employee app')
    if (!ctx.appUserId) {
      const role = personaOf(ctx.personaId)?.role
      const allowed = ACTION_ROLES[name]
      if (allowed && role && !allowed.includes(role)) throw new PermissionError('Your role is not allowed to do this')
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
