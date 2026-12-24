import { db, insert, notify, nowIso, patch, uid, useStore } from '../data/store'
import { action } from '../data/action'
import type { LoginEvent, Occupant, RiskDetection } from '../data/types'
import { GEO } from '../data/seed'
import { locText, locGeo } from '../data/locale'
import { drift, placeInZone } from '../data/floorplans'
import { recordGateRead } from '../services/vehicles'
import { raiseIncident, newClip } from '../services/incidents'
import { reportVisitorViolation } from '../services/ops'
import { deleteVehicle } from '../services/vehicles'

const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)]
const CAP = 400

function trim() {
  const s = useStore.getState()
  const d = s.db!
  if (d.vehicleSessions.length > CAP || d.logins.length > CAP * 2) {
    useStore.setState({ db: { ...d, vehicleSessions: d.vehicleSessions.slice(0, CAP), logins: d.logins.slice(0, CAP * 2) } })
  }
}

export function occupantsFor(driverId: string, extra: ('verified' | 'unknown' | 'low_confidence')[] = []): Occupant[] {
  const d = db()
  const seats: Occupant['seat'][] = ['front', 'rear_left', 'rear_right']
  const out: Occupant[] = [{ seat: 'driver', personId: driverId, visitId: null, confidence: 0.9 + Math.random() * 0.09, quality: 0.85 + Math.random() * 0.14, status: 'verified' }]
  extra.forEach((k, i) => {
    if (k === 'verified') out.push({ seat: seats[i], personId: pick(d.employees.filter((e) => e.status === 'active')).id, visitId: null, confidence: 0.88 + Math.random() * 0.1, quality: 0.82 + Math.random() * 0.15, status: 'verified' })
    if (k === 'unknown') out.push({ seat: seats[i], personId: null, visitId: null, confidence: 0.22 + Math.random() * 0.15, quality: 0.72, status: 'unknown' })
    if (k === 'low_confidence') out.push({ seat: seats[i], personId: pick(d.employees).id, visitId: null, confidence: 0.58 + Math.random() * 0.1, quality: 0.42, status: 'low_confidence', note: 'Partial face, low light' })
  })
  return out
}

function gateId() {
  return db().accessPoints.find((a) => a.kind === 'barrier')?.id ?? 'ap-g-2-1'
}

export const simulateVehicle = action('sim.vehicle', function simulateVehicle(kind: 'ok' | 'unknown' | 'low' | 'unregistered' = 'ok') {
  const d = db()
  const v = pick(d.vehicles.filter((x) => !x.deletedAt && x.status === 'authorised' && new Date(x.validTill) > new Date()))
  if (kind === 'unregistered') {
    return recordGateRead({ plate: `JH 05 ${String.fromCharCode(65 + Math.floor(Math.random() * 26))}Z ${Math.floor(1000 + Math.random() * 8999)}`, plateConfidence: 0.93, gateId: gateId(), occupants: occupantsFor(pick(d.employees).id) })
  }
  const extra: ('verified' | 'unknown' | 'low_confidence')[] = kind === 'unknown' ? ['verified', 'unknown'] : kind === 'low' ? ['low_confidence'] : Math.random() < 0.4 ? ['verified'] : []
  return recordGateRead({ plate: v.plate, plateConfidence: 0.92 + Math.random() * 0.07, gateId: gateId(), occupants: occupantsFor(v.ownerIds[0], extra) })
})

