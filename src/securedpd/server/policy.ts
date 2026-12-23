// Who may do what, and who may see what — enforced on the server from the role matrix in Settings.
// Every action is mapped to a module of the matrix. Unmapped actions are refused (fail closed).
import type { DBState, Persona, Role, Employee, AuditRecord } from '../data/types'
import type { DeltaRow, StatePayload } from '../data/store'

export type Level = 'none' | 'self' | 'scoped' | 'read' | 'full'
const RANK: Record<Level, number> = { none: 0, self: 1, scoped: 2, read: 3, full: 4 }

type Check = (args: unknown[], d: DBState, me: Persona) => boolean
interface Rule {
  /** Modules of the role matrix; the best level among them counts. */
  modules: string[]
  /** Level needed (default full). */
  level?: 'read' | 'full'
  /** With `scoped` access: allowed when the target is in the caller's department. */
  scope?: Check
  /** Allowed for anyone when the target is the caller's own record. */
  self?: Check
}
type Policy = Rule | 'any' | 'system'

// ---------- targets ----------
const deptOf = (d: DBState, employeeId: unknown) => d.employees.find((e) => e.id === employeeId)?.departmentId
const myDept = (d: DBState, me: Persona) => deptOf(d, me.employeeId)
const sameDept = (d: DBState, me: Persona, employeeId: unknown) => !!employeeId && deptOf(d, employeeId) === myDept(d, me)
const sessionUser = (d: DBState, id: unknown) => d.sessions.find((s) => s.id === id)?.userId
const deviceUser = (d: DBState, id: unknown) => d.devices.find((x) => x.id === id)?.userId

const EMP = 'Employees & devices', ZONES = 'Zones & rules', TEMP = 'Approve temporary access', LIVE = 'Live monitoring', GATE = 'Manual gate decisions'
const INC = 'Incidents', EVID = 'Footage & evidence', VIS = 'Visitors', EMG = 'Emergency initiation', AUD = 'Audit trail & activity', RESTORE = 'Restore deleted records'
const NET = 'IP allowlist / break-glass', RET = 'Retention policies', VEH = 'Vehicles & parking', CAMS = 'Cameras & workstations', SET = 'Settings & integrations', REP = 'Reports'

const emp = (scopeArg = 0): Rule => ({ modules: [EMP], scope: (a, d, me) => sameDept(d, me, a[scopeArg]) })
const full = (...modules: string[]): Rule => ({ modules })

