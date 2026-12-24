export type ID = string

export interface Base {
  id: ID
  createdAt: string
  updatedAt: string
  deletedAt?: string | null
  deletedBy?: string | null
  deleteReason?: string | null
}

export type Role =
  | 'super_admin'
  | 'institution_admin'
  | 'cso'
  | 'security_supervisor'
  | 'security_officer'
  | 'department_head'
  | 'reporting_manager'
  | 'employee'
  | 'receptionist'
  | 'auditor'
  | 'emergency_officer'
  | 'dpo'
  /** Automated server work (simulation, scheduled jobs, device ingest). Never a person; never signs in. */
  | 'system'

export type EmployeeStatus = 'active' | 'suspended' | 'terminated' | 'on_leave'
export type BiometricStatus = 'enrolled' | 'pending' | 're_enrol' | 'failed'
export type Clearance = 'general' | 'restricted' | 'high_security'

export interface Employee extends Base {
  empId: string
  name: string
  email: string
  phone: string
  departmentId: ID
  designation: string
  managerId: ID | null
  role: Role
  status: EmployeeStatus
  statusReason?: string
  biometricStatus: BiometricStatus
  faceRefs: number
  livenessScore: number
  joinedAt: string
  site: string
  clearance: Clearance
  avatarHue: number
  consentAt: string | null
}

export interface Department extends Base {
  name: string
  code: string
  parentId: ID | null
  headId: ID | null
  color: string
  floor: string
}

export type DeviceStatus = 'active' | 'revoked' | 'lost' | 'pending'
export interface Device extends Base {
  userId: ID
  kind: 'phone' | 'workstation' | 'tablet'
  model: string
  os: string
  appVersion: string
  mdmSerial: string | null
  imei: string | null
  attestation: 'passed' | 'failed' | 'pending'
  rooted: boolean
  mdmEnrolled: boolean
  status: DeviceStatus
  firstSeen: string
  lastSeen: string
  lastIp: string
  bindingCode?: string | null
}

export interface Geo {
  city: string
  region: string
  country: string
  asn: string
  lat: number
  lng: number
}

export type Channel = 'web' | 'mobile' | 'workstation'
export interface Session extends Base {
  userId: ID
  channel: Channel
  deviceId: ID | null
  ip: string
  geo: Geo
  userAgent: string
  startedAt: string
  lastActivity: string
  endedAt: string | null
  endReason: string | null
  endedBy: string | null
}

export interface LoginEvent extends Base {
  userId: ID | null
  username: string
  at: string
  result: 'success' | 'failed'
  reason: string | null
  method: 'passkey' | 'mobile_approval' | 'password_otp' | 'sso'
  channel: Channel
  ip: string
  geo: Geo
  userAgent: string
  deviceId: ID | null
  deviceLabel: string
  risk: string[]
}

export type VehicleStatus = 'authorised' | 'suspended' | 'blocked'
export interface Vehicle extends Base {
  plate: string
  make: string
  model: string
  color: string
  kind: 'car' | 'suv' | 'two_wheeler' | 'van' | 'truck'
  ownerIds: ID[]
  status: VehicleStatus
  statusReason?: string
  validTill: string
  parkingAreaId: ID | null
  schedule: 'any_time' | 'office_hours' | 'weekdays'
}

export type OccupantStatus = 'verified' | 'unknown' | 'low_confidence' | 'visitor'
export interface Occupant {
  seat: 'driver' | 'front' | 'rear_left' | 'rear_right' | 'rear_middle'
  personId: ID | null
  visitId: ID | null
  confidence: number
  quality: number
  status: OccupantStatus
  note?: string
  /** Encrypted face crop kept for the officer's review (unverified faces only); deleted when decided. */
  captureId?: string | null
}
export type VehicleSessionStatus = 'allowed' | 'manual_review' | 'denied' | 'manual_approved' | 'exited'
export interface VehicleSession extends Base {
  vehicleId: ID | null
  plate: string
  plateConfidence: number
  gateId: ID
  at: string
  direction: 'in' | 'out'
  occupants: Occupant[]
  status: VehicleSessionStatus
  reasons: string[]
  decidedBy: string | null
  decisionNote: string | null
  bayId: string | null
  image: number
  exitAt: string | null
}

export interface Bay {
  id: string
  code: string
  status: 'free' | 'occupied' | 'reserved' | 'blocked'
  plate: string | null
  reservedFor: string | null
}
export interface ParkingArea extends Base {
  name: string
  level: string
  kind: 'employee' | 'visitor' | 'vip' | 'service'
  bays: Bay[]
}