export const simulateLogin = action('sim.login', function simulateLogin(kind: 'normal' | 'new_device' | 'impossible_travel' | 'failed_burst' = 'normal') {
  const d = db()
  const e = pick(d.employees.filter((x) => x.status === 'active').slice(11))
  const now = nowIso()
  const dev = d.devices.find((x) => x.userId === e.id && x.kind === 'phone')
  const base: LoginEvent = { id: uid('lg'), createdAt: now, updatedAt: now, userId: e.id, username: e.email, at: now, result: 'success', reason: null, method: 'mobile_approval', channel: 'mobile', ip: `10.20.${Math.floor(Math.random() * 9)}.${Math.floor(Math.random() * 240) + 10}`, geo: locGeo(GEO['Kolkata-LAN']), userAgent: 'SecuredPD/2.4.1', deviceId: dev?.id ?? null, deviceLabel: dev ? `${dev.model} · ${dev.os}` : 'Unknown', risk: [] }
  const addRisk = (r: Omit<RiskDetection, 'id' | 'createdAt' | 'updatedAt'>) => insert('risks', { ...r, id: uid('risk'), createdAt: now, updatedAt: now }, { type: 'risk_detection', label: r.detail, action: 'RISK_DETECTED' })
  if (kind === 'new_device') {
    const devId = uid('dev')
    insert('devices', { id: devId, createdAt: now, updatedAt: now, userId: e.id, kind: 'phone', model: 'Galaxy S23', os: 'Android 14', appVersion: '2.4.1', mdmSerial: null, imei: null, attestation: 'pending', rooted: false, mdmEnrolled: false, status: 'pending', firstSeen: now, lastSeen: now, lastIp: '106.51.77.140' }, { type: 'device', label: `Galaxy S23 (${e.name})`, action: 'DEVICE_SEEN' })
    insert('logins', { ...base, ip: '106.51.77.140', geo: locGeo(GEO.Bengaluru), deviceId: devId, deviceLabel: 'Galaxy S23 · Android 14', risk: ['new_device', 'new_ip_range'] }, { type: 'login', label: `${e.name} signed in from a new device`, action: 'LOGIN' })
    addRisk({ userId: e.id, kind: 'new_device', at: now, detail: locText(`${e.name}: first sign-in from Galaxy S23 in Bengaluru (106.51.77.140), not MDM-enrolled`), severity: 'medium', status: 'open', ip: '106.51.77.140' })
    notify({ title: 'New device sign-in', body: locText(`${e.name} · Galaxy S23 · Bengaluru`), kind: 'security', href: '/audit/risk', forRoles: ['cso', 'super_admin', 'institution_admin', 'auditor'] })
    return e
  }
  if (kind === 'impossible_travel') {
    insert('logins', base, { type: 'login', label: `${e.name} signed in`, action: 'LOGIN' })
    const later = new Date(Date.now() + 1000).toISOString()
    insert('logins', { ...base, id: uid('lg'), at: later, ip: '138.199.18.66', geo: locGeo(GEO.Singapore), channel: 'web', method: 'password_otp', deviceId: null, deviceLabel: 'Chrome · Windows', risk: ['impossible_travel', 'new_country'] }, { type: 'login', label: `${e.name} signed in from Singapore`, action: 'LOGIN' })
    insert('sessions', { id: uid('ses'), createdAt: later, updatedAt: later, userId: e.id, channel: 'web', deviceId: null, ip: '138.199.18.66', geo: locGeo(GEO.Singapore), userAgent: 'Chrome · Windows', startedAt: later, lastActivity: later, endedAt: null, endReason: null, endedBy: null }, { type: 'session', label: `${e.name} · web · Singapore`, action: 'SESSION_START' })
    addRisk({ userId: e.id, kind: 'impossible_travel', at: later, detail: locText(`${e.name}: Kolkata → Singapore within 1 minute`), severity: 'critical', status: 'open', ip: '138.199.18.66' })
    raiseIncident({ title: `Impossible travel · ${e.name}`, description: locText(`Sign-ins from Kolkata (HQ LAN) and Singapore (138.199.18.66) within 1 minute. Singapore session still active.`), type: 'account_security', severity: 'critical', zoneId: null, cameraId: null, personIds: [e.id], source: 'Risk engine' })
    return e
  }
  if (kind === 'failed_burst') {
    for (let k = 0; k < 6; k++) insert('logins', { ...base, id: uid('lg'), userId: null, username: locText('root@hqcampus.in'), result: 'failed', reason: 'Unknown user', ip: '45.155.205.240', geo: locGeo(GEO.Frankfurt), channel: 'web', method: 'password_otp', deviceId: null, deviceLabel: 'python-requests', risk: ['repeated_failures'] }, { type: 'login', label: 'Failed sign-in root@hqcampus.in', action: 'LOGIN_FAILED' })
    addRisk({ userId: e.id, kind: 'repeated_failures', at: now, detail: locText('6 failed sign-ins for root@hqcampus.in from 45.155.205.240 (Frankfurt). Source IP blocked for 30 min.'), severity: 'high', status: 'open', ip: '45.155.205.240' })
    return e
  }
  insert('logins', base, { type: 'login', label: `${e.name} signed in`, action: 'LOGIN' })
  return e
})

