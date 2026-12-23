import { randomBytes } from 'crypto'
import nodemailer from 'nodemailer'
import { pool, ensureSchema } from './db'
import type { DBState, Notification, Role } from '../data/types'
import { buildReport } from '../services/ops'
import { toCsv } from '../lib/format'

// Phase 4: alerts that reach people off-screen (MOB-008). After each action the engine hands over the new
// in-app notifications and newly approved visits; this module works out who should hear about it on which
// channel (Settings → Notifications) and sends it:
//   email — SMTP (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM)
//   SMS   — MSG91 Flow API (MSG91_AUTH_KEY, MSG91_TEMPLATE_ID; the template takes ##title## and ##body##)
//   push  — the SecuredPD phone app inbox for people with a bound phone (FCM / APNs come with the native app)
// A channel without a provider is recorded as "not sent: not configured", never as delivered. Every message is
// kept in spd_outbox (server-only: it holds phone numbers and email addresses) for Settings → Message outbox.

export type Channel = 'email' | 'sms' | 'push'
export type OutboxStatus = 'sent' | 'delivered_in_app' | 'not_configured' | 'failed'
export interface OutboxRow { id: string; createdAt: string; channel: Channel; to: string; recipient: string; event: string; subject: string; body: string; href: string; status: OutboxStatus; error: string | null }

let ready = false
async function ensure() {
  if (ready) return
  await ensureSchema()
  await pool().query(`CREATE TABLE IF NOT EXISTS spd_outbox (
    id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), channel text NOT NULL, to_addr text NOT NULL, recipient text NOT NULL,
    event text NOT NULL, subject text NOT NULL, body text NOT NULL, href text NOT NULL, status text NOT NULL, error text)`)
  await pool().query(`CREATE INDEX IF NOT EXISTS spd_outbox_created ON spd_outbox (created_at DESC)`)
  await pool().query(`CREATE INDEX IF NOT EXISTS spd_outbox_href ON spd_outbox (href)`)
  ready = true
}

export function channelStatus() {
  return {
    email: !!process.env.SMTP_HOST,
    sms: !!(process.env.MSG91_AUTH_KEY && process.env.MSG91_TEMPLATE_ID),
    push: true, // app inbox; FCM / APNs with the native app (Phase 5)
  }
}

/** Which Settings → Notifications event an in-app notification belongs to (null: in-app only). */
export function eventFor(n: Pick<Notification, 'title' | 'kind'>): string | null {
  const t = n.title.toLowerCase()
  if (n.kind === 'emergency') return 'Evacuation started'
  if (t.startsWith('critical incident')) return 'Critical incident'
  if (t.startsWith('high incident') || t.startsWith('escalated:')) return 'High incident'
  if (t.startsWith('vehicle held at gate')) return 'Vehicle held at gate'
  if (t.startsWith('your visitor has arrived')) return 'Visitor arrived'
  if (t.includes('access request')) return 'Access request'
  if (t.includes('new device') || t.includes('new sign-in')) return 'New device sign-in'
  if (t.includes('impossible travel')) return 'Impossible travel'
  if (t.includes('bulk deletion')) return 'Bulk deletion'
  if (t.startsWith('camera')) return 'Camera offline'
  return null
}

interface Person { name: string; email: string; phone: string; hasApp: boolean }
type Msg = { channel: Channel; person: Person; event: string; subject: string; body: string; href: string; attachment?: { filename: string; content: string } }

function people(d: DBState, ids: string[]): Person[] {
  return ids.map((id) => d.employees.find((e) => e.id === id && !e.deletedAt && e.status === 'active')).filter((e): e is DBState['employees'][number] => !!e)
    .map((e) => ({ name: e.name, email: e.email, phone: e.phone, hasApp: d.devices.some((x) => x.userId === e.id && x.kind === 'phone' && x.status === 'active') }))
}