export const ACTION_POLICY: Record<string, Policy> = {
  // people
  'people.createEmployee': full(EMP), 'people.updateEmployee': emp(), 'people.setEmployeeStatus': emp(), 'people.deleteEmployee': full(EMP), 'people.restoreEmployee': full(EMP),
  'people.moveEmployees': full(EMP), 'people.enrolBiometrics': full(EMP), 'people.deleteBiometrics': full(EMP), 'people.requestReEnrol': emp(), 'people.resolveException': full(EMP),
  'people.createDepartment': full(EMP), 'people.updateDepartment': full(EMP), 'people.deleteDepartment': full(EMP), 'people.issueBindingCode': full(EMP),
  'people.approveDevice': full(EMP), 'people.reactivateDevice': full(EMP), 'people.revokeAllDevices': emp(),
  'people.revokeDevice': { modules: [EMP], scope: (a, d, me) => sameDept(d, me, deviceUser(d, a[0])), self: (a, d, me) => deviceUser(d, a[0]) === me.employeeId },
  'people.markDeviceLost': { modules: [EMP], scope: (a, d, me) => sameDept(d, me, deviceUser(d, a[0])), self: (a, d, me) => deviceUser(d, a[0]) === me.employeeId },
  'people.endSession': { modules: [EMP, AUD], scope: (a, d, me) => sameDept(d, me, sessionUser(d, a[0])), self: (a, d, me) => sessionUser(d, a[0]) === me.employeeId },
  'people.endAllSessions': { modules: [EMP, AUD], scope: (a, d, me) => sameDept(d, me, a[0]), self: (a, _d, me) => a[0] === me.employeeId },
  'people.bindDevice': 'system', 'people.biometricRefused': 'system',
  // zones, rules, schedules, plans
  ...Object.fromEntries(['createZone', 'updateZone', 'deleteZone', 'createRule', 'updateRule', 'deleteRule', 'setRuleEnabled', 'approveRule', 'createSchedule', 'updateSchedule', 'deleteSchedule', 'createHoliday', 'deleteHoliday', 'createAccessPoint', 'deleteAccessPoint', 'revokeGrant'].map((n) => [`access.${n}`, full(ZONES)])),
  'plans.create': full(ZONES), 'plans.update': full(ZONES), 'plans.delete': full(ZONES), 'plans.saveLayout': full(ZONES),
  'access.decideAccessRequest': { modules: [TEMP], scope: (a, d, me) => sameDept(d, me, d.accessRequests.find((r) => r.id === a[0])?.personId) },
  'access.submitAccessRequest': { modules: [TEMP, ZONES], self: (a, _d, me) => (a[0] as { personId?: string })?.personId === me.employeeId },
  'access.cancelAccessRequest': { modules: [TEMP, ZONES], self: (a, d, me) => d.accessRequests.some((r) => r.id === a[0] && r.personId === me.employeeId) },
  // live control
  'access.lockdownZone': full(LIVE), 'access.setAccessPointMode': full(LIVE), 'access.pulseOpen': full(LIVE), 'ops.overrideDoor': full(LIVE), 'access.tap': full(LIVE), 'ops.reportVisitorViolation': full(LIVE),
  // cameras and workstations
  ...Object.fromEntries(['createCamera', 'updateCamera', 'deleteCamera', 'rebootCamera', 'setCameraEnabled', 'setRecording', 'createWorkstation', 'deleteWorkstation', 'setWorkstationPolicy', 'approveChallenge', 'denyChallenge'].map((n) => [`ops.${n}`, full(CAMS)])),
  'digital.updateWorkstation': full(CAMS),
  // The workstation simulator plays the workstation agent (phase 4 gives agents their own keys).
  'ops.createChallenge': 'any', 'ops.passwordSignIn': 'any', 'ops.lockWorkstation': 'any',
  // vehicles
  'vehicles.manualDecision': full(GATE), 'vehicles.markExit': full(GATE, VEH), 'vehicles.recordGateRead': 'system',
  ...Object.fromEntries(['createVehicle', 'updateVehicle', 'deleteVehicle', 'restoreVehicle', 'setVehicleStatus', 'createParkingArea', 'addBays', 'setBayStatus'].map((n) => [`vehicles.${n}`, full(VEH)])),
  // incidents and evidence
  ...Object.fromEntries(['acknowledge', 'assign', 'comment', 'escalate', 'linkPerson', 'reopen', 'setIncidentStatus', 'setSeverity', 'raiseIncident', 'deleteIncident'].map((n) => [`incidents.${n}`, full(INC)])),
  'incidents.attachClip': full(EVID), 'incidents.newClip': full(EVID), 'ops.deleteClip': full(EVID), 'ops.setLegalHold': full(EVID, RET),
  // visitors
  ...Object.fromEntries(['registerVisit', 'updateVisit', 'cancelVisit', 'rejectVisit', 'checkIn', 'checkOut', 'extendVisit', 'sendPass', 'revokePass', 'deleteVisitor', 'updateVisitor', 'setWatchlist'].map((n) => [`ops.${n}`, full(VIS)])),
  'ops.approveVisit': { modules: [VIS], self: (a, d, me) => d.visits.some((v) => v.id === a[0] && v.hostId === me.employeeId) },
  // emergency
  'ops.startEmergency': full(EMG), 'ops.closeEmergency': full(EMG), 'ops.resendAlert': full(EMG), 'ops.markSafe': full(EMG, LIVE), 'ops.unmarkSafe': full(EMG, LIVE),
  // audit and accountability
  'audit.setRiskStatus': full(AUD), 'audit.verifyIntegrity': { modules: [AUD], level: 'read' },
  'audit.requestRestore': full(RESTORE), 'audit.decideRestore': full(RESTORE),
  'audit.addIpRule': full(NET), 'audit.updateIpRule': full(NET), 'audit.removeIpRule': full(NET), 'audit.revokeBreakGlass': full(NET), 'audit.decideBreakGlass': full(NET),
  'audit.requestBreakGlass': 'any', 'audit.log': 'any', 'audit.logSensitiveView': 'any', 'notifications.markRead': 'any',
  // settings, integrations, reports
  'ops.updateSettings': 'any', // checked by section below
  'ops.syncIntegration': full(SET), 'ops.testIntegration': full(SET), 'ops.createApiKey': full(SET), 'ops.revokeApiKey': full(SET),
  'ops.saveReportRun': { modules: [REP], level: 'read' }, 'ops.createSchedule': full(REP), 'ops.updateReportSchedule': full(REP), 'ops.deleteReportSchedule': full(REP),
  // server-only
  'sim.tick': 'system', 'sim.presence': 'system', 'sim.vehicle': 'system', 'sim.login': 'system', 'sim.scenario': 'system',
  'jobs.run': 'system', 'jobs.touchSession': 'system',
  'ingest.faceSighting': 'system', 'ingest.cameraHealth': 'system', 'ingest.cameraSnapshot': 'system', 'access.offlineTaps': 'system', 'ingest.hrmsUpsert': 'system', 'ingest.keyUsed': 'system', 'ingest.detection': 'system', 'ingest.videoArrived': 'system',
  'auth.login': 'system', 'auth.loginFailed': 'system', 'auth.logout': 'system', 'auth.phoneDecision': 'system', 'audit.tamperAttempt': 'system',
}