const SIGHTINGS = [
  { confidence: 'confirmed', source: 'Access point' },
  { confidence: 'confirmed', source: 'Face camera' },
  { confidence: 'detected', source: 'Face camera' },
  { confidence: 'detected', source: 'BLE beacon' },
  { confidence: 'estimated', source: 'Wi-Fi' },
] as const

export const simulatePresenceTick = action('sim.presence', function simulatePresenceTick() {
  const d = db()
  const zones = d.zones.filter((z) => z.classification !== 'private' && !z.deletedAt && z.shape?.length)
  const list = d.presence.filter((p) => p.personId)
  if (!list.length || !zones.length) return
  // One person walks to another room, usually in the same building.
  const p = pick(list)
  const cur = d.zones.find((z) => z.id === p.zoneId)
  const same = zones.filter((z) => z.building === cur?.building && z.id !== cur?.id)
  const to = Math.random() < 0.7 && same.length ? pick(same) : pick(zones)
  const s = pick([...SIGHTINGS])
  patch('presence', p.id, { zoneId: to.id, at: nowIso(), confidence: s.confidence, source: s.source, ...placeInZone(to, s.confidence, s.source, d.accessPoints) }, { type: 'presence', silent: true })
  // A few people seen by cameras move around inside their room.
  for (let k = 0; k < 8; k++) {
    const q = pick(list)
    if (q.id === p.id || q.x === undefined || q.y === undefined || q.confidence === 'estimated') continue
    const z = d.zones.find((x) => x.id === q.zoneId)
    if (!z?.shape?.length) continue
    const [x, y] = drift(z, [q.x, q.y])
    patch('presence', q.id, { x, y, at: nowIso() }, { type: 'presence', silent: true })
  }
})

let tick = 0
/** One simulation step, run on the server (cameras, gates and sign-ins sending events). */
export const simTick = action('sim.tick', function simTick() {
  tick++
  simulatePresenceTick()
  if (tick % 3 === 0) simulateVehicle(Math.random() < 0.12 ? 'unknown' : 'ok')
  if (tick % 4 === 1) simulateLogin('normal')
  if (tick % 5 === 2) {
    const cams = db().cameras.filter((c) => c.status === 'online')
    const c = pick(cams)
    patch('cameras', c.id, { lastFrameAt: nowIso() }, { type: 'camera', silent: true })
  }
  trim()
  return tick
})

let timer: ReturnType<typeof setInterval> | null = null
let poll: ReturnType<typeof setInterval> | null = null
/** Browser: drive the server simulation while a console tab is open, and poll for changes made by others. */
export function startSimulation() {
  if (typeof window === 'undefined') return
  if (!timer) {
    timer = setInterval(() => {
      const s = useStore.getState()
      if (!s.simulation || !s.simulationAvailable || !s.signedIn || !s.db || s.ipBlocked || document.hidden) return
      simTick().then(undefined, () => {})
    }, 6000)
  }
  if (!poll) {
    poll = setInterval(() => {
      const s = useStore.getState()
      if (s.signedIn && s.db && !document.hidden) s.refresh().catch(() => {})
    }, 20_000) // safety net; changes arrive live over the stream
  }
}
export function stopSimulation() {
  if (timer) clearInterval(timer)
  if (poll) clearInterval(poll)
  timer = null
  poll = null
}

// ================= walk-through scenarios =================
export interface Scenario {
  id: string
  title: string
  module: string
  summary: string
  steps: string[]
  exec: () => { href: string; message: string }
}

