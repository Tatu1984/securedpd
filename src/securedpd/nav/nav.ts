import {
  LayoutGrid, Users, IdCard, Car, ShieldCheck, Cctv, Siren, MapPinned, Flame, MonitorSmartphone, ScrollText, FileBarChart, Settings, type LucideIcon,
} from 'lucide-react'
import type { Role } from '../data/types'

export interface NavItem {
  href: string
  label: string
  icon: LucideIcon
  roles: Role[] | 'all'
  live?: boolean
  group: 'Operations' | 'Governance'
  children?: { href: string; label: string }[]
}

const SEC: Role[] = ['super_admin', 'institution_admin', 'cso', 'security_supervisor', 'security_officer']
const ADMIN: Role[] = ['super_admin', 'institution_admin', 'cso']

export const NAV: NavItem[] = [
  { href: '/command-centre', label: 'Command Centre', icon: LayoutGrid, roles: [...SEC, 'department_head', 'emergency_officer', 'auditor'], live: true, group: 'Operations' },
  {
    href: '/people', label: 'People', icon: Users, roles: [...ADMIN, 'security_supervisor', 'security_officer', 'department_head', 'reporting_manager', 'auditor', 'dpo'], group: 'Operations',
    children: [{ href: '/people', label: 'Directory' }, { href: '/people/departments', label: 'Departments & hierarchy' }, { href: '/people/biometric-review', label: 'Biometric review' }],
  },
  {
    href: '/visitors', label: 'Visitors', icon: IdCard, roles: [...ADMIN, 'security_supervisor', 'security_officer', 'receptionist', 'department_head', 'reporting_manager', 'employee'], group: 'Operations',
    children: [{ href: '/visitors', label: 'Today' }, { href: '/visitors/register', label: 'Visitor register' }, { href: '/visitors/watchlist', label: 'Watchlist' }],
  },
  {
    href: '/vehicles', label: 'Vehicles & Parking', icon: Car, roles: [...SEC, 'auditor'], group: 'Operations',
    children: [{ href: '/vehicles', label: 'Gate sessions' }, { href: '/vehicles/gate-cameras', label: 'Gate cameras' }, { href: '/vehicles/register', label: 'Vehicle register' }, { href: '/vehicles/parking', label: 'Parking' }],
  },
  {
    href: '/zones', label: 'Zones & Access', icon: ShieldCheck, roles: [...SEC, 'department_head', 'auditor'], group: 'Operations',
    children: [{ href: '/zones', label: 'Zones' }, { href: '/zones/rules', label: 'Permission rules' }, { href: '/zones/schedules', label: 'Schedules & holidays' }, { href: '/zones/requests', label: 'Access requests' }],
  },
  {
    href: '/cameras', label: 'Cameras', icon: Cctv, roles: [...SEC, 'auditor'], live: true, group: 'Operations',
    children: [{ href: '/cameras', label: 'Camera wall' }, { href: '/cameras/snapshots', label: 'Snapshots' }, { href: '/cameras/registry', label: 'Registry' }, { href: '/cameras/health', label: 'Health' }, { href: '/cameras/clips', label: 'Clips & evidence' }],
  },
  { href: '/incidents', label: 'Incidents', icon: Siren, roles: [...SEC, 'department_head', 'auditor'], live: true, group: 'Operations' },
  { href: '/location', label: 'Live Location', icon: MapPinned, roles: [...SEC, 'emergency_officer', 'institution_admin'], live: true, group: 'Operations' },
  { href: '/emergency', label: 'Emergency', icon: Flame, roles: [...ADMIN, 'security_supervisor', 'emergency_officer'], live: true, group: 'Operations' },
  {
    href: '/digital-access', label: 'Digital Access', icon: MonitorSmartphone, roles: [...ADMIN, 'auditor'], group: 'Governance',
    children: [{ href: '/digital-access', label: 'Workstations' }, { href: '/digital-access/challenges', label: 'Sign-in challenges' }, { href: '/digital-access/sso', label: 'Identity & SSO' }],
  },
  {
    href: '/audit', label: 'Audit & Activity', icon: ScrollText, roles: ['super_admin', 'institution_admin', 'cso', 'auditor', 'dpo'], group: 'Governance',
    children: [
      { href: '/audit', label: 'Audit trail' }, { href: '/audit/logins', label: 'Login activity' }, { href: '/audit/sessions', label: 'Active sessions' }, { href: '/audit/devices', label: 'Devices' },
      { href: '/audit/deleted', label: 'Deleted records' }, { href: '/audit/sensitive', label: 'Sensitive access' }, { href: '/audit/risk', label: 'Risk detections' }, { href: '/audit/integrity', label: 'Integrity' }, { href: '/audit/network', label: 'IP allowlist & break-glass' },
    ],
  },
  { href: '/reports', label: 'Reports', icon: FileBarChart, roles: [...ADMIN, 'security_supervisor', 'auditor', 'dpo', 'department_head'], group: 'Governance', children: [{ href: '/reports', label: 'Reports' }, { href: '/reports/patterns', label: 'Patterns' }] },
  {
    href: '/settings', label: 'Settings', icon: Settings, roles: ['super_admin', 'institution_admin', 'cso', 'dpo'], group: 'Governance',
    children: [
      { href: '/settings', label: 'Institution' }, { href: '/settings/facilities', label: 'Facilities' }, { href: '/settings/floor-plans', label: 'Floor plans' }, { href: '/settings/roles', label: 'Roles & permissions' }, { href: '/settings/escalation', label: 'Escalation' },
      { href: '/settings/thresholds', label: 'AI & security' }, { href: '/settings/notifications', label: 'Notifications' }, { href: '/settings/outbox', label: 'Message outbox' }, { href: '/settings/integrations', label: 'Integrations' }, { href: '/settings/datasent', label: 'Datasent vault' }, { href: '/settings/retention', label: 'Retention' },
      { href: '/settings/api-keys', label: 'API keys' }, { href: '/settings/appearance', label: 'Appearance' },
    ],
  },
]

export function canSee(item: NavItem, role: Role) {
  return item.roles === 'all' || item.roles.includes(role)
}

export function isLivePath(path: string) {
  return NAV.some((n) => n.live && (path === n.href || path.startsWith(n.href + '/')))
}

export function homeFor(role: Role) {
  if (role === 'receptionist') return '/visitors'
  if (role === 'employee' || role === 'reporting_manager') return '/visitors'
  if (role === 'auditor' || role === 'dpo') return '/audit'
  if (role === 'emergency_officer') return '/emergency'
  return '/command-centre'
}