export type ZoneClass = 'general' | 'restricted' | 'high_security' | 'private'
export interface Zone extends Base {
  name: string
  code: string
  facility: string
  building: string
  floor: string
  classification: ZoneClass
  ownerDeptId: ID | null
  capacity: number
  antiPassback: boolean
  tailgatingDetection: boolean
  escortRequired: boolean
  status: 'active' | 'locked_down' | 'disabled'
  description: string
  /** Outline on its floor plan, in metres from the plan's top-left corner. Null until placed. */
  shape?: Pt[] | null
}

export interface AccessPoint extends Base {
  name: string
  zoneId: ID
  kind: 'gate' | 'door' | 'barrier' | 'turnstile'
  controller: string
  protocol: 'OSDP v2' | 'Wiegand' | 'Vendor SDK'
  status: 'online' | 'offline' | 'forced_open' | 'held_open'
  mode: 'normal' | 'locked' | 'unlocked'
  cameraId: ID | null
  /** Position on the floor plan (metres). */
  pos?: Pt | null
}

export interface AccessRule extends Base {
  name: string
  zoneIds: ID[]
  targetType: 'role' | 'department' | 'designation' | 'person'
  targetValues: string[]
  scheduleId: ID
  validFrom: string
  validTo: string | null
  approvalsRequired: number
  approvals: string[]
  status: 'active' | 'pending_approval' | 'disabled'
}

export interface Schedule extends Base {
  name: string
  days: number[]
  start: string
  end: string
  excludeHolidays: boolean
}

export interface Holiday extends Base {
  name: string
  date: string
}

export interface AccessRequest extends Base {
  personId: ID
  zoneId: ID
  from: string
  to: string
  justification: string
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled'
  approverId: ID | null
  decidedAt: string | null
  decisionNote: string | null
}

export type CameraStatus = 'online' | 'offline' | 'obstructed' | 'disabled' | 'degraded'
export interface Camera extends Base {
  name: string
  location: string
  zoneId: ID | null
  accessPointId: ID | null
  kind: 'cctv' | 'anpr' | 'face'
  vendor: string
  ip: string
  rtsp: string
  status: CameraStatus
  statusReason?: string
  resolution: string
  fps: number
  analytics: string[]
  image: number
  recording: boolean
  uptime: number
  lastFrameAt: string
  /** Position on the floor plan (metres) and the direction it faces (degrees, 0 = east, clockwise). */
  pos?: Pt | null
  heading?: number | null
  /** When the edge agent last uploaded live video (HLS) for this camera; the console plays it while recent. */
  liveAt?: string | null
  /** People counted in the latest analysed snapshot, and when (Phase 2, POC image mode). */
  peopleCount?: number | null
  peopleCountAt?: string | null
}

export interface Clip extends Base {
  cameraId: ID
  label: string
  from: string
  to: string
  incidentId: ID | null
  savedBy: string
  hash: string
  legalHold: boolean
}

export type IncidentType =
  | 'unknown_person'
  | 'tailgating'
  | 'unauthorised_companion'
  | 'restricted_zone'
  | 'vehicle_exception'
  | 'camera_failure'
  | 'account_security'
  | 'visitor_violation'
  | 'other'
export type Severity = 'critical' | 'high' | 'medium' | 'low'
export type IncidentStatus = 'open' | 'acknowledged' | 'investigating' | 'confirmed' | 'false_positive' | 'closed'
export interface TimelineEntry {
  at: string
  actor: string
  kind: 'created' | 'status' | 'comment' | 'escalation' | 'evidence' | 'assignment' | 'system'
  text: string
}
export interface Incident extends Base {
  number: number
  title: string
  description: string
  type: IncidentType
  severity: Severity
  status: IncidentStatus
  zoneId: ID | null
  cameraId: ID | null
  personIds: ID[]
  assigneeId: ID | null
  escalationLevel: number
  slaDue: string
  timeline: TimelineEntry[]
  clipIds: ID[]
  /** Camera snapshots attached as evidence (encrypted, server-side; viewing is audited). */
  snapshotIds?: ID[]
  source: string
}

export interface Visitor extends Base {
  name: string
  phone: string
  email: string
  company: string
  idType: 'Aadhaar' | 'PAN' | 'Passport' | 'Driving Licence' | 'Voter ID'
  idLast4: string
  watchlist: boolean
  watchlistNote?: string
  visits: number
}
export type VisitStatus = 'pending' | 'approved' | 'checked_in' | 'checked_out' | 'rejected' | 'revoked' | 'expired' | 'cancelled'
export interface Visit extends Base {
  visitorId: ID
  hostId: ID
  purpose: string
  date: string
  start: string
  end: string
  zoneIds: ID[]
  status: VisitStatus
  escortId: ID | null
  passCode: string
  passSentVia: ('sms' | 'email' | 'whatsapp')[]
  checkInAt: string | null
  checkOutAt: string | null
  vehiclePlate: string | null
}