/** Recipients of a notification: evacuation → everyone on site; visitor arrived → the host; otherwise the roles. */
function recipients(d: DBState, n: Notification, event: string): Person[] {
  if (event === 'Evacuation started') return people(d, [...new Set(d.presence.filter((p) => !p.deletedAt && p.personId).map((p) => p.personId!))])
  if (event === 'Visitor arrived') {
    const visit = d.visits.find((v) => n.href.endsWith(v.id))
    return visit ? people(d, [visit.hostId]) : []
  }
  if (n.forRoles === 'all') return []
  const roles = new Set<Role>(n.forRoles)
  return people(d, d.employees.filter((e) => roles.has(e.role)).map((e) => e.id).slice(0, 50))
}

export function planMessages(before: DBState, after: DBState): Msg[] {
  const out: Msg[] = []
  const known = new Set(before.notifications.map((n) => n.id))
  for (const n of after.notifications) {
    if (known.has(n.id)) continue
    const event = eventFor(n)
    if (!event) continue
    const cfg = after.settings.notifications.find((x) => x.event === event)
    if (!cfg) continue
    for (const p of recipients(after, n, event)) {
      if (cfg.push) out.push({ channel: 'push', person: p, event, subject: n.title, body: n.body, href: n.href })
      if (cfg.email) out.push({ channel: 'email', person: p, event, subject: n.title, body: n.body, href: n.href })
      if (cfg.sms) out.push({ channel: 'sms', person: p, event, subject: n.title, body: n.body, href: n.href })
    }
  }
  // A visitor's pass goes out when the visit is approved (VIS-002): SMS and email to the visitor.
  const prevVisits = new Map(before.visits.map((v) => [v.id, v]))
  for (const v of after.visits) {
    const was = prevVisits.get(v.id)
    if (v.status !== 'approved' || was?.status === 'approved') continue
    const visitor = after.visitors.find((x) => x.id === v.visitorId)
    const host = after.employees.find((e) => e.id === v.hostId)
    if (!visitor) continue
    const p: Person = { name: visitor.name, email: visitor.email, phone: visitor.phone, hasApp: false }
    const subject = `Your visitor pass for ${v.date}`
    const body = `Hello ${visitor.name}, your visit to ${host?.name ?? 'HQ Campus'} on ${v.date}, ${v.start}–${v.end} is approved. Pass ${v.passCode}: show it at reception.`
    out.push({ channel: 'sms', person: p, event: 'Visitor pass', subject, body, href: `/pass/${v.id}` })
    if (visitor.email) out.push({ channel: 'email', person: p, event: 'Visitor pass', subject, body, href: `/pass/${v.id}` })
  }
  // Scheduled reports (ADM-006): the run's CSV goes to the schedule's recipients by email.
  const prevRuns = new Set(before.reportRuns.map((r) => r.id))
  for (const r of after.reportRuns) {
    if (prevRuns.has(r.id) || !r.filters.scheduleId) continue
    const sched = after.reportSchedules.find((x) => x.id === r.filters.scheduleId)
    if (!sched) continue
    const rows = buildReport(sched.type, {})
    const csv = toCsv(rows)
    const day = r.createdAt.slice(0, 10)
    for (const to of sched.recipients) {
      out.push({ channel: 'email', person: { name: to, email: to, phone: '', hasApp: false }, event: 'Scheduled report', subject: `${sched.name} — ${day}`, body: `${sched.name} (${sched.frequency}): ${rows.length} rows, attached as CSV.${sched.format === 'pdf' ? ' (PDF reports are generated in the console; email carries the CSV.)' : ''}`, href: '/reports', attachment: { filename: `${sched.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${day}.csv`, content: csv } })
    }
  }
  return out
}

let transport: nodemailer.Transporter | null = null
function mailer() {
  if (!transport) transport = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT ?? 587), secure: Number(process.env.SMTP_PORT ?? 587) === 465, auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? '' } : undefined })
  return transport
}

const base = () => (process.env.SPD_PUBLIC_URL ?? 'http://localhost:3100').replace(/\/$/, '')

