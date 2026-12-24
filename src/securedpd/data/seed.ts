import type {
  AccessPoint, AccessRequest, AccessRule, AuditRecord, Camera, Challenge, Clip, DBState, Department, Device, Employee,
  Emergency, Geo, Holiday, Incident, IpRule, LoginEvent, Notification, ParkingArea, Persona, Presence, ReportRun,
  ReportSchedule, RiskDetection, Role, Schedule, Session, Settings, Vehicle, VehicleSession, Visit, Visitor, Workstation, Zone,
  ApiKey, BreakGlass, RestoreRequest,
} from './types'
import { hashRecord, HASH_ALG } from './hash'
import { installCampusPlans } from './floorplans'
import { usLocalize, type Region } from './locale'

export function mulberry32(seed: number) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const FIRST = ['Ananya', 'Vikram', 'Rohit', 'Priya', 'Arjun', 'Sneha', 'Rahul', 'Kavya', 'Aditya', 'Meera', 'Sourav', 'Ishita', 'Karan', 'Pooja', 'Nikhil', 'Riya', 'Amit', 'Tanvi', 'Debashis', 'Shreya', 'Suresh', 'Neha', 'Abhishek', 'Lakshmi', 'Manish', 'Divya', 'Sanjay', 'Aparna', 'Rajesh', 'Moumita', 'Varun', 'Sanchita', 'Pranav', 'Nandini', 'Arnab', 'Swati', 'Kunal', 'Bhavna', 'Siddharth', 'Payel', 'Harsh', 'Rituparna', 'Gaurav', 'Anjali', 'Tushar', 'Sohini', 'Vivek', 'Deepika', 'Ayan', 'Madhurima']
const LAST = ['Rao', 'Sen', 'Das', 'Sharma', 'Iyer', 'Ghosh', 'Mehta', 'Nair', 'Banerjee', 'Kapoor', 'Mukherjee', 'Chatterjee', 'Reddy', 'Gupta', 'Bose', 'Pillai', 'Verma', 'Dutta', 'Joshi', 'Roy', 'Saha', 'Menon', 'Agarwal', 'Paul', 'Kulkarni', 'Mitra', 'Chakraborty', 'Singh', 'Bhattacharya', 'Pandey']
const CITY_GEO: Record<string, Geo> = {
  Kolkata: { city: 'Kolkata', region: 'West Bengal', country: 'IN', asn: 'AS24560 Bharti Airtel', lat: 22.57, lng: 88.36 },
  'Kolkata-LAN': { city: 'Kolkata', region: 'HQ Campus LAN', country: 'IN', asn: 'Private network', lat: 22.51, lng: 88.39 },
  Bengaluru: { city: 'Bengaluru', region: 'Karnataka', country: 'IN', asn: 'AS55836 Reliance Jio', lat: 12.97, lng: 77.59 },
  Mumbai: { city: 'Mumbai', region: 'Maharashtra', country: 'IN', asn: 'AS9829 BSNL', lat: 19.07, lng: 72.87 },
  Delhi: { city: 'New Delhi', region: 'Delhi', country: 'IN', asn: 'AS45609 Airtel', lat: 28.61, lng: 77.2 },
  Singapore: { city: 'Singapore', region: 'Singapore', country: 'SG', asn: 'AS16509 Amazon', lat: 1.35, lng: 103.82 },
  Frankfurt: { city: 'Frankfurt', region: 'Hesse', country: 'DE', asn: 'AS24940 Hetzner', lat: 50.11, lng: 8.68 },
}
export const GEO = CITY_GEO

const PHONES = [
  ['iPhone 15 Pro', 'iOS 18.2'], ['iPhone 14', 'iOS 18.1'], ['Pixel 8', 'Android 15'], ['Galaxy S24', 'Android 14'],
  ['OnePlus 12', 'Android 14'], ['Galaxy A54', 'Android 14'], ['iPhone 13', 'iOS 17.6'], ['Redmi Note 13', 'Android 14'],
]
const CAR_MAKES = [['Maruti Suzuki', 'Swift'], ['Hyundai', 'Creta'], ['Tata', 'Nexon'], ['Mahindra', 'XUV700'], ['Honda', 'City'], ['Toyota', 'Innova Crysta'], ['Kia', 'Seltos'], ['Maruti Suzuki', 'Baleno'], ['Skoda', 'Slavia'], ['MG', 'Hector'], ['Honda', 'Activa'], ['Royal Enfield', 'Classic 350']]
const COLORS = ['White', 'Silver', 'Grey', 'Black', 'Red', 'Blue', 'Brown']
const STATE_CODES = ['WB', 'WB', 'WB', 'WB', 'OD', 'JH', 'BR', 'DL', 'KA', 'MH']

const DEPTS: [string, string, string, string][] = [
  ['Security Operations', 'SEC', '#ef4444', 'Tower A · G'],
  ['Finance', 'FIN', '#f58232', 'Tower A · 3'],
  ['Information Technology', 'IT', '#6366f1', 'Tower A · 2'],
  ['Human Resources', 'HR', '#ec4899', 'Tower A · 1'],
  ['Operations', 'OPS', '#14b8a6', 'Tower B · 1'],
  ['Treasury', 'TRS', '#eab308', 'Tower A · 4'],
  ['Legal & Compliance', 'LGL', '#8b5cf6', 'Tower A · 4'],
  ['Facilities', 'FAC', '#64748b', 'Annexe · G'],
  ['Research & Analytics', 'RND', '#06b6d4', 'Tower B · 2'],
  ['Customer Service', 'CS', '#22c55e', 'Tower B · G'],
  ['Administration', 'ADM', '#f97316', 'Tower A · 1'],
  ['Data Centre', 'DC', '#0ea5e9', 'Annexe · 1'],
]
const DESIGNATIONS: Record<string, string[]> = {
  SEC: ['Chief Security Officer', 'Security Supervisor', 'Security Officer', 'Security Officer', 'Control Room Operator'],
  FIN: ['Finance Manager', 'Senior Accountant', 'Accountant', 'Financial Analyst'],
  IT: ['IT Manager', 'Systems Engineer', 'Network Engineer', 'Support Engineer'],
  HR: ['HR Head', 'HR Business Partner', 'Recruiter'],
  OPS: ['Operations Manager', 'Operations Executive', 'Shift Lead'],
  TRS: ['Treasurer', 'Treasury Analyst'],
  LGL: ['General Counsel', 'Compliance Officer', 'Data Protection Officer'],
  FAC: ['Facilities Manager', 'Electrician', 'Maintenance Technician'],
  RND: ['Head of Analytics', 'Data Scientist', 'Analyst'],
  CS: ['Service Manager', 'Service Executive'],
  ADM: ['Administration Head', 'Receptionist', 'Office Executive'],
  DC: ['Data Centre Lead', 'DC Engineer'],
}

export const PERSONA_DEFS: { key: string; role: Role; title: string; dept: string; designation: string; city: string; device: string; ip: string; name: string }[] = [
  { key: 'p-cso', role: 'cso', title: 'Chief Security Officer', dept: 'SEC', designation: 'Chief Security Officer', city: 'Kolkata-LAN', device: 'MacBook Pro · macOS 15', ip: '10.20.4.17', name: 'Sudipto Mitra' },
  { key: 'p-admin', role: 'institution_admin', title: 'Institutional Administrator', dept: 'ADM', designation: 'Administration Head', city: 'Kolkata-LAN', device: 'ThinkPad X1 · Windows 11', ip: '10.20.4.31', name: 'Ananya Rao' },
  { key: 'p-super', role: 'super_admin', title: 'Super Administrator', dept: 'IT', designation: 'IT Manager', city: 'Kolkata-LAN', device: 'Dell Latitude · Windows 11', ip: '10.20.2.8', name: 'Arjun Banerjee' },
  { key: 'p-supervisor', role: 'security_supervisor', title: 'Security Supervisor', dept: 'SEC', designation: 'Security Supervisor', city: 'Kolkata-LAN', device: 'Control room PC · Windows 11', ip: '10.20.0.42', name: 'Rajesh Ghosh' },
  { key: 'p-officer', role: 'security_officer', title: 'Security Officer · Gate 2', dept: 'SEC', designation: 'Security Officer', city: 'Kolkata-LAN', device: 'Galaxy Tab · Android 14', ip: '10.20.0.77', name: 'Manish Paul' },
  { key: 'p-head', role: 'department_head', title: 'Head of Finance', dept: 'FIN', designation: 'Finance Manager', city: 'Kolkata-LAN', device: 'Surface Laptop · Windows 11', ip: '10.20.3.12', name: 'Lakshmi Iyer' },
  { key: 'p-reception', role: 'receptionist', title: 'Receptionist · Tower A', dept: 'ADM', designation: 'Receptionist', city: 'Kolkata-LAN', device: 'Reception PC · Windows 11', ip: '10.20.1.5', name: 'Payel Dutta' },
  { key: 'p-auditor', role: 'auditor', title: 'Internal Auditor', dept: 'LGL', designation: 'Compliance Officer', city: 'Kolkata', device: 'MacBook Air · macOS 15', ip: '103.21.58.40', name: 'Kunal Mehta' },
  { key: 'p-dpo', role: 'dpo', title: 'Data Protection Officer', dept: 'LGL', designation: 'Data Protection Officer', city: 'Kolkata-LAN', device: 'MacBook Air · macOS 15', ip: '10.20.4.55', name: 'Shreya Nair' },
  { key: 'p-ero', role: 'emergency_officer', title: 'Emergency Response Officer', dept: 'FAC', designation: 'Facilities Manager', city: 'Kolkata-LAN', device: 'iPhone 15 Pro · iOS 18.2', ip: '10.20.0.90', name: 'Debashis Saha' },
  { key: 'p-employee', role: 'employee', title: 'Financial Analyst', dept: 'FIN', designation: 'Financial Analyst', city: 'Kolkata', device: 'iPhone 15 Pro · iOS 18.2', ip: '49.37.12.201', name: 'Vikram Sen' },
]

