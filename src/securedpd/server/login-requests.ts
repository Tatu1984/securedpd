import { randomInt } from 'crypto'
import { getSecret, putSecret, takeSecret, listSecrets, sha256, randomToken, safeEqual, rateLimit } from './secrets'
import { hasDeviceKey, AuthError, InputError } from './device-auth'
import { readState } from './engine'

// Web sign-in without passwords: the browser asks, the employee's bound phone approves.
// Number matching (the browser shows a number, the phone picks it from three) stops blind approvals.

const TTL = 120 // seconds

export interface LoginRequest {
  employeeId: string
  email: string
  number: number
  choices: number[]
  keyHash: string
  status: 'pending' | 'approved' | 'denied'
  ip: string
  geo: { city: string; country: string }
  deviceLabel: string
  createdAt: string
  decidedAt?: string
  deviceId?: string
  reason?: string
  channel: 'web' | 'workstation'
}

export const CONSOLE_ROLES = ['super_admin', 'institution_admin', 'cso', 'security_supervisor', 'security_officer', 'department_head', 'reporting_manager', 'receptionist', 'auditor', 'emergency_officer', 'dpo']

export async function findAccount(email: string) {
  const e = email.trim().toLowerCase()
  return readState((d) => {
    const emp = d.employees.find((x) => !x.deletedAt && x.email.toLowerCase() === e)
    if (!emp) return null
    const phones = d.devices.filter((x) => x.userId === emp.id && x.kind === 'phone' && x.status === 'active' && !x.deletedAt).map((x) => x.id)
    return { emp, phones }
  })
}

/** Starts a sign-in. Returns the request id, the number to show, and a browser key that alone can collect the session. */
export async function startLogin(email: string, ctx: { ip: string; geo: { city: string; country: string }; deviceLabel: string }) {
  if (!/^[^@\s]+@[^@\s]+$/.test(email.trim())) throw new InputError('Enter your work email')
  if (!(await rateLimit(`login-ip:${ctx.ip}`, 20, 10 * 60))) throw new AuthError('Too many sign-in attempts from this network. Wait 10 minutes.')
  if (!(await rateLimit(`login-user:${email.trim().toLowerCase()}`, 6, 10 * 60))) throw new AuthError('Too many sign-in requests for this account. Wait 10 minutes.')
  const acct = await findAccount(email)
  if (!acct) return { error: 'unknown' as const }
  if (acct.emp.status !== 'active') return { error: 'inactive' as const, employeeId: acct.emp.id }
  if (!CONSOLE_ROLES.includes(acct.emp.role)) return { error: 'no_console' as const, employeeId: acct.emp.id }
  const keyed = []
  for (const id of acct.phones) if (await hasDeviceKey(id)) keyed.push(id)
  if (!keyed.length) return { error: 'no_phone' as const, employeeId: acct.emp.id }
  const number = randomInt(10, 100)
  const set = new Set([number])
  while (set.size < 3) set.add(randomInt(10, 100))
  const choices = [...set].sort(() => randomInt(0, 3) - 1)
  const id = randomToken(16)
  const key = randomToken(24)
  await putSecret<LoginRequest>('login', id, { employeeId: acct.emp.id, email: acct.emp.email, number, choices, keyHash: sha256(key), status: 'pending', ip: ctx.ip, geo: ctx.geo, deviceLabel: ctx.deviceLabel, createdAt: new Date().toISOString(), channel: 'web' }, TTL)
  return { id, key, number, employeeId: acct.emp.id, expiresIn: TTL }
}

/** Pending requests for the phone's owner. Choices are shown; the right number is not. */
export async function pendingFor(userId: string) {
  const list = await listSecrets<LoginRequest>('login', { employeeId: userId, status: 'pending' })
  return list.map(({ id, data }) => ({ id, choices: data.choices, ip: data.ip, geo: data.geo, deviceLabel: data.deviceLabel, createdAt: data.createdAt, channel: data.channel }))
}

export async function decide(id: string, userId: string, deviceId: string, approve: boolean, picked: number | null) {
  const r = await getSecret<LoginRequest>('login', id)
  if (!r || r.employeeId !== userId) throw new InputError('This sign-in request has expired')
  if (r.status !== 'pending') throw new InputError(`This request was already ${r.status}`)
  let status: LoginRequest['status'] = approve ? 'approved' : 'denied'
  let reason = approve ? 'Approved on phone' : 'Denied on phone'
  if (approve && picked !== r.number) { status = 'denied'; reason = 'Wrong number picked on phone — possible push-fatigue attack' }
  const left = Math.max(5, Math.round((new Date(r.createdAt).getTime() + TTL * 1000 - Date.now()) / 1000))
  await putSecret<LoginRequest>('login', id, { ...r, status, reason, decidedAt: new Date().toISOString(), deviceId }, left)
  return { status, reason, request: r }
}

/** The browser collects its result with the key only it holds. An approved request is consumed. */
export async function collect(id: string, key: string) {
  const r = await getSecret<LoginRequest>('login', id)
  if (!r || !safeEqual(sha256(key), r.keyHash)) return { status: 'expired' as const }
  if (r.status === 'pending') return { status: 'pending' as const }
  const taken = await takeSecret<LoginRequest>('login', id)
  if (!taken) return { status: 'expired' as const }
  return { status: taken.status, request: taken }
}