/** Settings sections and the module that governs each. */
const SETTINGS_MODULE: Record<string, string> = { retention: RET, roleMatrix: 'Manage tenants' }

export function levelOf(d: DBState, role: Role, modules: string[]): Level {
  let best: Level = 'none'
  for (const m of modules) {
    const l = (d.settings.roleMatrix[m]?.[role] ?? 'none') as Level
    if (RANK[l] > RANK[best]) best = l
  }
  return best
}

/** Returns null when allowed, otherwise the reason. */
export function checkAction(name: string, args: unknown[], d: DBState, me: Persona): string | null {
  const p = ACTION_POLICY[name]
  if (!p) return 'This action is not permitted'
  if (p === 'system') return me.role === 'system' ? null : 'This runs only on the server'
  if (me.role === 'system') return null
  if (p === 'any') {
    if (name === 'ops.updateSettings') {
      const mod = SETTINGS_MODULE[String(args[0])] ?? SET
      return RANK[levelOf(d, me.role, [mod])] >= RANK.full ? null : `Your role cannot change ${mod.toLowerCase()}`
    }
    return null
  }
  const lvl = levelOf(d, me.role, p.modules)
  if (RANK[lvl] >= RANK[p.level ?? 'full']) return null
  if (lvl === 'scoped' && p.scope?.(args, d, me)) return null
  if (p.self?.(args, d, me)) return null
  if (lvl === 'scoped') return 'Your role can do this only for your own department'
  return 'Your role is not allowed to do this'
}