export interface Presence extends Base {
  personId: ID | null
  visitId: ID | null
  zoneId: ID
  at: string
  confidence: 'confirmed' | 'detected' | 'estimated'
  source: string
  /** Position on the zone's floor plan (metres) and how far off it may be (metres). */
  x?: number
  y?: number
  accuracy?: number
}

/** A point in floor-plan metres: [x, y], origin at the plan's top-left. */
export type Pt = [number, number]

export type PlanFeatureKind = 'corridor' | 'lift' | 'stairs' | 'washroom' | 'room' | 'entrance' | 'road' | 'green' | 'parking' | 'building' | 'void'

/** Something drawn on a plan that is not an access-controlled zone: corridors, lift cores, stairs, unzoned rooms, roads. */
export interface PlanFeature {
  id: string
  kind: PlanFeatureKind
  points: Pt[]
  label?: string
}

/** The drawing of one floor of one building. Zones on the same building + floor are drawn on it. */
export interface FloorPlan extends Base {
  facility: string
  building: string
  floor: string
  label: string
  /** Size of the drawing in metres. */
  width: number
  height: number
  /** The building's outer wall. */
  outline: Pt[]
  features: PlanFeature[]
  /** The client's own drawing (image data URL), placed in plan metres, traced over in the editor. */
  backdrop: { src: string; name: string; x: number; y: number; w: number; h: number; opacity: number } | null
}

export interface Emergency extends Base {
  kind: 'fire' | 'drill' | 'security' | 'medical' | 'bomb_threat' | 'other'
  title: string
  status: 'active' | 'closed'
  scope: string
  startedAt: string
  startedBy: string
  closedAt: string | null
  closeNote: string | null
  safe: Record<ID, { at: string; point: string; by: string }>
  overrides: { accessPointId: ID; mode: 'unlocked' | 'locked'; at: string; by: string }[]
  notified: number
  musterPoints: string[]
}

export interface Workstation extends Base {
  name: string
  hostname: string
  os: string
  departmentId: ID
  location: string
  status: 'locked' | 'in_use' | 'offline'
  currentUserId: ID | null
  sessionStartedAt: string | null
  policy: 'mobile_required' | 'password_allowed'
  agentVersion: string
}

export interface Challenge extends Base {
  workstationId: ID
  /** Who the workstation asked for (typed username); only that person's phone may answer. */
  targetId?: ID | null
  personId: ID | null
  status: 'pending' | 'approved' | 'denied' | 'expired'
  approvedAt: string | null
  deviceId: ID | null
}

export interface Notification extends Base {
  title: string
  body: string
  kind: 'incident' | 'security' | 'visitor' | 'access' | 'system' | 'emergency'
  read: boolean
  href: string
  forRoles: Role[] | 'all'
}

export interface AuditChange {
  field: string
  before: unknown
  after: unknown
}
export interface AuditRecord {
  id: ID
  seq: number
  at: string
  actor: { id: ID; name: string; role: Role }
  action: string
  entity: { type: string; id: ID; label: string }
  changes: AuditChange[]
  reason: string | null
  ip: string
  geo: { city: string; country: string }
  deviceId: string
  deviceLabel: string
  site: string
  result: 'success' | 'denied' | 'failed'
  sensitive: boolean
  /** Who the record is about when that is not the actor (a credential tapped at a reader). Analytics use it. */
  subject?: { id: ID; name: string }
  /** When it happened, if earlier than `at` (an offline door decision synced later). */
  occurredAt?: string
  /** 'sha256' on every record since 2026-12-23. Older records (no field) carry the legacy demo digest; the audit
   *  table is append-only, so they are verified with the algorithm they were written with. */
  hashAlg?: 'sha256'
  prevHash: string
  hash: string
}

export interface RestoreRequest extends Base {
  auditId: ID
  entityType: string
  entityId: ID
  entityLabel: string
  collection: CollectionName
  requestedBy: { id: ID; name: string }
  note: string
  status: 'pending' | 'approved' | 'rejected'
  decidedBy: { id: ID; name: string } | null
  decidedAt: string | null
}

export interface RiskDetection extends Base {
  userId: ID
  kind: 'new_device' | 'new_country' | 'impossible_travel' | 'off_hours' | 'bulk_delete' | 'privilege_change' | 'repeated_failures' | 'new_ip_range'
  at: string
  detail: string
  severity: Severity
  status: 'open' | 'acknowledged' | 'dismissed'
  ip: string
}

export interface IpRule extends Base {
  cidr: string
  label: string
  addedBy: string
}