async function deliver(m: Msg): Promise<{ to: string; status: OutboxStatus; error: string | null }> {
  const c = channelStatus()
  if (m.channel === 'push') return m.person.hasApp ? { to: `${m.person.name} (SecuredPD app)`, status: 'delivered_in_app', error: null } : { to: m.person.name, status: 'failed', error: 'No bound phone with the SecuredPD app' }
  if (m.channel === 'email') {
    if (!m.person.email) return { to: '—', status: 'failed', error: 'No email address on record' }
    if (!c.email) return { to: m.person.email, status: 'not_configured', error: 'Email (SMTP) is not configured' }
    try {
      await mailer().sendMail({ from: process.env.SMTP_FROM ?? 'SecuredPD <no-reply@securedpd.local>', to: m.person.email, subject: m.subject, text: `${m.body}\n\n${base()}${m.href}`, ...(m.attachment ? { attachments: [{ filename: m.attachment.filename, content: m.attachment.content, contentType: 'text/csv' }] } : {}) })
      return { to: m.person.email, status: 'sent', error: null }
    } catch (e) { return { to: m.person.email, status: 'failed', error: (e as Error).message.slice(0, 200) } }
  }
  if (!m.person.phone) return { to: '—', status: 'failed', error: 'No phone number on record' }
  if (!c.sms) return { to: m.person.phone, status: 'not_configured', error: 'SMS (MSG91) is not configured' }
  try {
    const r = await fetch('https://control.msg91.com/api/v5/flow', { method: 'POST', headers: { authkey: process.env.MSG91_AUTH_KEY!, 'content-type': 'application/json' }, body: JSON.stringify({ template_id: process.env.MSG91_TEMPLATE_ID, recipients: [{ mobiles: m.person.phone.replace(/[^\d]/g, ''), title: m.subject.slice(0, 60), body: m.body.slice(0, 160) }] }), signal: AbortSignal.timeout(10_000) })
    if (!r.ok) return { to: m.person.phone, status: 'failed', error: `MSG91 ${r.status}: ${(await r.text()).slice(0, 160)}` }
    return { to: m.person.phone, status: 'sent', error: null }
  } catch (e) { return { to: m.person.phone, status: 'failed', error: (e as Error).message.slice(0, 200) } }
}

/** Sends the planned messages (in parallel, a few at a time) and records each in the outbox. */
export async function dispatch(msgs: Msg[]) {
  if (!msgs.length) return
  await ensure()
  const queue = [...msgs]
  const worker = async () => {
    for (let m = queue.shift(); m; m = queue.shift()) {
      const r = await deliver(m)
      await pool().query(`INSERT INTO spd_outbox (id, channel, to_addr, recipient, event, subject, body, href, status, error) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [`msg-${randomBytes(8).toString('hex')}`, m.channel, r.to, m.person.name, m.event, m.subject.slice(0, 200), m.body.slice(0, 1000), m.href, r.status, r.error]).catch((e) => console.error('[securedpd] outbox', e))
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
}

export async function outbox(opts: { href?: string; limit?: number; status?: string }): Promise<OutboxRow[]> {
  await ensure()
  const where: string[] = []
  const vals: unknown[] = []
  if (opts.href) { vals.push(opts.href); where.push(`href = $${vals.length}`) }
  if (opts.status) { vals.push(opts.status); where.push(`status = $${vals.length}`) }
  vals.push(Math.min(1000, opts.limit ?? 300))
  const r = await pool().query(`SELECT id, created_at, channel, to_addr, recipient, event, subject, body, href, status, error FROM spd_outbox ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT $${vals.length}`, vals)
  return r.rows.map((x) => ({ id: x.id, createdAt: new Date(x.created_at).toISOString(), channel: x.channel, to: x.to_addr, recipient: x.recipient, event: x.event, subject: x.subject, body: x.body, href: x.href, status: x.status, error: x.error }))
}

/** Delivery counts for one alert target (e.g. an emergency's muster board). */
export async function deliverySummary(href: string) {
  await ensure()
  const r = await pool().query(`SELECT channel, status, count(*)::int AS n FROM spd_outbox WHERE href = $1 GROUP BY channel, status`, [href])
  return r.rows as { channel: Channel; status: OutboxStatus; n: number }[]
}