// ---------- what each caller may see ----------
type CollectionKey = Exclude<keyof DBState, 'audit' | 'settings' | 'version'>
const EVERYONE = new Set<CollectionKey>(['departments', 'zones', 'accessPoints', 'rules', 'schedules', 'holidays', 'floorPlans'])
const VISIBLE: Partial<Record<CollectionKey, string[]>> = {
  devices: [EMP], sessions: [AUD, EMP], logins: [AUD, EMP], risks: [AUD],
  vehicles: [VEH, GATE, LIVE], vehicleSessions: [VEH, GATE, LIVE], parkingAreas: [VEH, GATE, LIVE],
  accessRequests: [TEMP, ZONES], cameras: [LIVE, EVID, CAMS], clips: [EVID, INC], incidents: [INC, LIVE],
  visitors: [VIS, LIVE, EMG], visits: [VIS, LIVE, EMG], presence: [LIVE, EMG], emergencies: [EMG, LIVE],
  workstations: [CAMS, AUD], challenges: [CAMS, AUD], restoreRequests: [RESTORE, AUD], ipRules: [NET], breakGlass: [NET],
  reportRuns: [REP], reportSchedules: [REP], apiKeys: [SET],
}
/** Records a caller sees even without module access: their own. */
const OWN: Partial<Record<CollectionKey, (r: Record<string, unknown>, uid: string) => boolean>> = {
  devices: (r, u) => r.userId === u, sessions: (r, u) => r.userId === u, logins: (r, u) => r.userId === u,
  accessRequests: (r, u) => r.personId === u, visits: (r, u) => r.hostId === u, breakGlass: (r, u) => r.requesterId === u,
  challenges: (r, u) => r.targetId === u || r.personId === u,
}

/** The employee directory every signed-in person may see: no phone numbers, biometrics or consent data. */
export function directoryEntry(e: Employee): Partial<Employee> {
  return { id: e.id, createdAt: e.createdAt, updatedAt: e.updatedAt, deletedAt: e.deletedAt, empId: e.empId, name: e.name, email: e.email, departmentId: e.departmentId, designation: e.designation, managerId: e.managerId, role: e.role, status: e.status, site: e.site, clearance: e.clearance, avatarHue: e.avatarHue, biometricStatus: e.biometricStatus, faceRefs: 0, livenessScore: 0, joinedAt: e.joinedAt, phone: '', consentAt: null }
}

export interface Viewer { role: Role; employeeId: string; device: boolean }

/** Decides, per collection, all / own records only / nothing. */
function access(d: DBState, v: Viewer, k: CollectionKey): 'all' | 'own' | 'none' {
  if (v.role === 'system') return 'all'
  if (v.device) {
    // The phone app: structure, its owner's own records, and the gate queue for officers.
    if (EVERYONE.has(k) || k === 'workstations') return 'all'
    if (k === 'vehicleSessions' || k === 'vehicles') return ['security_officer', 'security_supervisor', 'cso'].includes(v.role) ? 'all' : 'none'
    return OWN[k] ? 'own' : 'none'
  }
  if (EVERYONE.has(k)) return 'all'
  const mods = VISIBLE[k]
  if (!mods) return 'all'
  if (RANK[levelOf(d, v.role, mods)] >= RANK.self) return 'all'
  return OWN[k] ? 'own' : 'none'
}

function visibleRow(d: DBState, v: Viewer, k: CollectionKey, r: Record<string, unknown>, cache: Map<string, 'all' | 'own' | 'none'>) {
  let a = cache.get(k)
  if (!a) { a = access(d, v, k); cache.set(k, a) }
  if (a === 'all') return true
  if (a === 'own') return OWN[k]!(r, v.employeeId)
  return false
}

const fullEmployees = (d: DBState, v: Viewer) => !v.device && RANK[levelOf(d, v.role, [EMP])] >= RANK.scoped
const auditVisible = (d: DBState, v: Viewer) => !v.device && RANK[levelOf(d, v.role, [AUD])] >= RANK.read
const ownAudit = (a: AuditRecord, v: Viewer) => a.actor.id === v.employeeId

function notificationVisible(r: Record<string, unknown>, v: Viewer) {
  const to = r.forRoles as Role[] | 'all'
  return to === 'all' || (Array.isArray(to) && to.includes(v.role))
}

