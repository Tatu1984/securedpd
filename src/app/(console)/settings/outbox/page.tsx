'use client'

import * as React from 'react'
import Link from 'next/link'
import { Mail, MessageSquare, Smartphone, RefreshCw, Send, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Glass, Pill } from '@/securedpd/ui/kit'
import { dts } from '@/securedpd/lib/format'

// Every SMS, email and push SecuredPD sent, or could not send, with the reason (MOB-008).

interface Row { id: string; createdAt: string; channel: 'email' | 'sms' | 'push'; to: string; recipient: string; event: string; subject: string; body: string; href: string; status: 'sent' | 'delivered_in_app' | 'not_configured' | 'failed'; error: string | null }
const ICON = { email: Mail, sms: MessageSquare, push: Smartphone }
const STATUS: Record<Row['status'], { label: string; tone: 'ok' | 'warn' | 'danger' | 'info' }> = {
  sent: { label: 'Sent', tone: 'ok' }, delivered_in_app: { label: 'In app inbox', tone: 'info' }, not_configured: { label: 'Not sent — provider not configured', tone: 'warn' }, failed: { label: 'Failed', tone: 'danger' },
}

export default function OutboxPage() {
  const [data, setData] = React.useState<{ channels: { email: boolean; sms: boolean; push: boolean }; messages: Row[] } | null>(null)
  const [status, setStatus] = React.useState('all')
  const [loading, setLoading] = React.useState(false)
  const [test, setTest] = React.useState<{ channel: 'email' | 'sms'; to: string }>({ channel: 'email', to: '' })
  const [sending, setSending] = React.useState(false)
  const [reload, setReload] = React.useState(0)
  React.useEffect(() => {
    let stop = false
    fetch(`/api/v1/outbox${status !== 'all' ? `?status=${status}` : ''}`)
      .then(async (r) => { const b = await r.json(); if (!r.ok) throw new Error(b.error); if (!stop) setData(b) })
      .catch((e) => toast.error('Could not load the outbox', { description: (e as Error).message }))
      .finally(() => { if (!stop) setLoading(false) })
    return () => { stop = true }
  }, [status, reload])
  const load = () => { setLoading(true); setReload((n) => n + 1) }
  const sendTest = async () => {
    setSending(true)
    try {
      const r = await fetch('/api/v1/outbox/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(test) })
      const b = await r.json()
      if (!r.ok) throw new Error(b.error)
      const m = b.message as Row
      if (m.status === 'sent') toast.success('Test message sent', { description: m.to })
      else toast.error(STATUS[m.status].label, { description: m.error ?? undefined })
      load()
    } catch (e) { toast.error('Test failed', { description: (e as Error).message }) } finally { setSending(false) }
  }
  const counts = (data?.messages ?? []).reduce<Record<string, number>>((a, m) => ({ ...a, [m.status]: (a[m.status] ?? 0) + 1 }), {})
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-lg font-semibold">Message outbox</h2><p className="max-w-3xl text-sm text-muted-foreground">Every SMS, email and push notification SecuredPD sent for escalations, held vehicles, visitor passes and evacuations — or could not send, and why. Which events use which channel is set in Notifications.</p></div>
        <Button variant="outline" onClick={load} disabled={loading}>{loading ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}Refresh</Button>
      </div>
      <div className="mb-4 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <Glass className="p-4">
          <div className="mb-2 font-semibold">Channels</div>
          <div className="space-y-2 text-sm">
            <div className="flex items-center justify-between"><span className="flex items-center gap-2"><Mail className="size-4" />Email (SMTP)</span>{data?.channels.email ? <Pill tone="ok">Configured</Pill> : <Pill tone="warn">Not configured — set SMTP_HOST, SMTP_USER, SMTP_PASS, SMTP_FROM</Pill>}</div>
            <div className="flex items-center justify-between"><span className="flex items-center gap-2"><MessageSquare className="size-4" />SMS (MSG91)</span>{data?.channels.sms ? <Pill tone="ok">Configured</Pill> : <Pill tone="warn">Not configured — set MSG91_AUTH_KEY, MSG91_TEMPLATE_ID</Pill>}</div>
            <div className="flex items-center justify-between"><span className="flex items-center gap-2"><Smartphone className="size-4" />Push</span><Pill tone="info">SecuredPD app inbox (FCM / APNs with the native app)</Pill></div>
          </div>
        </Glass>
        <Glass className="p-4">
          <div className="mb-2 font-semibold">Send a test</div>
          <div className="flex flex-wrap gap-2">
            <Select value={test.channel} onValueChange={(v) => setTest({ channel: v as 'email' | 'sms', to: '' })}>
              <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="email">Email</SelectItem><SelectItem value="sms">SMS</SelectItem></SelectContent>
            </Select>
            <Input className="min-w-56 flex-1" placeholder={test.channel === 'email' ? 'name@example.com' : '+91 98xxxxxxxx'} value={test.to} onChange={(e) => setTest({ ...test, to: e.target.value })} />
            <Button onClick={sendTest} disabled={sending || !test.to.trim()}>{sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}Send</Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">A real message goes out when the channel is configured; otherwise the outbox records why it was not sent.</p>
        </Glass>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-64"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All messages</SelectItem>{Object.entries(STATUS).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}</SelectContent>
        </Select>
        {Object.entries(counts).map(([k, n]) => <Pill key={k} tone={STATUS[k as Row['status']].tone}>{STATUS[k as Row['status']].label}: {n}</Pill>)}
      </div>
      <Glass className="overflow-hidden">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-xs text-muted-foreground"><tr><th className="p-3">Time</th><th className="p-3">Channel</th><th className="p-3">To</th><th className="p-3">Event</th><th className="p-3">Message</th><th className="p-3">Status</th></tr></thead>
          <tbody>
            {(data?.messages ?? []).map((m) => {
              const I = ICON[m.channel]
              return (
                <tr key={m.id} className="border-b last:border-0 align-top">
                  <td className="p-3 text-xs whitespace-nowrap">{dts(m.createdAt)}</td>
                  <td className="p-3"><span className="flex items-center gap-1.5 text-xs"><I className="size-4" />{m.channel.toUpperCase()}</span></td>
                  <td className="p-3 text-xs"><div className="font-medium">{m.recipient}</div><div className="text-muted-foreground">{m.to}</div></td>
                  <td className="p-3 text-xs">{m.event}</td>
                  <td className="max-w-md p-3 text-xs"><Link href={m.href} className="font-medium hover:underline">{m.subject}</Link><div className="line-clamp-2 text-muted-foreground">{m.body}</div></td>
                  <td className="p-3 text-xs"><Pill tone={STATUS[m.status].tone}>{STATUS[m.status].label}</Pill>{m.error && m.status !== 'not_configured' && <div className="mt-1 text-muted-foreground">{m.error}</div>}</td>
                </tr>
              )
            })}
            {data && !data.messages.length && <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">No messages yet. They appear here when an alert, visitor pass or evacuation goes out.</td></tr>}
          </tbody>
        </table>
      </Glass>
    </div>
  )
}