const pad = (n: number, w = 2) => String(n).padStart(w, '0')
const iso = (t: number) => new Date(t).toISOString()

export function buildSeed(now = Date.now(), region: Region = 'IN'): { db: DBState; personas: Persona[] } {
  const r = mulberry32(20261222)
  const pick = <T,>(a: T[]): T => a[Math.floor(r() * a.length)]
  const int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1))
  const ago = (ms: number) => iso(now - ms)
  const H = 3600_000, D = 24 * H, M = 60_000
  const base = (id: string, createdAgo = 90 * D) => ({ id, createdAt: ago(createdAgo), updatedAt: ago(int(1, 20) * D), deletedAt: null, deletedBy: null, deleteReason: null })

  // ---------- departments ----------
  const departments: Department[] = DEPTS.map(([name, code, color, floor]) => ({ ...base(`dep-${code.toLowerCase()}`, 800 * D), name, code, color, floor, parentId: null, headId: null, }))
  departments.push({ ...base('dep-sec-gate', 700 * D), name: 'Gate & Perimeter', code: 'SEC-GP', color: '#f87171', floor: 'Gates', parentId: 'dep-sec', headId: null })
  departments.push({ ...base('dep-fin-ap', 700 * D), name: 'Accounts Payable', code: 'FIN-AP', color: '#fb923c', floor: 'Tower A · 3', parentId: 'dep-fin', headId: null })

  // ---------- employees ----------
  const employees: Employee[] = []
  const usedNames = new Set<string>()
  const mkEmployee = (i: number, name: string, deptCode: string, designation: string, role: Role): Employee => {
    usedNames.add(name)
    const dept = departments.find((d) => d.code === deptCode)!
    const status = i > 10 && r() < 0.05 ? (r() < 0.5 ? 'suspended' : 'on_leave') : 'active'
    const bio = i > 10 && r() < 0.08 ? (r() < 0.5 ? 're_enrol' : 'pending') : 'enrolled'
    const email = name.toLowerCase().replace(/[^a-z ]/g, '').replace(' ', '.') + '@hqcampus.in'
    return {
      ...base(`emp-${pad(i + 1, 3)}`, int(60, 1500) * D),
      empId: `HQ${pad(10230 + i * 7, 5)}`, name, email, phone: `+91 9${int(100000000, 999999999)}`,
      departmentId: dept.id, designation, managerId: null, role, status, statusReason: status === 'suspended' ? 'Pending HR inquiry' : undefined,
      biometricStatus: bio, faceRefs: bio === 'enrolled' ? int(3, 5) : int(0, 2), livenessScore: bio === 'enrolled' ? 0.9 + r() * 0.09 : 0.5 + r() * 0.2,
      joinedAt: ago(int(60, 2500) * D), site: 'HQ Campus, Kolkata', clearance: role === 'cso' || deptCode === 'TRS' || deptCode === 'DC' ? 'high_security' : deptCode === 'FIN' || deptCode === 'SEC' || deptCode === 'IT' ? 'restricted' : 'general',
      avatarHue: int(0, 359), consentAt: bio === 'enrolled' ? ago(int(30, 700) * D) : null,
    }
  }
  PERSONA_DEFS.forEach((p, i) => employees.push(mkEmployee(i, p.name, p.dept, p.designation, p.role)))
  let i = employees.length
  while (employees.length < 120) {
    const name = `${pick(FIRST)} ${pick(LAST)}`
    if (usedNames.has(name)) continue
    const dept = pick(DEPTS)[1]
    const desig = pick(DESIGNATIONS[dept])
    const role: Role = desig.includes('Receptionist') ? 'receptionist' : desig.includes('Security Officer') || desig.includes('Control Room') ? 'security_officer' : desig.includes('Supervisor') ? 'security_supervisor' : /Manager|Head|Lead|Treasurer|Counsel/.test(desig) ? 'reporting_manager' : 'employee'
    employees.push(mkEmployee(i++, name, dept, desig, role))
  }
  // heads + managers
  for (const d of departments) {
    const members = employees.filter((e) => e.departmentId === d.id)
    const head = members.find((e) => ['cso', 'department_head', 'institution_admin', 'super_admin'].includes(e.role)) ?? members.find((e) => e.role === 'reporting_manager') ?? members[0]
    if (head) {
      d.headId = head.id
      members.forEach((m) => { if (m.id !== head.id) m.managerId = head.id })
    }
  }
  const emp = (key: string) => employees[PERSONA_DEFS.findIndex((p) => p.key === key)]

  const personas: Persona[] = PERSONA_DEFS.map((p, idx) => ({
    id: p.key, employeeId: employees[idx].id, name: p.name, role: p.role, title: p.title, ip: p.ip,
    geo: { city: CITY_GEO[p.city].city, country: CITY_GEO[p.city].country }, device: { id: `dev-${p.key}`, label: p.device }, site: 'HQ Campus, Kolkata',
  }))

  // ---------- devices ----------
  const devices: Device[] = []
  employees.forEach((e, idx) => {
    const [model, os] = idx < PERSONA_DEFS.length && PERSONA_DEFS[idx].device.includes('iPhone') ? ['iPhone 15 Pro', 'iOS 18.2'] : pick(PHONES)
    const lost = idx > 12 && r() < 0.03
    devices.push({
      ...base(`dev-ph-${e.id}`, int(20, 400) * D), userId: e.id, kind: 'phone', model, os, appVersion: pick(['2.4.1', '2.4.1', '2.4.0', '2.3.7']),
      mdmSerial: `F2L${int(100000, 999999)}KQ`, imei: `35${int(1000000000000, 9999999999999)}`.slice(0, 15), attestation: r() < 0.97 ? 'passed' : 'failed', rooted: r() < 0.02,
      mdmEnrolled: r() < 0.96, status: e.status === 'suspended' ? 'revoked' : lost ? 'lost' : 'active', firstSeen: ago(int(20, 400) * D), lastSeen: ago(int(1, 600) * M), lastIp: r() < 0.6 ? `10.20.${int(0, 9)}.${int(2, 250)}` : `49.37.${int(1, 250)}.${int(2, 250)}`,
    })
    if (idx < PERSONA_DEFS.length && !PERSONA_DEFS[idx].device.includes('iPhone') && !PERSONA_DEFS[idx].device.includes('Galaxy Tab')) {
      const [mm, oo] = PERSONA_DEFS[idx].device.split(' · ')
      devices.push({ ...base(`dev-${PERSONA_DEFS[idx].key}`, 200 * D), userId: e.id, kind: 'workstation', model: mm, os: oo, appVersion: 'agent 1.8.2', mdmSerial: `WS-${int(10000, 99999)}`, imei: null, attestation: 'passed', rooted: false, mdmEnrolled: true, status: 'active', firstSeen: ago(200 * D), lastSeen: ago(3 * M), lastIp: PERSONA_DEFS[idx].ip })
    }
  })
  devices.push({ ...base('dev-new-rahul', 0.1 * D), userId: employees[20].id, kind: 'phone', model: 'Pixel 8', os: 'Android 15', appVersion: '2.4.1', mdmSerial: null, imei: null, attestation: 'pending', rooted: false, mdmEnrolled: false, status: 'pending', firstSeen: ago(14 * M), lastSeen: ago(14 * M), lastIp: '103.21.58.7' })

  // ---------- sessions & logins ----------
  const sessions: Session[] = []
  const logins: LoginEvent[] = []
  const ua = { web: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) Chrome/131.0', mobile: 'SecuredPD/2.4.1 (iOS 18.2)', workstation: 'SecuredPD Agent/1.8.2 (Windows 11)' }
  employees.slice(0, 80).forEach((e, idx) => {
    const ph = devices.find((d) => d.userId === e.id && d.kind === 'phone')!
    const cityKey = r() < 0.7 ? 'Kolkata-LAN' : 'Kolkata'
    const geo = CITY_GEO[cityKey]
    const ip = cityKey === 'Kolkata-LAN' ? `10.20.${int(0, 9)}.${int(2, 250)}` : `49.37.${int(1, 250)}.${int(2, 250)}`
    if (e.status === 'active' && r() < 0.75) {
      sessions.push({ ...base(`ses-${idx}-m`, int(1, 30) * H), userId: e.id, channel: 'mobile', deviceId: ph.id, ip, geo, userAgent: ua.mobile, startedAt: ago(int(1, 30) * H), lastActivity: ago(int(1, 50) * M), endedAt: null, endReason: null, endedBy: null })
    }
    if (idx < PERSONA_DEFS.length || r() < 0.3) {
      sessions.push({ ...base(`ses-${idx}-w`, int(1, 9) * H), userId: e.id, channel: idx < PERSONA_DEFS.length ? 'web' : 'workstation', deviceId: devices.find((d) => d.userId === e.id && d.kind === 'workstation')?.id ?? null, ip: idx < PERSONA_DEFS.length ? PERSONA_DEFS[idx].ip : ip, geo, userAgent: ua.web, startedAt: ago(int(1, 9) * H), lastActivity: ago(int(1, 20) * M), endedAt: null, endReason: null, endedBy: null })
    }
    const n = int(3, 9)
    for (let k = 0; k < n; k++) {
      const failed = r() < 0.07
      logins.push({
        ...base(`lg-${idx}-${k}`, k * D), userId: e.id, username: e.email, at: ago(k * D + int(1, 600) * M), result: failed ? 'failed' : 'success', reason: failed ? pick(['Biometric mismatch on device', 'Expired passkey', 'Wrong OTP']) : null,
        method: pick(['passkey', 'mobile_approval', 'mobile_approval', 'sso']), channel: pick(['web', 'mobile', 'mobile', 'workstation']), ip, geo, userAgent: ua.mobile, deviceId: ph.id, deviceLabel: `${ph.model} · ${ph.os}`, risk: [],
      })
    }
  })
  // notable logins
  const rahul = employees[20]
  logins.push({ ...base('lg-rahul-new', 14 * M), userId: rahul.id, username: rahul.email, at: ago(14 * M), result: 'success', reason: null, method: 'mobile_approval', channel: 'mobile', ip: '103.21.58.7', geo: CITY_GEO.Kolkata, userAgent: 'SecuredPD/2.4.1 (Android 15)', deviceId: 'dev-new-rahul', deviceLabel: 'Pixel 8 · Android 15', risk: ['new_device'] })
  const tanvi = employees[33]
  logins.push({ ...base('lg-travel-1', 3 * H), userId: tanvi.id, username: tanvi.email, at: ago(3 * H), result: 'success', reason: null, method: 'passkey', channel: 'web', ip: '49.37.88.12', geo: CITY_GEO.Kolkata, userAgent: ua.web, deviceId: null, deviceLabel: 'Chrome · macOS', risk: [] })
  logins.push({ ...base('lg-travel-2', 2.4 * H), userId: tanvi.id, username: tanvi.email, at: ago(2.4 * H), result: 'success', reason: null, method: 'password_otp', channel: 'web', ip: '185.220.101.4', geo: CITY_GEO.Frankfurt, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/133.0', deviceId: null, deviceLabel: 'Firefox · Linux', risk: ['impossible_travel', 'new_country'] })
  for (let k = 0; k < 6; k++) logins.push({ ...base(`lg-brute-${k}`, (40 - k) * M), userId: null, username: 'admin@hqcampus.in', at: ago((40 - k) * M), result: 'failed', reason: 'Unknown user', method: 'password_otp', channel: 'web', ip: '45.155.205.233', geo: CITY_GEO.Singapore, userAgent: 'python-requests/2.32', deviceId: null, deviceLabel: 'Script', risk: ['repeated_failures'] })
  sessions.push({ ...base('ses-tanvi-fra', 2.4 * H), userId: tanvi.id, channel: 'web', deviceId: null, ip: '185.220.101.4', geo: CITY_GEO.Frankfurt, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/133.0', startedAt: ago(2.4 * H), lastActivity: ago(9 * M), endedAt: null, endReason: null, endedBy: null })
  logins.sort((a, b) => b.at.localeCompare(a.at))

  const risks: RiskDetection[] = [
    { ...base('risk-1', 14 * M), userId: rahul.id, kind: 'new_device', at: ago(14 * M), detail: 'First sign-in from Pixel 8 (Android 15), not MDM-enrolled', severity: 'medium', status: 'open', ip: '103.21.58.7' },
    { ...base('risk-2', 2.4 * H), userId: tanvi.id, kind: 'impossible_travel', at: ago(2.4 * H), detail: 'Kolkata → Frankfurt in 36 minutes (≈ 12,300 km/h)', severity: 'critical', status: 'open', ip: '185.220.101.4' },
    { ...base('risk-3', 2.4 * H), userId: tanvi.id, kind: 'new_country', at: ago(2.4 * H), detail: 'First sign-in from Germany (DE)', severity: 'high', status: 'open', ip: '185.220.101.4' },
    { ...base('risk-4', 35 * M), userId: emp('p-admin').id, kind: 'repeated_failures', at: ago(35 * M), detail: '6 failed sign-ins for admin@hqcampus.in from 45.155.205.233 (Singapore) in 10 min', severity: 'high', status: 'open', ip: '45.155.205.233' },
    { ...base('risk-5', 50 * M), userId: employees[44].id, kind: 'bulk_delete', at: ago(50 * M), detail: '12 vehicle records deleted in 4 minutes (threshold 20 / 10 min not reached — informational)', severity: 'low', status: 'acknowledged', ip: '10.20.4.88' },
    { ...base('risk-6', 1.2 * D), userId: employees[61].id, kind: 'off_hours', at: ago(1.2 * D), detail: 'Admin action at 02:14 IST (outside 07:00–21:00)', severity: 'medium', status: 'dismissed', ip: '10.20.2.19' },
  ]

  // ---------- zones & access points ----------
  const zoneDefs: [string, string, string, string, Zone['classification'], string | null][] = [
    ['Main Gate', 'G-MAIN', 'Perimeter', 'G', 'general', 'dep-sec'], ['Gate 2 (Vehicles)', 'G-2', 'Perimeter', 'G', 'general', 'dep-sec'], ['Service Gate', 'G-SVC', 'Perimeter', 'G', 'restricted', 'dep-fac'],
    ['Tower A Lobby', 'TA-LOB', 'Tower A', 'G', 'general', 'dep-adm'], ['Reception', 'TA-REC', 'Tower A', 'G', 'general', 'dep-adm'], ['Security Control Room', 'TA-SCR', 'Tower A', 'G', 'high_security', 'dep-sec'],
    ['HR Floor', 'TA-HR', 'Tower A', '1', 'restricted', 'dep-hr'], ['Administration', 'TA-ADM', 'Tower A', '1', 'general', 'dep-adm'], ['Conference Room 1A', 'TA-C1A', 'Tower A', '1', 'general', 'dep-adm'],
    ['IT Floor', 'TA-IT', 'Tower A', '2', 'restricted', 'dep-it'], ['Network Room', 'TA-NET', 'Tower A', '2', 'high_security', 'dep-it'], ['Conference Room 2B', 'TA-C2B', 'Tower A', '2', 'general', 'dep-adm'],
    ['Finance Floor', 'TA-FIN', 'Tower A', '3', 'restricted', 'dep-fin'], ['Finance Records', 'TA-FREC', 'Tower A', '3', 'high_security', 'dep-fin'], ['Washroom A3', 'TA-W3', 'Tower A', '3', 'private', 'dep-fac'],
    ['Treasury Vault', 'TA-VLT', 'Tower A', '4', 'high_security', 'dep-trs'], ['Legal & Compliance', 'TA-LGL', 'Tower A', '4', 'restricted', 'dep-lgl'], ['Board Room', 'TA-BRD', 'Tower A', '4', 'restricted', 'dep-adm'],
    ['Tower B Lobby', 'TB-LOB', 'Tower B', 'G', 'general', 'dep-adm'], ['Customer Service', 'TB-CS', 'Tower B', 'G', 'general', 'dep-cs'], ['Cafeteria', 'TB-CAF', 'Tower B', 'G', 'general', 'dep-fac'],
    ['Operations Floor', 'TB-OPS', 'Tower B', '1', 'restricted', 'dep-ops'], ['Washroom B1', 'TB-W1', 'Tower B', '1', 'private', 'dep-fac'], ['Analytics Lab', 'TB-LAB', 'Tower B', '2', 'restricted', 'dep-rnd'],
    ['Conference Room 2C', 'TB-C2C', 'Tower B', '2', 'general', 'dep-adm'], ['Data Centre Hall', 'AX-DC', 'Annexe', '1', 'high_security', 'dep-dc'], ['UPS & Power Room', 'AX-UPS', 'Annexe', 'G', 'high_security', 'dep-fac'],
    ['Facilities Store', 'AX-STR', 'Annexe', 'G', 'restricted', 'dep-fac'], ['Basement Parking P1', 'P1', 'Parking', 'B1', 'general', 'dep-sec'], ['Basement Parking P2', 'P2', 'Parking', 'B2', 'general', 'dep-sec'],
    ['Visitor Parking', 'PV', 'Parking', 'G', 'general', 'dep-sec'], ['Muster Point A', 'MP-A', 'Perimeter', 'G', 'general', 'dep-fac'], ['Muster Point B', 'MP-B', 'Perimeter', 'G', 'general', 'dep-fac'],
    ['Medical Room', 'TA-MED', 'Tower A', 'G', 'general', 'dep-fac'], ['Archives', 'AX-ARC', 'Annexe', '1', 'restricted', 'dep-lgl'], ['Rooftop Helipad', 'TA-ROOF', 'Tower A', 'R', 'high_security', 'dep-sec'],
  ]
  const zones: Zone[] = zoneDefs.map(([name, code, building, floor, classification, owner]) => ({
    ...base(`zn-${code.toLowerCase()}`, 600 * D), name, code, facility: 'HQ Campus', building, floor, classification, ownerDeptId: owner, capacity: classification === 'private' ? 8 : classification === 'high_security' ? int(4, 12) : int(20, 180),
    antiPassback: classification !== 'general', tailgatingDetection: classification === 'restricted' || classification === 'high_security', escortRequired: classification === 'high_security', status: 'active',
    description: `${name} — ${building}${floor !== 'G' ? `, floor ${floor}` : ', ground'}`,
  }))
  const accessPoints: AccessPoint[] = []
  zones.forEach((z, zi) => {
    if (z.classification === 'private') return
    const kind: AccessPoint['kind'] = z.code.startsWith('G-') ? (z.code === 'G-2' ? 'barrier' : 'gate') : z.code.startsWith('P') ? 'barrier' : z.code.endsWith('LOB') ? 'turnstile' : 'door'
    const count = z.code.endsWith('LOB') || z.code.startsWith('G-') ? 2 : 1
    for (let k = 0; k < count; k++) {
      accessPoints.push({ ...base(`ap-${z.code.toLowerCase()}-${k + 1}`, 600 * D), name: `${z.name} · ${kind === 'door' ? 'Door' : kind === 'turnstile' ? 'Turnstile' : kind === 'barrier' ? 'Barrier' : 'Gate'} ${k + 1}`, zoneId: z.id, kind, controller: `${pick(['HID VertX', 'Suprema CoreStation', 'Honeywell Pro-Watch', 'Matrix COSEC'])} #${pad(zi * 2 + k + 1)}`, protocol: pick(['OSDP v2', 'OSDP v2', 'Wiegand', 'Vendor SDK']), status: r() < 0.95 ? 'online' : 'offline', mode: 'normal', cameraId: null })
    }
  })

  // ---------- cameras ----------
  const cameras: Camera[] = []
  const camZones = zones.filter((z) => z.classification !== 'private')
  for (let c = 0; c < 48; c++) {
    const z = camZones[c % camZones.length]
    const ap = accessPoints.find((a) => a.zoneId === z.id)
    const isGate = z.code.startsWith('G-') || z.code.startsWith('P')
    const kind: Camera['kind'] = isGate && c % 2 === 0 ? 'anpr' : z.classification !== 'general' ? 'face' : 'cctv'
    const image = isGate ? 1 : z.code.endsWith('LOB') || z.code === 'TA-REC' ? 4 : z.code === 'TA-SCR' ? 6 : z.code.includes('OPS') || z.code === 'TB-CAF' ? 3 : c % 3 === 0 ? 5 : 2
    const statusRoll = r()
    cameras.push({
      ...base(`cam-${pad(c + 1)}`, 500 * D), name: `${z.name} · Cam ${pad(Math.floor(c / camZones.length) + 1)}`, location: `${z.building} · ${z.floor === 'G' ? 'Ground' : 'Floor ' + z.floor}`, zoneId: z.id, accessPointId: ap?.id ?? null, kind,
      vendor: pick(['Hikvision', 'Axis', 'Hanwha', 'Bosch', 'CP Plus']), ip: `10.30.${Math.floor(c / 20)}.${(c % 20) * 3 + 11}`, rtsp: `rtsp://10.30.${Math.floor(c / 20)}.${(c % 20) * 3 + 11}:554/stream1`,
      status: c === 13 ? 'obstructed' : c === 29 ? 'offline' : statusRoll < 0.04 ? 'degraded' : 'online', statusReason: c === 13 ? 'Lens obstructed (spray / cover detected)' : c === 29 ? 'No frames for 12 min' : undefined,
      resolution: pick(['1920×1080', '2688×1520', '3840×2160']), fps: pick([15, 20, 25, 30]), analytics: kind === 'anpr' ? ['ALPR', 'Vehicle detection', 'Occupant count'] : kind === 'face' ? ['Face recognition', 'Liveness', 'People count', 'Tailgating'] : ['People count', 'Loitering', 'Obstruction'],
      image, recording: true, uptime: c === 29 ? 91.2 : 99 + r(), lastFrameAt: ago(c === 29 ? 12 * M : int(0, 3) * 1000),
    })
    if (ap && !ap.cameraId) ap.cameraId = `cam-${pad(c + 1)}`
  }

  // ---------- schedules / rules / requests ----------
  const schedules: Schedule[] = [
    { ...base('sch-office', 600 * D), name: 'Office hours', days: [1, 2, 3, 4, 5], start: '08:00', end: '20:00', excludeHolidays: true },
    { ...base('sch-24x7', 600 * D), name: '24 × 7', days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '23:59', excludeHolidays: false },
    { ...base('sch-extended', 600 * D), name: 'Extended weekdays', days: [1, 2, 3, 4, 5, 6], start: '07:00', end: '22:00', excludeHolidays: true },
    { ...base('sch-shift-night', 600 * D), name: 'Night shift', days: [0, 1, 2, 3, 4, 5, 6], start: '20:00', end: '08:00', excludeHolidays: false },
    { ...base('sch-vault', 600 * D), name: 'Vault window', days: [1, 2, 3, 4, 5], start: '10:00', end: '16:00', excludeHolidays: true },
  ]
  const yr = new Date(now).getFullYear()
  const holidays: Holiday[] = [['Republic Day', `${yr + 1}-01-26`], ['Holi', `${yr + 1}-03-14`], ['Independence Day', `${yr + 1}-08-15`], ['Durga Puja (Saptami)', `${yr + 1}-10-18`], ['Durga Puja (Dashami)', `${yr + 1}-10-21`], ['Christmas', `${yr}-12-25`]].map(([name, date], k) => ({ ...base(`hol-${k}`, 300 * D), name, date }))
  const zid = (code: string) => `zn-${code.toLowerCase()}`
  const rules: AccessRule[] = [
    { ...base('rule-all', 500 * D), name: 'All staff — common areas', zoneIds: ['G-MAIN', 'G-2', 'TA-LOB', 'TB-LOB', 'TB-CAF', 'TA-C1A', 'TA-C2B', 'TB-C2C', 'P1', 'P2', 'MP-A', 'MP-B', 'TA-MED'].map(zid), targetType: 'role', targetValues: ['employee', 'reporting_manager', 'department_head', 'security_officer', 'security_supervisor', 'receptionist', 'cso', 'institution_admin', 'super_admin', 'auditor', 'dpo', 'emergency_officer'], scheduleId: 'sch-extended', validFrom: ago(500 * D), validTo: null, approvalsRequired: 1, approvals: ['Ananya Rao'], status: 'active' },
    { ...base('rule-fin', 400 * D), name: 'Finance — floor access', zoneIds: [zid('TA-FIN')], targetType: 'department', targetValues: ['dep-fin', 'dep-fin-ap'], scheduleId: 'sch-office', validFrom: ago(400 * D), validTo: null, approvalsRequired: 1, approvals: ['Lakshmi Iyer'], status: 'active' },
    { ...base('rule-frec', 400 * D), name: 'Finance Records — managers & accountants', zoneIds: [zid('TA-FREC')], targetType: 'designation', targetValues: ['Finance Manager', 'Senior Accountant'], scheduleId: 'sch-office', validFrom: ago(400 * D), validTo: null, approvalsRequired: 2, approvals: ['Lakshmi Iyer', 'Sudipto Mitra'], status: 'active' },
    { ...base('rule-it', 400 * D), name: 'IT floor', zoneIds: [zid('TA-IT')], targetType: 'department', targetValues: ['dep-it'], scheduleId: 'sch-extended', validFrom: ago(400 * D), validTo: null, approvalsRequired: 1, approvals: ['Arjun Banerjee'], status: 'active' },
    { ...base('rule-net', 400 * D), name: 'Network room — engineers', zoneIds: [zid('TA-NET'), zid('AX-DC')], targetType: 'designation', targetValues: ['Network Engineer', 'Systems Engineer', 'Data Centre Lead', 'DC Engineer'], scheduleId: 'sch-24x7', validFrom: ago(400 * D), validTo: null, approvalsRequired: 2, approvals: ['Arjun Banerjee', 'Sudipto Mitra'], status: 'active' },
    { ...base('rule-sec', 400 * D), name: 'Security — all zones', zoneIds: zones.filter((z) => z.classification !== 'private').map((z) => z.id), targetType: 'department', targetValues: ['dep-sec', 'dep-sec-gate'], scheduleId: 'sch-24x7', validFrom: ago(400 * D), validTo: null, approvalsRequired: 2, approvals: ['Sudipto Mitra', 'Ananya Rao'], status: 'active' },
    { ...base('rule-vault', 300 * D), name: 'Treasury vault', zoneIds: [zid('TA-VLT')], targetType: 'department', targetValues: ['dep-trs'], scheduleId: 'sch-vault', validFrom: ago(300 * D), validTo: null, approvalsRequired: 2, approvals: ['Sudipto Mitra', 'Lakshmi Iyer'], status: 'active' },
    { ...base('rule-hr', 300 * D), name: 'HR floor', zoneIds: [zid('TA-HR')], targetType: 'department', targetValues: ['dep-hr'], scheduleId: 'sch-office', validFrom: ago(300 * D), validTo: null, approvalsRequired: 1, approvals: ['Ananya Rao'], status: 'active' },
    { ...base('rule-ops', 300 * D), name: 'Operations floor', zoneIds: [zid('TB-OPS')], targetType: 'department', targetValues: ['dep-ops'], scheduleId: 'sch-shift-night', validFrom: ago(300 * D), validTo: null, approvalsRequired: 1, approvals: ['Ananya Rao'], status: 'active' },
    { ...base('rule-lab', 300 * D), name: 'Analytics lab', zoneIds: [zid('TB-LAB')], targetType: 'department', targetValues: ['dep-rnd'], scheduleId: 'sch-extended', validFrom: ago(300 * D), validTo: null, approvalsRequired: 1, approvals: ['Ananya Rao'], status: 'active' },
    { ...base('rule-legal', 300 * D), name: 'Legal & archives', zoneIds: [zid('TA-LGL'), zid('AX-ARC')], targetType: 'department', targetValues: ['dep-lgl'], scheduleId: 'sch-office', validFrom: ago(300 * D), validTo: null, approvalsRequired: 1, approvals: ['Ananya Rao'], status: 'active' },
    { ...base('rule-fac', 300 * D), name: 'Facilities — plant rooms', zoneIds: [zid('AX-UPS'), zid('AX-STR'), zid('G-SVC')], targetType: 'department', targetValues: ['dep-fac'], scheduleId: 'sch-24x7', validFrom: ago(300 * D), validTo: null, approvalsRequired: 2, approvals: ['Sudipto Mitra', 'Debashis Saha'], status: 'active' },
    { ...base('rule-board', 30 * D), name: 'Board room — leadership', zoneIds: [zid('TA-BRD')], targetType: 'role', targetValues: ['department_head', 'cso', 'institution_admin', 'super_admin'], scheduleId: 'sch-office', validFrom: ago(30 * D), validTo: null, approvalsRequired: 2, approvals: ['Ananya Rao'], status: 'pending_approval' },
  ]
  const accessRequests: AccessRequest[] = [
    { ...base('arq-1', 2 * H), personId: employees[25].id, zoneId: zid('TA-FREC'), from: ago(-1 * H), to: ago(-5 * H), justification: 'Quarter-end reconciliation of vendor files with audit team', status: 'pending', approverId: emp('p-head').id, decidedAt: null, decisionNote: null },
    { ...base('arq-2', 5 * H), personId: employees[40].id, zoneId: zid('TA-NET'), from: ago(-20 * H), to: ago(-26 * H), justification: 'Replace failed core switch PSU (ticket INC-88421)', status: 'pending', approverId: emp('p-super').id, decidedAt: null, decisionNote: null },
    { ...base('arq-3', 26 * H), personId: employees[52].id, zoneId: zid('TB-LAB'), from: ago(20 * H), to: ago(-50 * H), justification: 'Joint model review with Analytics team', status: 'approved', approverId: emp('p-admin').id, decidedAt: ago(24 * H), decisionNote: 'Approved for 3 days' },
    { ...base('arq-4', 3 * D), personId: employees[67].id, zoneId: zid('TA-VLT'), from: ago(2 * D), to: ago(2 * D - 2 * H), justification: 'Cash count observation', status: 'rejected', approverId: emp('p-cso').id, decidedAt: ago(2.5 * D), decisionNote: 'Vault access limited to Treasury; request escort instead' },
    { ...base('arq-5', 7 * H), personId: emp('p-employee').id, zoneId: zid('TA-BRD'), from: ago(-30 * H), to: ago(-33 * H), justification: 'Present Q3 forecast to the board', status: 'pending', approverId: emp('p-head').id, decidedAt: null, decisionNote: null },
  ]

  // ---------- vehicles & parking ----------
  const vehicles: Vehicle[] = []
  const usedPlates = new Set<string>()
  const mkPlate = () => {
    if (r() < 0.08) return `${pad(int(21, 25))} BH ${int(1000, 9999)} ${String.fromCharCode(65 + int(0, 25))}${String.fromCharCode(65 + int(0, 25))}`
    const st = pick(STATE_CODES)
    return `${st} ${pad(int(1, 30))} ${String.fromCharCode(65 + int(0, 25))}${String.fromCharCode(65 + int(0, 25))} ${int(1000, 9999)}`
  }
  vehicles.push({ ...base('veh-ananya', 400 * D), plate: 'WB 02 AB 1234', make: 'Hyundai', model: 'Creta', color: 'White', kind: 'suv', ownerIds: [emp('p-admin').id], status: 'authorised', validTill: ago(-300 * D), parkingAreaId: 'pa-p1', schedule: 'any_time' })
  usedPlates.add('WB 02 AB 1234')
  while (vehicles.length < 160) {
    const plate = mkPlate()
    if (usedPlates.has(plate)) continue
    usedPlates.add(plate)
    const [make, model] = pick(CAR_MAKES)
    const owner = employees[int(0, employees.length - 1)]
    vehicles.push({ ...base(`veh-${pad(vehicles.length, 3)}`, int(30, 800) * D), plate, make, model, color: pick(COLORS), kind: model === 'Activa' || model === 'Classic 350' ? 'two_wheeler' : ['Creta', 'XUV700', 'Seltos', 'Hector', 'Innova Crysta'].includes(model) ? 'suv' : 'car', ownerIds: [owner.id], status: r() < 0.04 ? 'suspended' : r() < 0.02 ? 'blocked' : 'authorised', validTill: ago(-int(10, 400) * D), parkingAreaId: pick(['pa-p1', 'pa-p2']), schedule: pick(['any_time', 'office_hours', 'weekdays']) })
  }
  const mkBays = (prefix: string, n: number, occ: number): ParkingArea['bays'] =>
    Array.from({ length: n }, (_, k) => {
      const roll = r()
      const status: ParkingArea['bays'][number]['status'] = k < 4 ? 'reserved' : roll < occ ? 'occupied' : roll > 0.97 ? 'blocked' : 'free'
      return { id: `${prefix}-${pad(k + 1)}`, code: `${prefix}-${pad(k + 1)}`, status, plate: status === 'occupied' ? vehicles[int(0, 159)].plate : null, reservedFor: k < 4 ? pick(['CSO', 'Board', 'Visitor VIP', 'EV charging']) : null }
    })
  const parkingAreas: ParkingArea[] = [
    { ...base('pa-p1', 700 * D), name: 'Basement P1', level: 'B1', kind: 'employee', bays: mkBays('B', 60, 0.78) },
    { ...base('pa-p2', 700 * D), name: 'Basement P2', level: 'B2', kind: 'employee', bays: mkBays('C', 72, 0.64) },
    { ...base('pa-pv', 700 * D), name: 'Visitor parking', level: 'G', kind: 'visitor', bays: mkBays('V', 24, 0.42) },
    { ...base('pa-vip', 700 * D), name: 'VIP & leadership', level: 'G', kind: 'vip', bays: mkBays('L', 12, 0.5) },
  ]
  const gates = accessPoints.filter((a) => a.kind === 'barrier')
  const vehicleSessions: VehicleSession[] = []
  for (let k = 0; k < 70; k++) {
    const v = k === 0 ? vehicles[0] : vehicles[int(1, 159)]
    const occN = int(0, 3)
    const occupants: VehicleSession['occupants'] = [{ seat: 'driver', personId: v.ownerIds[0], visitId: null, confidence: 0.86 + r() * 0.13, quality: 0.8 + r() * 0.2, status: 'verified' }]
    const seats: VehicleSession['occupants'][number]['seat'][] = ['front', 'rear_left', 'rear_right']
    let status: VehicleSession['status'] = 'allowed'
    const reasons: string[] = []
    for (let s = 0; s < occN; s++) {
      const roll = r()
      if (k % 9 === 3 && s === 0) { occupants.push({ seat: seats[s], personId: null, visitId: null, confidence: 0.31, quality: 0.74, status: 'unknown' }); status = 'manual_review'; reasons.push('Unidentified passenger') }
      else if (k % 11 === 5 && s === 0) { occupants.push({ seat: seats[s], personId: employees[int(0, 119)].id, visitId: null, confidence: 0.62, quality: 0.41, status: 'low_confidence', note: 'Partial face, low light' }); status = 'manual_review'; reasons.push('Low-confidence face') }
      else occupants.push({ seat: seats[s], personId: employees[int(0, 119)].id, visitId: null, confidence: 0.85 + roll * 0.14, quality: 0.8 + r() * 0.2, status: 'verified' })
    }
    if (v.status !== 'authorised') { status = 'denied'; reasons.push(`Vehicle ${v.status}`) }
    if (k > 3 && status === 'manual_review' && r() < 0.6) { status = r() < 0.7 ? 'manual_approved' : 'denied' }
    vehicleSessions.push({
      ...base(`vs-${pad(k + 1, 3)}`, k * 37 * M), vehicleId: v.id, plate: v.plate, plateConfidence: 0.9 + r() * 0.09, gateId: gates[k % gates.length]?.id ?? gates[0].id, at: ago(k * 37 * M + int(0, 30) * M), direction: k % 5 === 4 ? 'out' : 'in', occupants, status, reasons,
      decidedBy: status === 'manual_approved' || (status === 'denied' && reasons.length && v.status === 'authorised') ? 'Manish Paul' : null, decisionNote: status === 'manual_approved' ? 'Verified ID card at window' : null,
      bayId: status === 'allowed' || status === 'manual_approved' ? `B-${pad(int(5, 60))}` : null, image: 1, exitAt: k > 20 && r() < 0.5 ? ago(k * 20 * M) : null,
    })
  }
  // pending unknown passenger at top
  vehicleSessions.unshift({ ...base('vs-live-1', 2 * M), vehicleId: vehicles[7].id, plate: vehicles[7].plate, plateConfidence: 0.97, gateId: gates[0].id, at: ago(2 * M), direction: 'in', occupants: [{ seat: 'driver', personId: vehicles[7].ownerIds[0], visitId: null, confidence: 0.95, quality: 0.93, status: 'verified' }, { seat: 'rear_left', personId: null, visitId: null, confidence: 0.28, quality: 0.71, status: 'unknown' }], status: 'manual_review', reasons: ['Unidentified passenger'], decidedBy: null, decisionNote: null, bayId: null, image: 1, exitAt: null })

  // ---------- visitors ----------
  const companies = ['Deloitte', 'KPMG', 'Tata Consultancy Services', 'Wipro', 'Infosys', 'HDFC Bank', 'Siemens', 'L&T', 'Ernst & Young', 'Accenture', 'Cisco', 'Schneider Electric', 'ICICI Bank', 'PwC']
  const visitors: Visitor[] = []
  for (let k = 0; k < 46; k++) {
    const name = `${pick(FIRST)} ${pick(LAST)}`
    visitors.push({ ...base(`vis-${pad(k + 1, 3)}`, int(1, 300) * D), name, phone: `+91 9${int(100000000, 999999999)}`, email: name.toLowerCase().replace(' ', '.') + '@' + pick(['gmail.com', 'outlook.com', 'company.in']), company: pick(companies), idType: pick(['Aadhaar', 'PAN', 'Passport', 'Driving Licence']), idLast4: String(int(1000, 9999)), watchlist: k === 17, watchlistNote: k === 17 ? 'Barred after 2025 trespass incident — contact Security' : undefined, visits: int(1, 9) })
  }
  const today = new Date(now)
  const dstr = (off: number) => { const d = new Date(today); d.setDate(d.getDate() + off); return d.toISOString().slice(0, 10) }
  const visits: Visit[] = []
  const passCode = () => `SPD-${int(100000, 999999)}`
  const vstat: Visit['status'][] = ['checked_in', 'checked_in', 'checked_in', 'approved', 'approved', 'pending', 'pending', 'checked_out', 'checked_out', 'checked_out', 'rejected', 'expired']
  for (let k = 0; k < 40; k++) {
    const off = k < 24 ? 0 : k < 30 ? 1 : -int(1, 12)
    const status: Visit['status'] = off > 0 ? (k % 2 ? 'approved' : 'pending') : off < 0 ? (k % 4 === 0 ? 'expired' : 'checked_out') : vstat[k % vstat.length]
    const startH = int(9, 15)
    const host = employees[int(0, 119)]
    visits.push({
      ...base(`vt-${pad(k + 1, 3)}`, int(1, 5) * D), visitorId: visitors[k % visitors.length].id, hostId: k === 0 ? emp('p-admin').id : host.id, purpose: pick(['Audit meeting', 'Vendor presentation', 'Interview', 'Maintenance visit', 'Contract signing', 'Product demo', 'Site inspection']),
      date: dstr(off), start: `${pad(startH)}:00`, end: `${pad(startH + int(1, 4))}:00`, zoneIds: [zid('TA-LOB'), pick([zid('TA-C1A'), zid('TA-C2B'), zid('TB-C2C'), zid('TA-FIN'), zid('TA-HR')])], status,
      escortId: k % 6 === 0 ? emp('p-officer').id : null, passCode: passCode(), passSentVia: ['sms', 'email'], checkInAt: status === 'checked_in' || status === 'checked_out' ? ago(int(30, 300) * M) : null, checkOutAt: status === 'checked_out' ? ago(int(5, 25) * M) : null, vehiclePlate: k % 7 === 0 ? mkPlate() : null,
    })
  }
  visits[0].visitorId = visitors[3].id

  // ---------- presence ----------
  const presence: Presence[] = []
  employees.forEach((e, k) => {
    if (e.status !== 'active' || k % 7 === 6) return
    const z = zones[int(3, 27)]
    const zone = z.classification === 'private' ? zones[3] : z
    presence.push({ ...base(`pr-${e.id}`, int(1, 120) * M), personId: e.id, visitId: null, zoneId: zone.id, at: ago(int(1, 120) * M), ...pick([{ confidence: 'confirmed', source: 'Access point' }, { confidence: 'confirmed', source: 'Face camera' }, { confidence: 'detected', source: 'Face camera' }, { confidence: 'detected', source: 'BLE beacon' }, { confidence: 'estimated', source: 'Wi-Fi' }] as const) })
  })
  visits.filter((v) => v.status === 'checked_in').forEach((v) => presence.push({ ...base(`pr-v-${v.id}`, 20 * M), personId: null, visitId: v.id, zoneId: v.zoneIds[1] ?? v.zoneIds[0], at: ago(int(2, 60) * M), confidence: 'detected', source: 'Face camera' }))

  // ---------- incidents ----------
  const incT = (title: string, type: Incident['type'], severity: Incident['severity'], status: Incident['status'], zoneCode: string, camIdx: number, persons: string[], agoMs: number, desc: string): Incident => {
    const n = 1042 - incidents.length
    return {
      ...base(`inc-${n}`, agoMs), number: n, title, description: desc, type, severity, status, zoneId: zid(zoneCode), cameraId: `cam-${pad(camIdx)}`, personIds: persons, assigneeId: status === 'open' ? null : emp('p-supervisor').id, escalationLevel: severity === 'critical' && status === 'open' ? 1 : 0, slaDue: ago(agoMs - (severity === 'critical' ? 15 : severity === 'high' ? 60 : 240) * M),
      timeline: [
        { at: ago(agoMs), actor: 'SecuredPD AI', kind: 'created', text: desc },
        ...(status !== 'open' ? [{ at: ago(agoMs - 3 * M), actor: 'Rajesh Ghosh', kind: 'status' as const, text: `Status changed to ${status.replace('_', ' ')}` }] : []),
      ],
      clipIds: [], source: 'Video analytics',
    }
  }
  const incidents: Incident[] = []
  incidents.push(incT('Unauthorised companion entered Finance Records', 'unauthorised_companion', 'critical', 'open', 'TA-FREC', 14, [emp('p-employee').id], 6 * M, 'Vikram Sen badged into Finance Records (Door 3). Camera counted 2 people; second person not identified and has no permission for this zone.'))
  incidents.push(incT('Tailgating at Tower A turnstile', 'tailgating', 'high', 'acknowledged', 'TA-LOB', 4, [employees[48].id], 38 * M, '3 people passed on a single credential at Tower A Lobby turnstile 2.'))
  incidents.push(incT('Unknown person on Operations floor', 'unknown_person', 'high', 'investigating', 'TB-OPS', 22, [], 64 * M, 'Face not matched to any enrolled identity or active visitor; last seen near Ops floor east exit.'))
  incidents.push(incT('Vehicle with unidentified passenger at Gate 2', 'vehicle_exception', 'medium', 'open', 'G-2', 2, [employees[vehicles[7].ownerIds[0] ? 9 : 9].id], 2 * M, 'Driver verified; rear-left passenger unidentified. Held at barrier for manual verification.'))
  incidents.push(incT('Camera obstructed — Finance Floor Cam 01', 'camera_failure', 'medium', 'open', 'TA-FIN', 14, [], 90 * M, 'Lens obstruction detected (frame variance dropped 96%).'))
  incidents.push(incT('Visitor outside approved area', 'visitor_violation', 'medium', 'confirmed', 'TA-IT', 10, [], 5 * H, 'Visitor R. Kapoor detected on IT floor; pass allows Tower A Lobby and Conference 1A only.'))
  incidents.push(incT('Impossible travel on user account', 'account_security', 'critical', 'investigating', 'TA-SCR', 6, [tanvi.id], 2.3 * H, 'Sign-ins from Kolkata and Frankfurt 36 minutes apart; session from Frankfurt still active.'))
  incidents.push(incT('Forced door — Facilities Store', 'restricted_zone', 'high', 'false_positive', 'AX-STR', 27, [], 9 * H, 'Door opened without credential; maintenance confirmed faulty door contact.'))
  incidents.push(incT('Repeated access denials — Network Room', 'restricted_zone', 'low', 'closed', 'TA-NET', 11, [employees[40].id], 26 * H, '4 denied attempts at Network Room door by Support Engineer within 5 minutes.'))
  incidents.push(incT('Loitering near UPS & Power Room', 'unknown_person', 'low', 'closed', 'AX-UPS', 26, [], 3 * D, 'Person loitered 6 minutes near restricted plant room door.'))
  incidents[2].timeline.push({ at: ago(50 * M), actor: 'Rajesh Ghosh', kind: 'comment', text: 'Officer dispatched to Ops floor east exit.' })
  incidents[6].timeline.push({ at: ago(2.2 * H), actor: 'Sudipto Mitra', kind: 'comment', text: 'Asked IT to force sign-out of the Frankfurt session if not confirmed by user.' })

  const clips: Clip[] = [
    { ...base('clip-1', 6 * M), cameraId: 'cam-14', label: 'Finance Records Door 3 — companion entry', from: ago(7 * M), to: ago(5 * M), incidentId: 'inc-1042', savedBy: 'SecuredPD AI', hash: 'b41f…9a2c', legalHold: true },
    { ...base('clip-2', 38 * M), cameraId: 'cam-04', label: 'Tower A turnstile 2 — tailgating', from: ago(39 * M), to: ago(37 * M), incidentId: 'inc-1041', savedBy: 'SecuredPD AI', hash: '77c0…13de', legalHold: false },
    { ...base('clip-3', 64 * M), cameraId: 'cam-22', label: 'Ops floor east — unknown person', from: ago(66 * M), to: ago(62 * M), incidentId: 'inc-1040', savedBy: 'Rajesh Ghosh', hash: '09ab…ff31', legalHold: false },
  ]
  incidents[0].clipIds = ['clip-1']; incidents[1].clipIds = ['clip-2']; incidents[2].clipIds = ['clip-3']

  // ---------- emergencies ----------
  const emergencies: Emergency[] = [
    { ...base('emg-1', 21 * D), kind: 'drill', title: 'Quarterly fire drill — Tower A', status: 'closed', scope: 'Tower A', startedAt: ago(21 * D), startedBy: 'Debashis Saha', closedAt: ago(21 * D - 18 * M), closeNote: 'All 612 occupants accounted for in 14m 32s.', safe: {}, overrides: [], notified: 612, musterPoints: ['Muster Point A', 'Muster Point B'] },
    { ...base('emg-2', 96 * D), kind: 'fire', title: 'Smoke alarm — Annexe UPS room', status: 'closed', scope: 'Annexe', startedAt: ago(96 * D), startedBy: 'Fire panel FP-2', closedAt: ago(96 * D - 31 * M), closeNote: 'False alarm: battery off-gassing. Annexe cleared in 9 minutes.', safe: {}, overrides: [], notified: 84, musterPoints: ['Muster Point B'] },
  ]

  // ---------- workstations & challenges ----------
  const workstations: Workstation[] = []
  for (let k = 0; k < 40; k++) {
    const dep = departments[k % 12]
    const user = employees.find((e, idx) => e.departmentId === dep.id && idx % 3 === k % 3)
    const inUse = k % 3 !== 2
    workstations.push({ ...base(`ws-${pad(k + 1, 3)}`, 400 * D), name: `${dep.code}-WS-${pad(k + 1, 3)}`, hostname: `${dep.code.toLowerCase()}-ws${pad(k + 1, 3)}.hq.local`, os: k % 5 === 0 ? 'macOS 15' : 'Windows 11 23H2', departmentId: dep.id, location: dep.floor, status: k === 7 ? 'offline' : inUse ? 'in_use' : 'locked', currentUserId: inUse && k !== 7 ? user?.id ?? null : null, sessionStartedAt: inUse ? ago(int(20, 400) * M) : null, policy: k % 10 === 9 ? 'password_allowed' : 'mobile_required', agentVersion: k % 8 === 0 ? '1.8.1' : '1.8.2' })
  }
  const challenges: Challenge[] = workstations.slice(0, 18).map((w, k) => ({ ...base(`chl-${k}`, k * 23 * M), workstationId: w.id, personId: w.currentUserId, status: k === 4 ? 'denied' : k === 9 ? 'expired' : 'approved', approvedAt: ago(k * 23 * M), deviceId: w.currentUserId ? `dev-ph-${w.currentUserId}` : null }))

  // ---------- notifications ----------
  const notifications: Notification[] = [
    { ...base('ntf-1', 6 * M), title: 'Critical incident #1042', body: 'Unauthorised companion entered Finance Records', kind: 'incident', read: false, href: '/incidents/inc-1042', forRoles: ['cso', 'security_supervisor', 'department_head', 'super_admin', 'institution_admin'] },
    { ...base('ntf-2', 14 * M), title: 'New device sign-in', body: `${rahul.name} signed in from Pixel 8 (not MDM-enrolled)`, kind: 'security', read: false, href: '/audit/risk', forRoles: ['cso', 'super_admin', 'institution_admin', 'auditor'] },
    { ...base('ntf-3', 2 * M), title: 'Vehicle held at Gate 2', body: 'Unidentified passenger — manual verification needed', kind: 'access', read: false, href: '/vehicles/sessions/vs-live-1', forRoles: ['security_officer', 'security_supervisor', 'cso'] },
    { ...base('ntf-4', 2 * H), title: 'Access request awaiting you', body: 'Board Room access for Vikram Sen', kind: 'access', read: false, href: '/zones/requests', forRoles: ['department_head', 'institution_admin'] },
    { ...base('ntf-5', 25 * M), title: 'Visitor arrived', body: 'R. Kapoor (Deloitte) checked in — host Ananya Rao', kind: 'visitor', read: true, href: '/visitors', forRoles: 'all' },
    { ...base('ntf-6', 2.4 * H), title: 'Impossible travel detected', body: `${tanvi.name}: Kolkata → Frankfurt in 36 min`, kind: 'security', read: false, href: '/audit/risk', forRoles: ['cso', 'super_admin', 'auditor', 'dpo'] },
    { ...base('ntf-7', 90 * M), title: 'Camera obstructed', body: 'Finance Floor · Cam 01 — lens obstruction', kind: 'system', read: true, href: '/cameras/cam-14', forRoles: ['cso', 'security_supervisor', 'super_admin'] },
  ]

  // ---------- misc admin ----------
  const ipRules: IpRule[] = [
    { ...base('ip-1', 300 * D), cidr: '10.20.0.0/16', label: 'HQ Campus LAN', addedBy: 'Arjun Banerjee' },
    { ...base('ip-2', 300 * D), cidr: '172.16.40.0/24', label: 'Corporate VPN pool', addedBy: 'Arjun Banerjee' },
    { ...base('ip-3', 120 * D), cidr: '103.21.58.0/24', label: 'Branch office — Salt Lake', addedBy: 'Sudipto Mitra' },
    { ...base('ip-loopback', 120 * D), cidr: '127.0.0.0/8', label: 'This computer (local demo)', addedBy: 'Arjun Banerjee' },
  ]
  const breakGlass: BreakGlass[] = [
    { ...base('bg-1', 12 * D), requesterId: emp('p-super').id, reason: 'VPN outage — urgent revocation of a lost device', minutes: 30, ip: '49.37.12.88', status: 'expired', decidedBy: 'Sudipto Mitra', expiresAt: ago(12 * D - 30 * M) },
  ]
  const reportRuns: ReportRun[] = [
    { ...base('rr-1', 1 * D), type: 'access', name: 'Access decisions — last 7 days', filters: { range: '7d' }, rows: 18422, format: 'csv', by: 'Sudipto Mitra' },
    { ...base('rr-2', 3 * D), type: 'incidents', name: 'Incident summary — November', filters: { month: 'Nov' }, rows: 61, format: 'pdf', by: 'Rajesh Ghosh' },
    { ...base('rr-3', 6 * D), type: 'logins', name: 'Login activity — admins', filters: { role: 'admins' }, rows: 1204, format: 'csv', by: 'Kunal Mehta' },
  ]
  const reportSchedules: ReportSchedule[] = [
    { ...base('rs-1', 60 * D), type: 'incidents', name: 'Daily incident digest', frequency: 'daily', time: '08:00', recipients: ['cso@hqcampus.in', 'security.supervisors@hqcampus.in'], format: 'pdf', active: true },
    { ...base('rs-2', 60 * D), type: 'visitors', name: 'Weekly visitor register', frequency: 'weekly', time: '09:00', recipients: ['admin@hqcampus.in'], format: 'csv', active: true },
    { ...base('rs-3', 30 * D), type: 'audit', name: 'Monthly deleted-records review', frequency: 'monthly', time: '10:00', recipients: ['audit@hqcampus.in', 'dpo@hqcampus.in'], format: 'pdf', active: false },
  ]
  const apiKeys: ApiKey[] = [
    { ...base('key-1', 200 * D), name: 'HRMS sync (SuccessFactors)', prefix: 'spd_live_7Hq2', scopes: ['employees:write', 'departments:write'], lastUsed: ago(40 * M), status: 'active' },
    { ...base('key-2', 150 * D), name: 'SIEM connector (Sentinel)', prefix: 'spd_live_Kx91', scopes: ['audit:read', 'events:read'], lastUsed: ago(1 * M), status: 'active' },
    { ...base('key-3', 400 * D), name: 'Legacy VMS bridge', prefix: 'spd_live_0aPz', scopes: ['cameras:read'], lastUsed: ago(90 * D), status: 'revoked' },
  ]
  const restoreRequests: RestoreRequest[] = []

  // ---------- settings ----------
  const allRoles: Role[] = ['super_admin', 'institution_admin', 'cso', 'security_supervisor', 'security_officer', 'department_head', 'reporting_manager', 'employee', 'receptionist', 'auditor', 'emergency_officer', 'dpo']
  const mx = (vals: Partial<Record<Role, 'full' | 'read' | 'scoped' | 'self' | 'none'>>) => Object.fromEntries(allRoles.map((ro) => [ro, vals[ro] ?? 'none'])) as Record<Role, 'full' | 'read' | 'scoped' | 'self' | 'none'>
  const settings: Settings = {
    institution: { name: 'HQ Campus — Integrated Security', shortName: 'HQ Campus', timezone: 'Asia/Kolkata (IST, UTC+05:30)', address: 'Plot 14, Sector V, Salt Lake, Kolkata 700091', logoText: 'HQ' },
    facilities: [{ id: 'fac-hq', name: 'HQ Campus', city: 'Kolkata', buildings: [{ id: 'b-ta', name: 'Tower A', floors: ['G', '1', '2', '3', '4', 'R'] }, { id: 'b-tb', name: 'Tower B', floors: ['G', '1', '2'] }, { id: 'b-ax', name: 'Annexe', floors: ['G', '1'] }, { id: 'b-pk', name: 'Parking', floors: ['G', 'B1', 'B2'] }, { id: 'b-pr', name: 'Perimeter', floors: ['G'] }] }],
    thresholds: { faceMatch: 0.8, liveness: 0.7, quality: 0.6, alpr: 0.85, tailgatingWindowSec: 4 },
    security: { sessionIdleMinutes: 15, maxConcurrentSessions: 2, mobileRequiredForWorkstations: true, adminIpAllowlistEnabled: true, bulkDeleteThreshold: 20, impossibleTravelKmh: 900, offHoursStart: '21:00', offHoursEnd: '07:00' },
    retention: [{ category: 'Audit trail', days: 2555, legalHold: false }, { category: 'Login history', days: 730, legalHold: false }, { category: 'Access decisions', days: 1095, legalHold: false }, { category: 'Video (non-event)', days: 30, legalHold: false }, { category: 'Video evidence', days: 2555, legalHold: true }, { category: 'Named location history', days: 90, legalHold: false }, { category: 'Visitor records', days: 365, legalHold: false }, { category: 'Biometric templates (after exit)', days: 30, legalHold: false }, { category: 'Gate captures', days: 30, legalHold: false }],
    integrations: [
      { kind: 'hrms', name: 'SAP SuccessFactors', enabled: true, status: 'connected', config: { url: 'https://api.successfactors.com/hqcampus', schedule: 'Every 30 min' }, lastSync: ago(40 * M) },
      { kind: 'entra', name: 'Microsoft Entra ID', enabled: true, status: 'connected', config: { tenant: 'hqcampus.onmicrosoft.com', groupsSync: 'Enabled' }, lastSync: ago(12 * M) },
      { kind: 'ldap', name: 'On-prem Active Directory', enabled: false, status: 'disabled', config: { host: 'ldaps://dc01.hq.local:636', baseDn: 'DC=hq,DC=local' }, lastSync: null },
      { kind: 'mdm', name: 'Microsoft Intune', enabled: true, status: 'connected', config: { tenant: 'hqcampus', compliancePolicy: 'SecuredPD-Phones' }, lastSync: ago(25 * M) },
      { kind: 'siem', name: 'Microsoft Sentinel', enabled: true, status: 'connected', config: { workspace: 'law-hq-security', format: 'CEF' }, lastSync: ago(1 * M) },
      { kind: 'sms', name: 'MSG91 SMS', enabled: true, status: 'connected', config: { sender: 'HQSECR', route: 'Transactional' }, lastSync: ago(3 * M) },
      { kind: 'email', name: 'SMTP relay', enabled: true, status: 'connected', config: { host: 'smtp.hq.local', from: 'security@hqcampus.in' }, lastSync: ago(3 * M) },
      { kind: 'push', name: 'FCM / APNs', enabled: true, status: 'connected', config: { project: 'securedpd-hq' }, lastSync: ago(1 * M) },
      { kind: 'vms', name: 'Milestone XProtect VMS', enabled: true, status: 'error', config: { host: 'vms01.hq.local', port: '443' }, lastSync: ago(3 * H) },
    ],
    escalation: [
      { id: 'esc-critical', severity: 'critical', steps: [{ afterMinutes: 0, notifyRoles: ['security_supervisor', 'cso'], channels: ['push', 'sms'] }, { afterMinutes: 5, notifyRoles: ['department_head', 'institution_admin'], channels: ['push', 'call'] }, { afterMinutes: 15, notifyRoles: ['super_admin'], channels: ['call', 'email'] }] },
      { id: 'esc-high', severity: 'high', steps: [{ afterMinutes: 0, notifyRoles: ['security_supervisor'], channels: ['push'] }, { afterMinutes: 15, notifyRoles: ['cso'], channels: ['push', 'sms'] }] },
      { id: 'esc-medium', severity: 'medium', steps: [{ afterMinutes: 0, notifyRoles: ['security_officer'], channels: ['push'] }, { afterMinutes: 60, notifyRoles: ['security_supervisor'], channels: ['push', 'email'] }] },
      { id: 'esc-low', severity: 'low', steps: [{ afterMinutes: 0, notifyRoles: ['security_officer'], channels: ['push'] }] },
    ],
    notifications: ['Critical incident', 'High incident', 'Vehicle held at gate', 'Visitor arrived', 'Access request', 'New device sign-in', 'Impossible travel', 'Bulk deletion', 'Camera offline', 'Evacuation started'].map((event, k) => ({ event, push: true, email: k % 3 !== 2, sms: k < 2 || event === 'Evacuation started' })),
    appearance: { liveScreensDark: true, reduceMotion: false, density: 'comfortable' },
    roleMatrix: {
      'Manage tenants': mx({ super_admin: 'full', auditor: 'read' }),
      'Employees & devices': mx({ super_admin: 'read', institution_admin: 'full', cso: 'read', security_supervisor: 'read', security_officer: 'read', department_head: 'scoped', reporting_manager: 'scoped', employee: 'self', auditor: 'read', dpo: 'read' }),
      'Zones & rules': mx({ super_admin: 'read', institution_admin: 'full', cso: 'full', security_supervisor: 'read', security_officer: 'read', department_head: 'scoped', employee: 'self', auditor: 'read' }),
      'Approve temporary access': mx({ institution_admin: 'full', cso: 'full', department_head: 'full', reporting_manager: 'scoped' }),
      'Live monitoring': mx({ super_admin: 'read', institution_admin: 'full', cso: 'full', security_supervisor: 'full', security_officer: 'full', department_head: 'scoped', emergency_officer: 'read' }),
      'Manual gate decisions': mx({ cso: 'full', security_supervisor: 'full', security_officer: 'full' }),
      Incidents: mx({ super_admin: 'read', institution_admin: 'full', cso: 'full', security_supervisor: 'full', security_officer: 'full', department_head: 'scoped', auditor: 'read' }),
      'Footage & evidence': mx({ institution_admin: 'read', cso: 'full', security_supervisor: 'full', security_officer: 'scoped', auditor: 'read', dpo: 'read' }),
      Visitors: mx({ institution_admin: 'full', cso: 'full', security_supervisor: 'full', security_officer: 'read', receptionist: 'full', employee: 'self', department_head: 'scoped' }),
      'Emergency initiation': mx({ institution_admin: 'full', cso: 'full', emergency_officer: 'full' }),
      'Audit trail & activity': mx({ super_admin: 'read', institution_admin: 'read', cso: 'read', employee: 'self', auditor: 'full', dpo: 'read' }),
      'Restore deleted records': mx({ institution_admin: 'full', super_admin: 'full' }),
      'IP allowlist / break-glass': mx({ institution_admin: 'full', cso: 'full', auditor: 'read' }),
      'Retention policies': mx({ auditor: 'read', dpo: 'full' }),
      ...buildMatrixDefaults(),
    },
  }

  // ---------- floor plans: every zone, door, camera and person gets a place on a drawing ----------
  const placed = installCampusPlans({ zones, accessPoints, cameras, presence }, ago(600 * D), r)

  const db: DBState = {
    version: 1, employees, departments, devices, sessions, logins, vehicles, vehicleSessions, parkingAreas, zones: placed.zones, accessPoints: placed.accessPoints, rules, schedules, holidays, accessRequests,
    cameras: placed.cameras, clips, incidents, visitors, visits, presence: placed.presence, emergencies, workstations, challenges, notifications, restoreRequests, risks, ipRules, breakGlass, reportRuns, reportSchedules, apiKeys,
    floorPlans: placed.floorPlans, audit: [], settings,
  }

  // ---------- seed audit history ----------
  const actors = personas.slice(0, 9)
  const acts: [string, string, (k: number) => { id: string; label: string }, string][] = [
    ['UPDATE', 'employee', (k) => ({ id: employees[k % 120].id, label: employees[k % 120].name }), 'designation'],
    ['CREATE', 'visit', (k) => ({ id: visits[k % 40].id, label: `${visitors[k % 46].name} (visit)` }), 'status'],
    ['APPROVE', 'access_request', () => ({ id: 'arq-3', label: 'Analytics lab access' }), 'status'],
    ['UPDATE', 'zone', (k) => ({ id: zones[k % zones.length].id, label: zones[k % zones.length].name }), 'capacity'],
    ['VIEW_SENSITIVE', 'clip', () => ({ id: 'clip-2', label: 'Tower A turnstile 2 — tailgating' }), ''],
    ['EXPORT', 'report', () => ({ id: 'rr-1', label: 'Access decisions — last 7 days' }), ''],
    ['UPDATE', 'vehicle', (k) => ({ id: vehicles[k % 160].id, label: vehicles[k % 160].plate }), 'parkingAreaId'],
    ['OVERRIDE', 'access_point', () => ({ id: 'ap-g-2-1', label: 'Gate 2 (Vehicles) · Barrier 1' }), 'mode'],
  ]
  const records: Omit<AuditRecord, 'seq' | 'prevHash' | 'hash'>[] = []
  for (let k = 0; k < 260; k++) {
    const a = actors[k % actors.length]
    const [action, type, ent, field] = acts[k % acts.length]
    const e = ent(k)
    records.push({ id: `aud-s-${k}`, at: ago((260 - k) * 41 * M), actor: { id: a.employeeId, name: a.name, role: a.role }, action, entity: { type, id: e.id, label: e.label }, changes: field ? [{ field, before: field === 'status' ? 'pending' : 'previous value', after: field === 'status' ? 'approved' : 'updated value' }] : [], reason: action === 'OVERRIDE' ? 'Ambulance entry' : null, ip: a.ip, geo: a.geo, deviceId: a.device.id, deviceLabel: a.device.label, site: a.site, result: 'success', sensitive: action === 'VIEW_SENSITIVE' || action === 'EXPORT' })
  }
  // deleted vehicles by P. Ghosh-like actor (bulk delete story)
  const deleter = { id: employees[44].id, name: employees[44].name, role: employees[44].role }
  for (let k = 0; k < 12; k++) {
    const v = vehicles[140 + k]
    v.deletedAt = ago((55 - k / 3) * M); v.deletedBy = deleter.name; v.deleteReason = 'Duplicate import from HRMS'
    records.push({ id: `aud-del-${k}`, at: v.deletedAt, actor: deleter, action: 'DELETE', entity: { type: 'vehicle', id: v.id, label: v.plate }, changes: [{ field: 'deletedAt', before: null, after: v.deletedAt }], reason: 'Duplicate import from HRMS', ip: '10.20.4.88', geo: { city: 'Kolkata', country: 'IN' }, deviceId: 'dev-ws-fac', deviceLabel: 'FAC-WS-008 · Windows 11', site: 'HQ Campus, Kolkata', result: 'success', sensitive: false })
  }
  const dv = visitors[30]
  dv.deletedAt = ago(3 * D); dv.deletedBy = 'Payel Dutta'; dv.deleteReason = 'Visitor asked for record removal (DPDP request #DP-112)'
  records.push({ id: 'aud-del-vis', at: dv.deletedAt, actor: { id: emp('p-reception').id, name: 'Payel Dutta', role: 'receptionist' }, action: 'DELETE', entity: { type: 'visitor', id: dv.id, label: dv.name }, changes: [], reason: dv.deleteReason, ip: '10.20.1.5', geo: { city: 'Kolkata', country: 'IN' }, deviceId: 'dev-p-reception', deviceLabel: 'Reception PC · Windows 11', site: 'HQ Campus, Kolkata', result: 'success', sensitive: false })
  records.sort((a, b) => a.at.localeCompare(b.at))
  let prev = 'GENESIS'
  db.audit = records.map((rec, k) => {
    const full = { ...rec, seq: k + 1, hashAlg: HASH_ALG, prevHash: prev, hash: '' } as AuditRecord
    full.hash = hashRecord(full)
    prev = full.hash
    return full
  })
  restoreRequests.push({ ...base('rq-1', 20 * M), auditId: 'aud-del-3', entityType: 'vehicle', entityId: vehicles[143].id, entityLabel: vehicles[143].plate, collection: 'vehicles', requestedBy: { id: emp('p-admin').id, name: 'Ananya Rao' }, note: 'This plate is not a duplicate — owner still active', status: 'pending', decidedBy: null, decidedAt: null })

  if (region === 'US') {
    // Translate a copy: the seed shares objects (e.g. the city geo table) that must stay Indian for the next build.
    const us = structuredClone({ db, personas })
    usLocalize(us.db, us.personas)
    return us
  }
  return { db, personas }
}

const MATRIX_ROLES: Role[] = ['super_admin', 'institution_admin', 'cso', 'security_supervisor', 'security_officer', 'department_head', 'reporting_manager', 'employee', 'receptionist', 'auditor', 'emergency_officer', 'dpo']
type Lvl = 'full' | 'read' | 'scoped' | 'self' | 'none'
/** Modules added when permissions became server-enforced; also used to upgrade older databases. */
export function buildMatrixDefaults(): Record<string, Record<Role, Lvl>> {
  const mx = (vals: Partial<Record<Role, Lvl>>) => Object.fromEntries(MATRIX_ROLES.map((ro) => [ro, vals[ro] ?? 'none'])) as Record<Role, Lvl>
  return {
    'Vehicles & parking': mx({ institution_admin: 'full', cso: 'full', security_supervisor: 'full', security_officer: 'read', auditor: 'read' }),
    'Cameras & workstations': mx({ super_admin: 'read', institution_admin: 'full', cso: 'full', security_supervisor: 'read', security_officer: 'read', auditor: 'read' }),
    'Settings & integrations': mx({ super_admin: 'full', institution_admin: 'full', cso: 'read', auditor: 'read', dpo: 'read' }),
    Reports: mx({ super_admin: 'read', institution_admin: 'full', cso: 'full', security_supervisor: 'read', department_head: 'scoped', auditor: 'full', dpo: 'read' }),
  }
}