/** Filters a state payload (full or delta) down to what this caller may see. */
export function filterPayload(p: StatePayload, d: DBState, v: Viewer): StatePayload {
  if (v.role === 'system') return p
  const cache = new Map<string, 'all' | 'own' | 'none'>()
  const empFull = fullEmployees(d, v)
  const seesAudit = auditVisible(d, v)
  if (p.full && p.db) {
    const out = { ...p.db } as DBState
    for (const k of Object.keys(out) as (keyof DBState)[]) {
      if (k === 'audit' || k === 'settings' || k === 'version') continue
      const list = out[k] as unknown as Record<string, unknown>[]
      let next = list.filter((r) => (k === 'notifications' ? notificationVisible(r, v) : visibleRow(d, v, k as CollectionKey, r, cache)))
      if (k === 'employees' && !empFull) next = (list as unknown as Employee[]).map(directoryEntry) as unknown as Record<string, unknown>[]
      if (k === 'visitors' && v.device) {
        const mine = new Set(d.visits.filter((x) => x.hostId === v.employeeId).map((x) => x.visitorId))
        next = list.filter((r) => mine.has(r.id as string))
      }
      ;(out as unknown as Record<string, unknown>)[k] = next
    }
    out.audit = seesAudit ? out.audit : out.audit.filter((a) => ownAudit(a, v))
    return { ...p, db: out, personas: v.device ? [] : p.personas }
  }
  const rows: DeltaRow[] = []
  for (const r of p.rows ?? []) {
    if (r.collection === '__meta') { rows.push(r); continue }
    const k = r.collection as CollectionKey
    if (r.removed) { rows.push(r); continue }
    const rec = r.data as Record<string, unknown>
    if (k === 'notifications') { if (notificationVisible(rec, v)) rows.push(r); continue }
    if (k === 'employees') { rows.push(empFull ? r : { ...r, data: directoryEntry(rec as unknown as Employee) }); continue }
    if (k === 'visitors' && v.device) { if (d.visits.some((x) => x.hostId === v.employeeId && x.visitorId === rec.id)) rows.push(r); continue }
    if (visibleRow(d, v, k, rec, cache)) rows.push(r)
  }
  const audit = seesAudit ? p.audit : p.audit?.filter((a) => ownAudit(a, v))
  return { ...p, rows, audit }
}

/** Whether a role may watch live or recorded video. */
export function mayWatchCameras(d: DBState, role: Role) {
  return role === 'system' || RANK[levelOf(d, role, [LIVE, EVID, CAMS])] >= RANK.read
}

// ---------- IP allowlist ----------
const v4 = (s: string) => (/^\d{1,3}(\.\d{1,3}){3}$/.test(s) ? s.split('.').reduce((a, o) => ((a << 8) + Number(o)) >>> 0, 0) : null)

export function ipInRules(ip: string, d: DBState) {
  const x = v4(ip)
  if (x === null) return false
  return d.ipRules.filter((r) => !r.deletedAt).some((r) => {
    const [base, bitsRaw] = r.cidr.split('/')
    const b = v4(base)
    const bits = Number(bitsRaw ?? 32)
    if (b === null || !(bits >= 0 && bits <= 32)) return false
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0
    return ((x & mask) >>> 0) === ((b & mask) >>> 0)
  })
}

/** The console is open from approved networks, or with an approved, unexpired break-glass for this person and IP. */
export function consoleAllowedFrom(ip: string, employeeId: string, d: DBState) {
  if (!d.settings.security.adminIpAllowlistEnabled) return true
  if (ipInRules(ip, d)) return true
  const now = Date.now()
  return d.breakGlass.some((b) => b.requesterId === employeeId && b.status === 'approved' && b.ip === ip && !!b.expiresAt && new Date(b.expiresAt).getTime() > now)
}