export const SCENARIOS: Scenario[] = [
  {
    id: 'vehicle-verified', title: 'Vehicle entry — everyone verified', module: 'ALPR + biometrics',
    summary: 'A car arrives at Gate 2. ALPR reads the plate, the driver and passenger faces match, the barrier opens and a bay is assigned.',
    steps: ['ALPR reads the plate (≥ 85% confidence)', 'Driver and passenger faces matched with liveness', 'Plate mapped to the driver', 'Barrier opens; bay allocated automatically'],
    exec: () => { const s = simulateVehicle('ok'); return { href: `/vehicles/sessions/${s.id}`, message: `${s.plate} ${s.status === 'allowed' ? 'allowed' : 'held'} at Gate 2` } },
  },
  {
    id: 'vehicle-unknown-passenger', title: 'Vehicle with an unidentified passenger', module: 'ALPR + biometrics',
    summary: 'The driver is authorised but a rear passenger is not recognised. Entry is NOT automatic (BR-003); the officer must verify.',
    steps: ['Driver verified, plate authorised', 'Rear-left passenger unidentified', 'Vehicle held at the barrier for manual review', 'Officer verifies ID, links a visitor pass or refuses entry'],
    exec: () => { const s = simulateVehicle('unknown'); return { href: `/vehicles/sessions/${s.id}`, message: `${s.plate} held — unidentified passenger` } },
  },
  {
    id: 'low-confidence-face', title: 'Low-light / partial face', module: 'Biometrics',
    summary: 'A passenger face is partially visible in low light. A low-quality match must go to a human (BR-004, BR-012).',
    steps: ['Image quality below threshold', 'Match score below 80%', 'Sent to manual review — never auto-approved'],
    exec: () => { const s = simulateVehicle('low'); return { href: `/vehicles/sessions/${s.id}`, message: `${s.plate} held — low-confidence face` } },
  },
  {
    id: 'unregistered-plate', title: 'Unregistered vehicle', module: 'ALPR',
    summary: 'A plate that is not in the register arrives at the gate.',
    steps: ['ALPR reads an unknown plate', 'Held for review', 'Officer can refuse and raise an incident'],
    exec: () => { const s = simulateVehicle('unregistered'); return { href: `/vehicles/sessions/${s.id}`, message: `${s.plate} — not registered` } },
  },
  {
    id: 'companion-finance', title: 'Unauthorised companion — Finance Records', module: 'Access + CCTV',
    summary: 'An employee badges into Finance Records and a second person follows. The second person has no permission.',
    steps: ['Door camera counts 2 people for 1 credential', 'Second face not authorised for the zone', 'Critical incident raised, clip preserved', 'Reporting manager notified; escalation timers start'],
    exec: () => {
      const d = db()
      const emp = d.employees.find((e) => e.designation === 'Financial Analyst') ?? d.employees[10]
      const inc = raiseIncident({ title: 'Unauthorised companion entered Finance Records', description: `${emp.name} badged into Finance Records (Door 3); camera counted 2 people. Second person not authorised for this zone.`, type: 'unauthorised_companion', severity: 'critical', zoneId: 'zn-ta-frec', cameraId: 'cam-14', personIds: [emp.id], source: 'Video analytics · Finance Records Door 3' })
      const clip = newClip('cam-14', 'Finance Records Door 3 — companion entry', 2, inc.id)
      patch('incidents', inc.id, { clipIds: [clip.id] }, { type: 'incident', silent: true })
      return { href: `/incidents/${inc.id}`, message: `Incident #${inc.number} raised` }
    },
  },
  {
    id: 'tailgating', title: 'Tailgating at a turnstile', module: 'Video analytics',
    summary: 'Three people pass through Tower A turnstile on a single credential.',
    steps: ['People count 3 vs 1 credential', 'High incident raised with clip', 'Supervisor acknowledges and investigates'],
    exec: () => { const inc = raiseIncident({ title: 'Tailgating at Tower A turnstile 2', description: '3 people passed on one credential within 4 seconds.', type: 'tailgating', severity: 'high', zoneId: 'zn-ta-lob', cameraId: 'cam-04', personIds: [], source: 'Video analytics' }); newClip('cam-04', 'Tower A turnstile 2 — tailgating', 1, inc.id); return { href: `/incidents/${inc.id}`, message: `Incident #${inc.number} raised` } },
  },
  {
    id: 'unknown-person', title: 'Unknown person on CCTV', module: 'Face recognition',
    summary: 'A face on the Operations floor does not match any employee or active visitor.',
    steps: ['Face detected with good quality', 'No match in the gallery', 'Unknown-person alert with last-seen camera'],
    exec: () => { const inc = raiseIncident({ title: 'Unknown person on Operations floor', description: 'Face not matched to any enrolled identity or active visitor. Last seen at Ops floor east exit.', type: 'unknown_person', severity: 'high', zoneId: 'zn-tb-ops', cameraId: 'cam-22', personIds: [], source: 'Face recognition' }); return { href: `/incidents/${inc.id}`, message: `Incident #${inc.number} raised` } },
  },
  {
    id: 'new-device-login', title: 'Sign-in from a new phone', module: 'User tracking',
    summary: 'An employee signs in from a phone never seen before, from a new city. The device is held as pending until approved.',
    steps: ['Login recorded with IP, city, ISP and device', 'Risk engine flags new device + new IP range', 'Security admin approves or revokes the device'],
    exec: () => { const e = simulateLogin('new_device'); return { href: `/people/${e.id}?tab=devices`, message: `${e.name} signed in from a new device` } },
  },
  {
    id: 'impossible-travel', title: 'Impossible travel', module: 'User tracking',
    summary: 'The same account signs in from Kolkata and Singapore within a minute.',
    steps: ['Two logins far apart in time/distance', 'Critical risk + incident', 'Admin signs out the suspicious session'],
    exec: () => { const e = simulateLogin('impossible_travel'); return { href: `/people/${e.id}?tab=sessions`, message: `Impossible travel detected for ${e.name}` } },
  },
  {
    id: 'brute-force', title: 'Repeated failed sign-ins', module: 'User tracking',
    summary: 'A script tries to sign in as root@hqcampus.in six times from abroad.',
    steps: ['Failed logins with IP + location', 'Risk detection raised', 'Source IP blocked'],
    exec: () => { simulateLogin('failed_burst'); return { href: '/audit/logins', message: '6 failed sign-ins recorded' } },
  },
  {
    id: 'bulk-delete', title: 'Bulk deletion alert', module: 'Audit',
    summary: 'You delete many vehicle records quickly. Each needs a reason, all go to the deleted-records register, and the CSO is alerted when the threshold is crossed.',
    steps: ['Deletes recorded with who, IP, device, reason', 'Threshold crossed → risk + notification', 'Records restorable via maker-checker'],
    exec: () => {
      const d = db()
      const n = d.settings.security.bulkDeleteThreshold
      d.vehicles.filter((v) => !v.deletedAt).slice(100, 100 + n).forEach((v) => deleteVehicle(v.id, 'Walk-through: bulk clean-up'))
      return { href: '/audit/deleted', message: `${n} vehicles deleted — see the register and the risk alert` }
    },
  },
  {
    id: 'visitor-wanders', title: 'Visitor outside approved area', module: 'Visitors',
    summary: 'A checked-in visitor is detected on the IT floor, which is not on their pass.',
    steps: ['Face camera recognises the visitor', 'Zone not on the pass', 'Incident raised; host notified'],
    exec: () => { const v = db().visits.find((x) => x.status === 'checked_in') ?? db().visits[0]; const inc = reportVisitorViolation(v.id, 'IT Floor'); return { href: `/incidents/${inc.id}`, message: `Incident #${inc.number} raised` } },
  },
  {
    id: 'evacuation', title: 'Evacuation drill', module: 'Emergency',
    summary: 'Start a drill, watch egress doors unlock, mark people safe at muster points and close with a report.',
    steps: ['Type EVACUATE to start', 'Egress doors unlock (life safety first)', 'Mark people safe', 'Close with summary'],
    exec: () => ({ href: '/emergency?start=1', message: 'Start the drill from the Emergency screen' }),
  },
  {
    id: 'workstation', title: 'Workstation sign-in with the phone', module: 'Digital access',
    summary: 'A Windows workstation shows a QR. The employee approves on their bound phone; password-only sign-in is blocked.',
    steps: ['Workstation shows challenge', 'Approve on phone with biometrics', 'Session recorded with IP + device'],
    exec: () => ({ href: '/workstation', message: 'Opened the workstation sign-in simulator' }),
  },
  {
    id: 'enrolment', title: 'Enrol a new employee with biometrics', module: 'Identity',
    summary: 'Create a person, capture 3+ faces with quality and liveness checks, record consent and issue a device-binding code.',
    steps: ['Details & department', 'Consent (DPDP)', 'Face captures with quality/liveness', 'Binding code for the phone'],
    exec: () => ({ href: '/people/new', message: 'Opened the enrolment wizard' }),
  },
]

/** Runs a walk-through scenario on the server and returns where to go next. */
export const runScenario = action('sim.scenario', function runScenario(id: string) {
  const sc = SCENARIOS.find((x) => x.id === id)
  if (!sc) throw new Error('Unknown scenario')
  return sc.exec()
})