export interface BreakGlass extends Base {
  requesterId: ID
  reason: string
  minutes: number
  ip: string
  status: 'pending' | 'approved' | 'rejected' | 'expired'
  decidedBy: string | null
  expiresAt: string | null
}

export interface ReportRun extends Base {
  type: string
  name: string
  filters: Record<string, string>
  rows: number
  format: 'csv' | 'pdf'
  by: string
}
export interface ReportSchedule extends Base {
  type: string
  name: string
  frequency: 'daily' | 'weekly' | 'monthly'
  time: string
  recipients: string[]
  format: 'csv' | 'pdf'
  active: boolean
}

export interface ApiKey extends Base {
  name: string
  prefix: string
  scopes: string[]
  lastUsed: string | null
  status: 'active' | 'revoked'
  /** Station keys only: the one door, turnstile or gate this key may act for. */
  accessPointId?: string
}

export interface Integration {
  kind: 'hrms' | 'entra' | 'ldap' | 'mdm' | 'siem' | 'sms' | 'email' | 'push' | 'vms'
  name: string
  enabled: boolean
  status: 'connected' | 'error' | 'disabled'
  config: Record<string, string>
  lastSync: string | null
}

export interface EscalationStep {
  afterMinutes: number
  notifyRoles: Role[]
  channels: ('push' | 'sms' | 'email' | 'call')[]
}
export interface EscalationPolicy {
  id: ID
  severity: Severity
  steps: EscalationStep[]
}

export interface Settings {
  /** Demo region: India (default) or United States: names, formats, plates, time zone. */
  region?: 'IN' | 'US'
  institution: { name: string; shortName: string; timezone: string; address: string; logoText: string }
  facilities: { id: ID; name: string; city: string; buildings: { id: ID; name: string; floors: string[] }[] }[]
  thresholds: { faceMatch: number; liveness: number; quality: number; alpr: number; tailgatingWindowSec: number }
  security: { sessionIdleMinutes: number; maxConcurrentSessions: number; mobileRequiredForWorkstations: boolean; adminIpAllowlistEnabled: boolean; bulkDeleteThreshold: number; impossibleTravelKmh: number; offHoursStart: string; offHoursEnd: string }
  retention: { category: string; days: number; legalHold: boolean }[]
  integrations: Integration[]
  escalation: EscalationPolicy[]
  notifications: { event: string; push: boolean; email: boolean; sms: boolean }[]
  appearance: { liveScreensDark: boolean; reduceMotion: boolean; density: 'comfortable' | 'compact' }
  roleMatrix: Record<string, Record<Role, 'full' | 'read' | 'scoped' | 'self' | 'none'>>
}

export type CollectionName =
  | 'employees'
  | 'departments'
  | 'devices'
  | 'sessions'
  | 'logins'
  | 'vehicles'
  | 'vehicleSessions'
  | 'parkingAreas'
  | 'zones'
  | 'accessPoints'
  | 'rules'
  | 'schedules'
  | 'holidays'
  | 'accessRequests'
  | 'cameras'
  | 'clips'
  | 'incidents'
  | 'visitors'
  | 'visits'
  | 'presence'
  | 'emergencies'
  | 'workstations'
  | 'challenges'
  | 'notifications'
  | 'restoreRequests'
  | 'risks'
  | 'ipRules'
  | 'breakGlass'
  | 'reportRuns'
  | 'reportSchedules'
  | 'apiKeys'
  | 'floorPlans'

export interface Collections {
  employees: Employee[]
  departments: Department[]
  devices: Device[]
  sessions: Session[]
  logins: LoginEvent[]
  vehicles: Vehicle[]
  vehicleSessions: VehicleSession[]
  parkingAreas: ParkingArea[]
  zones: Zone[]
  accessPoints: AccessPoint[]
  rules: AccessRule[]
  schedules: Schedule[]
  holidays: Holiday[]
  accessRequests: AccessRequest[]
  cameras: Camera[]
  clips: Clip[]
  incidents: Incident[]
  visitors: Visitor[]
  visits: Visit[]
  presence: Presence[]
  emergencies: Emergency[]
  workstations: Workstation[]
  challenges: Challenge[]
  notifications: Notification[]
  restoreRequests: RestoreRequest[]
  risks: RiskDetection[]
  ipRules: IpRule[]
  breakGlass: BreakGlass[]
  reportRuns: ReportRun[]
  reportSchedules: ReportSchedule[]
  apiKeys: ApiKey[]
  floorPlans: FloorPlan[]
}

export interface DBState extends Collections {
  audit: AuditRecord[]
  settings: Settings
  version: number
}

export interface Persona {
  id: ID
  employeeId: ID
  name: string
  role: Role
  title: string
  ip: string
  geo: { city: string; country: string }
  device: { id: string; label: string }
  site: string
}
