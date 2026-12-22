'use client'

import * as React from 'react'
import type { useRouter } from 'next/navigation'
import QRCode from 'qrcode'
import { Check, X, LogIn, LogOut, Send, QrCode, Clock, Pencil, Ban, XCircle, Eye, UserRound, ShieldAlert } from 'lucide-react'
import { db, getActor } from '../data/store'
import type { Visit } from '../data/types'
import { askReason, openForm, run, openCustom } from './dialogs'
import type { MenuAction } from './kit'
import { approveVisit, rejectVisit, checkIn, checkOut, sendPass, extendVisit, revokePass, cancelVisit, updateVisit, registerVisit, passStatus } from '../services/ops'
import { DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'

export function QR({ value, size = 180 }: { value: string; size?: number }) {
  const [src, setSrc] = React.useState('')
  React.useEffect(() => { QRCode.toDataURL(value, { margin: 1, width: size * 2, color: { dark: '#0b0f19', light: '#ffffff' } }).then(setSrc) }, [value, size])
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt="QR code" width={size} height={size} className="rounded-xl bg-white p-2" /> : <div style={{ width: size, height: size }} className="animate-pulse rounded-xl bg-muted" />
}

export function showPass(v: Visit) {
  const d = db()
  const visitor = d.visitors.find((x) => x.id === v.visitorId)!
  const host = d.employees.find((x) => x.id === v.hostId)!
  const ps = passStatus(v)
  return openCustom((close) => (
    <DialogContent className="sm:max-w-[400px]">
      <DialogHeader><DialogTitle>Visitor pass</DialogTitle><DialogDescription>{visitor.name} · {visitor.company}</DialogDescription></DialogHeader>
      <div className="flex flex-col items-center gap-3 rounded-2xl border bg-muted/40 p-5">
        <QR value={`${location.origin}/pass/${v.id}?c=${v.passCode}`} />
        <div className="mono text-lg font-semibold tracking-widest">{v.passCode}</div>
        <div className={ps.valid ? 'text-sm font-medium text-ok' : 'text-sm font-medium text-danger'}>{ps.label}</div>
        <div className="text-center text-xs text-muted-foreground">{v.date} · {v.start}–{v.end} · Host {host.name}<br />Zones: {v.zoneIds.map((z) => d.zones.find((x) => x.id === z)?.name).join(', ')}</div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={() => window.open(`/pass/${v.id}?c=${v.passCode}`, '_blank')}>Open pass page</Button>
        <Button onClick={() => { close(); sendPassDialog(v) }}><Send className="size-4" />Send pass</Button>
      </DialogFooter>
    </DialogContent>
  ))
}

export function sendPassDialog(v: Visit) {
  const visitor = db().visitors.find((x) => x.id === v.visitorId)!
  return openForm({
    title: 'Send visitor pass', description: `${visitor.name} · ${visitor.phone}${visitor.email ? ` · ${visitor.email}` : ''}`,
    fields: [{ name: 'channels', label: 'Send via', type: 'multiselect', required: true, options: [{ value: 'sms', label: 'SMS', hint: visitor.phone }, { value: 'email', label: 'Email', hint: visitor.email || 'no email' }, { value: 'whatsapp', label: 'WhatsApp', hint: visitor.phone }] }],
    initial: { channels: ['sms', ...(visitor.email ? ['email'] : [])] }, submitText: 'Send',
    onSubmit: (x) => run(() => sendPass(v.id, x.channels as never), { success: 'Pass sent', description: `Via ${(x.channels as string[]).join(', ')}` }),
  })
}

export function registerVisitDialog(router?: ReturnType<typeof useRouter>, preset: { hostId?: string; visitorId?: string } = {}) {
  const d = db()
  const me = getActor()
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
  const h = new Date(Date.now() + 5.5 * 3600_000).getUTCHours()
  const pad = (n: number) => String(Math.min(23, n)).padStart(2, '0')
  const meetZones = d.zones.filter((z) => !z.deletedAt && z.classification !== 'private' && z.classification !== 'high_security')
  return openForm({
    title: 'Register a visitor', wide: true,
    description: 'The host approves the visit (automatically if you are the host). The pass is a signed QR that expires at the end time. Watchlist checks run automatically.',
    fields: [
      { name: 'visitorId', label: 'Returning visitor', type: 'select', colSpan: 2, help: 'Leave empty to register a new visitor', options: [{ value: '__new', label: '— New visitor —' }, ...d.visitors.filter((v) => !v.deletedAt).map((v) => ({ value: v.id, label: v.name, hint: `${v.company}${v.watchlist ? ' · WATCHLIST' : ''}` }))] },
      { name: 'name', label: 'Visitor name', placeholder: 'Required for new visitors' },
      { name: 'phone', label: 'Mobile', type: 'tel', placeholder: '+91 98300 12345' },
      { name: 'email', label: 'Email', type: 'email' },
      { name: 'company', label: 'Company' },
      { name: 'idType', label: 'ID document', type: 'select', options: ['Aadhaar', 'PAN', 'Passport', 'Driving Licence', 'Voter ID'].map((x) => ({ value: x, label: x })) },
      { name: 'idLast4', label: 'ID last 4 digits', pattern: /^\d{4}$/, patternMessage: '4 digits' },
      { name: 'hostId', label: 'Host', type: 'select', required: true, options: d.employees.filter((e) => !e.deletedAt && e.status === 'active').map((e) => ({ value: e.id, label: e.name, hint: e.designation })) },
      { name: 'purpose', label: 'Purpose', required: true, placeholder: 'e.g. Audit meeting' },
      { name: 'date', label: 'Date', type: 'date', required: true },
      { name: 'vehiclePlate', label: 'Vehicle plate (optional)', placeholder: 'WB 06 K 4411' },
      { name: 'start', label: 'From', type: 'time', required: true },
      { name: 'end', label: 'Until', type: 'time', required: true },
      { name: 'zoneIds', label: 'Allowed zones', type: 'multiselect', required: true, colSpan: 2, options: meetZones.map((z) => ({ value: z.id, label: z.name, hint: z.code })) },
      { name: 'escortId', label: 'Escort (optional)', type: 'select', colSpan: 2, options: [{ value: '__none', label: 'No escort' }, ...d.employees.filter((e) => e.role === 'security_officer' || e.role === 'receptionist').map((e) => ({ value: e.id, label: e.name, hint: e.designation }))] },
    ],
    initial: { visitorId: preset.visitorId ?? '__new', hostId: preset.hostId ?? me.employeeId, date: today, start: `${pad(h + 1)}:00`, end: `${pad(h + 3)}:00`, idType: 'Aadhaar', zoneIds: ['zn-ta-lob', 'zn-ta-c1a'], escortId: '__none' },
    validate: (v) => (v.visitorId === '__new' && (!v.name || !v.phone) ? 'Enter the new visitor’s name and mobile, or pick a returning visitor' : null),
    submitText: 'Register visit',
    onSubmit: async (v) => {
      const visit = await run(() => registerVisit({ visitorId: v.visitorId === '__new' ? undefined : v.visitorId, name: v.name, phone: v.phone, email: v.email, company: v.company, idType: v.idType, idLast4: v.idLast4, hostId: v.hostId, purpose: v.purpose, date: v.date, start: v.start, end: v.end, zoneIds: v.zoneIds, vehiclePlate: v.vehiclePlate, escortId: v.escortId === '__none' ? null : v.escortId }), {
        success: (r) => (r.status === 'approved' ? 'Visit registered and approved' : 'Visit registered — waiting for approval'),
        description: (r) => `Pass ${r.passCode}`,
      })
      if (visit && router) router.push(`/visitors/${visit.id}`)
    },
  })
}

export function visitActions(v: Visit, router: ReturnType<typeof useRouter>, opts: { inDetail?: boolean } = {}): MenuAction[] {
  const visitor = db().visitors.find((x) => x.id === v.visitorId)
  const name = visitor?.name ?? 'Visitor'
  return [
    { label: 'Open visit', icon: Eye, hidden: opts.inDetail, onSelect: () => router.push(`/visitors/${v.id}`) },
    { label: 'Approve', icon: Check, hidden: v.status !== 'pending', onSelect: () => run(() => approveVisit(v.id), { success: `${name}'s visit approved`, description: 'Pass is now valid in its time window' }) },
    { label: 'Reject…', icon: X, hidden: v.status !== 'pending', onSelect: async () => { const r = await askReason({ title: `Reject ${name}'s visit?`, confirmText: 'Reject', destructive: true }); if (r) run(() => rejectVisit(v.id, r), { success: 'Visit rejected' }) } },
    { label: 'Check in', icon: LogIn, hidden: v.status !== 'approved', onSelect: () => run(() => checkIn(v.id), { success: `${name} checked in`, description: 'Host notified' }) },
    { label: 'Check out', icon: LogOut, hidden: v.status !== 'checked_in', onSelect: () => run(() => checkOut(v.id), { success: `${name} checked out` }) },
    { label: 'Show pass', icon: QrCode, hidden: !['approved', 'checked_in'].includes(v.status), onSelect: () => showPass(v) },
    { label: 'Send pass…', icon: Send, hidden: !['approved', 'checked_in'].includes(v.status), onSelect: () => sendPassDialog(v) },
    { label: 'Extend visit…', icon: Clock, hidden: !['approved', 'checked_in'].includes(v.status), onSelect: () => openForm({ title: 'Extend visit', fields: [{ name: 'end', label: 'New end time', type: 'time', required: true }], initial: { end: v.end }, onSubmit: (x) => run(() => extendVisit(v.id, String(x.end)), { success: `Extended until ${x.end}` }) }) },
    { label: 'Edit details…', icon: Pencil, hidden: !['pending', 'approved'].includes(v.status), onSelect: () => openForm({ title: 'Edit visit', wide: true, fields: [{ name: 'purpose', label: 'Purpose', required: true }, { name: 'date', label: 'Date', type: 'date', required: true }, { name: 'start', label: 'From', type: 'time', required: true }, { name: 'end', label: 'Until', type: 'time', required: true }, { name: 'zoneIds', label: 'Allowed zones', type: 'multiselect', required: true, colSpan: 2, options: db().zones.filter((z) => !z.deletedAt && z.classification !== 'private').map((z) => ({ value: z.id, label: z.name })) }], initial: v, validate: (x) => (x.end <= x.start ? 'End must be after start' : null), onSubmit: (x) => run(() => updateVisit(v.id, { purpose: x.purpose, date: x.date, start: x.start, end: x.end, zoneIds: x.zoneIds }), { success: 'Visit updated' }) }) },
    { label: 'Visitor profile', icon: UserRound, onSelect: () => router.push(`/visitors/people/${v.visitorId}`) },
    { label: 'Report outside approved area…', icon: ShieldAlert, hidden: v.status !== 'checked_in', onSelect: () => openForm({ title: 'Report visitor outside approved area', fields: [{ name: 'zone', label: 'Where was the visitor seen?', type: 'select', required: true, options: db().zones.filter((z) => !z.deletedAt && !v.zoneIds.includes(z.id)).map((z) => ({ value: z.name, label: z.name })) }], submitText: 'Raise incident', onSubmit: async (x) => { const { reportVisitorViolation } = await import('../services/ops'); const inc = await run(() => reportVisitorViolation(v.id, String(x.zone)), { success: (i) => `Incident #${i.number} raised` }); if (inc) router.push(`/incidents/${inc.id}`) } }) },
    { label: 'Revoke pass…', icon: Ban, destructive: true, separatorBefore: true, hidden: !['approved', 'checked_in'].includes(v.status), onSelect: async () => { const r = await askReason({ title: `Revoke ${name}'s pass?`, description: 'The QR stops working immediately at every gate.', confirmText: 'Revoke pass', destructive: true }); if (r) run(() => revokePass(v.id, r), { success: 'Pass revoked' }) } },
    { label: 'Cancel visit…', icon: XCircle, destructive: true, hidden: !['pending', 'approved'].includes(v.status), onSelect: async () => { const r = await askReason({ title: `Cancel ${name}'s visit?`, confirmText: 'Cancel visit', destructive: true }); if (r) run(() => cancelVisit(v.id, r), { success: 'Visit cancelled' }) } },
  ]
}

export function copyText(t: string) {
  navigator.clipboard?.writeText(t)
  toast.success('Copied')
}
