import { NextResponse, type NextRequest } from 'next/server'
import { execute, readState, personaOf } from '@/securedpd/server/engine'
import { contextFor, deviceId, errorResponse } from '@/securedpd/server/http'
import { requireSession } from '@/securedpd/server/caller'
import { levelOf } from '@/securedpd/server/policy'
import { channelStatus, deliverySummary, dispatch, outbox, type Channel } from '@/securedpd/server/notifier'
import type { Persona } from '@/securedpd/data/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Settings → Message outbox: every SMS, email and push SecuredPD sent (or could not send), with its status.
// Messages hold phone numbers and email addresses, so they stay server-side and need Settings access.

const fail = (message: string, kind: 'validation' | 'permission') => Object.assign(new Error(message), { kind })

async function caller(req: NextRequest, modules: string[]) {
  const s = await requireSession(req)
  const me = personaOf(s.pid) as Persona
  const level = await readState((d) => levelOf(d, me.role, modules))
  if (level === 'none') throw fail('Your role cannot see message delivery', 'permission')
  return { s, me, level }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ path?: string[] }> }) {
  const p = ((await params).path ?? []).join('/')
  try {
    if (p === 'summary') {
      // Delivery counts for one alert (an emergency's muster board).
      await caller(req, ['Emergency initiation', 'Live monitoring', 'Settings & integrations'])
      return NextResponse.json({ summary: await deliverySummary(req.nextUrl.searchParams.get('href') ?? '') })
    }
    await caller(req, ['Settings & integrations'])
    const sp = req.nextUrl.searchParams
    return NextResponse.json({ channels: channelStatus(), messages: await outbox({ status: sp.get('status') ?? undefined, href: sp.get('href') ?? undefined, limit: Number(sp.get('limit') ?? 300) }) })
  } catch (e) {
    return errorResponse(e)
  }
}

/** POST test: a test message on one channel to an address the administrator types. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ path?: string[] }> }) {
  const p = ((await params).path ?? []).join('/')
  try {
    if (p !== 'test') return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { s, me, level } = await caller(req, ['Settings & integrations'])
    if (level !== 'full') throw fail('Only administrators with full Settings access can send test messages', 'permission')
    const b = await req.json().catch(() => ({}))
    const channel = String(b.channel) as Channel
    const to = String(b.to ?? '').trim()
    if (!['email', 'sms'].includes(channel)) throw fail('Choose email or SMS', 'validation')
    if (channel === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw fail('Enter an email address', 'validation')
    if (channel === 'sms' && to.replace(/[^\d]/g, '').length < 10) throw fail('Enter a mobile number with country code', 'validation')
    await dispatch([{ channel, person: { name: `Test (${me.name})`, email: channel === 'email' ? to : '', phone: channel === 'sms' ? to : '', hasApp: false }, event: 'Test message', subject: 'SecuredPD test message', body: `This is a test ${channel === 'sms' ? 'SMS' : 'email'} from SecuredPD, sent by ${me.name}.`, href: '/settings/outbox' }])
    await execute('audit.log', [{ action: 'NOTIFICATION_TEST', entity: { type: 'integration', id: channel, label: `Test ${channel}` }, reason: `Test ${channel} requested` }], contextFor(req, s.pid, deviceId(req)), { internal: true }).catch(() => {})
    const [last] = await outbox({ limit: 1 })
    return NextResponse.json({ message: last })
  } catch (e) {
    return errorResponse(e)
  }
}
