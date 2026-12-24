'use client'

import { useRouter } from 'next/navigation'
import { regionInfo, regionNow } from '@/securedpd/data/locale'
import { Smartphone, Laptop, ShieldOff, ShieldCheck, LogOut, Eye, MapPin, SearchCheck, AlertOctagon, Ban, Tablet } from 'lucide-react'
import type { Device, LoginEvent, Session } from '../data/types'
import { DataTable } from './data-table'
import { PersonCell, Pill, StatusBadge } from './kit'
import { askReason, confirmDialog, run, openCustom } from './dialogs'
import { revokeDevice, markDeviceLost, reactivateDevice, approveDevice, endSession } from '../services/people'
import { ago, dts } from '../lib/format'
import { useDB, recordAudit } from '../data/store'
import { DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { KV } from './kit'
import { toast } from 'sonner'

const KIND_ICON = { phone: Smartphone, workstation: Laptop, tablet: Tablet }

export function deviceActions(d: Device, ownerName: string, router: ReturnType<typeof useRouter>) {
  return [
    { label: 'Device details', icon: Eye, onSelect: () => openCustom(() => (
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader><DialogTitle>{d.model}</DialogTitle><DialogDescription>{ownerName} · {d.kind}</DialogDescription></DialogHeader>
        <KV items={[['Operating system', d.os], ['App / agent', d.appVersion], ['MDM serial', d.mdmSerial ?? 'Not MDM-enrolled'], ['IMEI (from MDM)', d.imei ?? '—'], ['Attestation', d.attestation], ['Rooted / jailbroken', d.rooted ? 'Yes' : 'No'], ['First registered', dts(d.firstSeen)], ['Last seen', `${dts(d.lastSeen)} · ${d.lastIp}`], ['Status', d.status], ['Device ID', d.id]]} />
        <p className="text-xs text-muted-foreground">IMEI and serial come from Microsoft Intune for institution-issued phones; mobile apps cannot read them directly.</p>
      </DialogContent>
    )) },
    { label: 'Approve device', icon: ShieldCheck, hidden: d.status !== 'pending', onSelect: async () => { const r = await confirmDialog({ title: `Approve ${d.model} for ${ownerName}?`, description: 'The phone becomes a trusted credential. Make sure the person confirmed this is their new device.', confirmText: 'Approve device' }); if (r.ok) run(() => approveDevice(d.id), { success: 'Device approved' }) } },
    { label: 'Reactivate', icon: ShieldCheck, hidden: d.status === 'active' || d.status === 'pending', onSelect: async () => { const r = await askReason({ title: `Reactivate ${d.model}?`, confirmText: 'Reactivate' }); if (r) run(() => reactivateDevice(d.id, r), { success: 'Device reactivated' }) } },
    { label: 'Report lost…', icon: AlertOctagon, hidden: d.status === 'lost', onSelect: async () => { const r = await askReason({ title: `Report ${d.model} lost?`, description: 'The device is revoked, its sessions end, and it is wiped of credentials when it next connects.', confirmText: 'Report lost', destructive: true, reasonLabel: 'Where / when was it lost?' }); if (r) run(() => markDeviceLost(d.id, r), { success: 'Device reported lost', description: 'Credentials revoked · sessions ended' }) } },
    { label: 'Revoke device…', icon: Ban, destructive: true, hidden: d.status === 'revoked', separatorBefore: true, onSelect: async () => { const r = await askReason({ title: `Revoke ${d.model}?`, description: 'It stops working as a credential within 5 seconds at every gate and door.', confirmText: 'Revoke', destructive: true }); if (r) run(() => revokeDevice(d.id, r), { success: 'Device revoked', undo: () => reactivateDevice(d.id, 'Undo revoke') }) } },
    { label: 'Search audit for this device', icon: SearchCheck, onSelect: () => router.push(`/audit?q=${encodeURIComponent(d.lastIp)}`) },
  ]
}

export function DevicesTable({ rows, showOwner = true, exportName = 'devices' }: { rows: Device[]; showOwner?: boolean; exportName?: string }) {
  const router = useRouter()
  const employees = useDB((d) => d.employees)
  const owner = (id: string) => employees.find((e) => e.id === id)?.name ?? 'Unknown'
  return (
    <DataTable<Device>
      rows={rows}
      exportName={exportName}
      exportRow={(d) => ({ owner: owner(d.userId), kind: d.kind, model: d.model, os: d.os, app: d.appVersion, mdmSerial: d.mdmSerial, imei: d.imei, attestation: d.attestation, rooted: d.rooted, mdmEnrolled: d.mdmEnrolled, status: d.status, firstSeen: d.firstSeen, lastSeen: d.lastSeen, lastIp: d.lastIp })}
      search={{ placeholder: 'Search model, owner, IP, serial…', text: (d) => `${d.model} ${owner(d.userId)} ${d.lastIp} ${d.mdmSerial ?? ''} ${d.imei ?? ''}` }}
      filters={[
        { key: 'status', label: 'Statuses', options: ['active', 'pending', 'revoked', 'lost'].map((v) => ({ value: v, label: v })), predicate: (d, v) => d.status === v },
        { key: 'kind', label: 'Types', options: [{ value: 'phone', label: 'Phones' }, { value: 'workstation', label: 'Workstations' }], predicate: (d, v) => d.kind === v },
        { key: 'risk', label: 'Compliance', options: [{ value: 'nonmdm', label: 'Not MDM-enrolled' }, { value: 'rooted', label: 'Rooted / jailbroken' }, { value: 'att', label: 'Attestation failed' }], predicate: (d, v) => (v === 'nonmdm' ? !d.mdmEnrolled : v === 'rooted' ? d.rooted : d.attestation === 'failed') },
      ]}
      columns={[
        ...(showOwner ? [{ key: 'owner', header: 'Owner', cell: (d: Device) => <PersonCell id={d.userId} />, sort: (d: Device) => owner(d.userId) }] : []),
        { key: 'model', header: 'Device', cell: (d) => { const I = KIND_ICON[d.kind]; return <span className="flex items-center gap-2"><I className="size-4 text-muted-foreground" /><span><span className="block font-medium">{d.model}</span><span className="text-xs text-muted-foreground">{d.os} · v{d.appVersion.replace('agent ', '')}</span></span></span> }, sort: (d) => d.model },
        { key: 'ids', header: 'Serial / IMEI', cell: (d) => <span className="mono text-[11px] text-muted-foreground">{d.mdmSerial ?? '—'}<span className="block">{d.imei ?? ''}</span></span>, hideable: true },
        { key: 'compliance', header: 'Compliance', cell: (d) => <span className="flex flex-wrap gap-1">{d.attestation === 'passed' ? <Pill tone="ok">attested</Pill> : <Pill tone={d.attestation === 'failed' ? 'danger' : 'warn'}>attestation {d.attestation}</Pill>}{!d.mdmEnrolled && <Pill tone="warn">no MDM</Pill>}{d.rooted && <Pill tone="danger">rooted</Pill>}</span> },
        { key: 'last', header: 'Last seen', cell: (d) => <span className="text-xs"><span className="block">{ago(d.lastSeen)}</span><span className="mono text-muted-foreground">{d.lastIp}</span></span>, sort: (d) => d.lastSeen },
        { key: 'first', header: 'First registered', cell: (d) => <span className="text-xs text-muted-foreground">{dts(d.firstSeen)}</span>, sort: (d) => d.firstSeen, hideable: true, defaultHidden: true },
        { key: 'status', header: 'Status', cell: (d) => <StatusBadge status={d.status} />, sort: (d) => d.status },
      ]}
      rowActions={(d) => deviceActions(d, owner(d.userId), router)}
      empty={{ title: 'No devices', description: 'Issue a binding code to register a phone.' }}
    />
  )
}

export function SessionsTable({ rows, showOwner = true, exportName = 'sessions' }: { rows: Session[]; showOwner?: boolean; exportName?: string }) {
  const employees = useDB((d) => d.employees)
  const devices = useDB((d) => d.devices)
  const owner = (id: string) => employees.find((e) => e.id === id)?.name ?? 'Unknown'
  return (
    <DataTable<Session>
      rows={rows}
      exportName={exportName}
      exportRow={(s) => ({ user: owner(s.userId), channel: s.channel, ip: s.ip, city: s.geo.city, country: s.geo.country, isp: s.geo.asn, started: s.startedAt, lastActivity: s.lastActivity, ended: s.endedAt, endReason: s.endReason, endedBy: s.endedBy })}
      search={{ placeholder: 'Search user, IP, city…', text: (s) => `${owner(s.userId)} ${s.ip} ${s.geo.city} ${s.geo.country}` }}
      filters={[
        { key: 'state', label: 'States', options: [{ value: 'active', label: 'Active' }, { value: 'ended', label: 'Ended' }], predicate: (s, v) => (v === 'active' ? !s.endedAt : !!s.endedAt) },
        { key: 'channel', label: 'Channels', options: ['web', 'mobile', 'workstation'].map((v) => ({ value: v, label: v })), predicate: (s, v) => s.channel === v },
        { key: 'geo', label: 'Location', options: [{ value: 'in', label: regionInfo().label }, { value: 'abroad', label: `Outside ${regionNow() === 'US' ? 'the US' : regionInfo().label}` }], predicate: (s, v) => (v === 'in' ? s.geo.country === regionNow() : s.geo.country !== regionNow()) },
      ]}
      columns={[
        ...(showOwner ? [{ key: 'user', header: 'User', cell: (s: Session) => <PersonCell id={s.userId} />, sort: (s: Session) => owner(s.userId) }] : []),
        { key: 'channel', header: 'Channel', cell: (s) => <span className="capitalize">{s.channel}</span> },
        { key: 'device', header: 'Device', cell: (s) => { const d = devices.find((x) => x.id === s.deviceId); return <span className="text-xs">{d ? `${d.model} · ${d.os}` : s.userAgent.slice(0, 40)}</span> } },
        { key: 'where', header: 'IP & location', cell: (s) => <span className="text-xs"><span className="mono block">{s.ip}</span><span className="flex items-center gap-1 text-muted-foreground"><MapPin className="size-3" />{s.geo.city}, {s.geo.country}{s.geo.country !== 'IN' && <Pill tone="danger" className="ml-1">abroad</Pill>}</span></span> },
        { key: 'start', header: 'Started', cell: (s) => <span className="text-xs">{ago(s.startedAt)}</span>, sort: (s) => s.startedAt },
        { key: 'last', header: 'Last activity', cell: (s) => <span className="text-xs">{s.endedAt ? <span className="text-muted-foreground">Ended {ago(s.endedAt)}{s.endedBy ? ` by ${s.endedBy}` : ''}</span> : ago(s.lastActivity)}</span>, sort: (s) => s.lastActivity },
        { key: 'status', header: 'Status', cell: (s) => <StatusBadge status={s.endedAt ? 'closed' : 'active'} label={s.endedAt ? 'Ended' : 'Active'} /> },
      ]}
      rowActions={(s) => [
        { label: 'Session details', icon: Eye, onSelect: () => openCustom(() => (<DialogContent><DialogHeader><DialogTitle>Session · {owner(s.userId)}</DialogTitle><DialogDescription>{s.channel} session</DialogDescription></DialogHeader><KV items={[['IP', s.ip], ['Location', `${s.geo.city}, ${s.geo.region}, ${s.geo.country}`], ['ISP / ASN', s.geo.asn], ['User agent', s.userAgent], ['Started', dts(s.startedAt)], ['Last activity', dts(s.lastActivity)], ['Ended', s.endedAt ? `${dts(s.endedAt)} — ${s.endReason}` : 'Still active'], ['Session ID', s.id]]} /></DialogContent>)) },
        { label: 'Sign out this session…', icon: LogOut, destructive: true, hidden: !!s.endedAt, onSelect: async () => { const r = await askReason({ title: 'Sign out this session?', description: `${owner(s.userId)} · ${s.channel} · ${s.ip} (${s.geo.city}). Takes effect within 10 seconds.`, confirmText: 'Sign out', destructive: true }); if (r) run(() => endSession(s.id, r), { success: 'Session ended' }) } },
      ]}
      empty={{ title: 'No sessions' }}
    />
  )
}

export function LoginsTable({ rows, exportName = 'login-activity', showUser = true }: { rows: LoginEvent[]; exportName?: string; showUser?: boolean }) {
  return (
    <DataTable<LoginEvent>
      rows={rows}
      exportName={exportName}
      exportRow={(l) => ({ time: l.at, user: l.username, result: l.result, reason: l.reason, method: l.method, channel: l.channel, ip: l.ip, city: l.geo.city, region: l.geo.region, country: l.geo.country, isp: l.geo.asn, device: l.deviceLabel, userAgent: l.userAgent, risk: l.risk.join(';') })}
      search={{ placeholder: 'Search user, IP, city, device…', text: (l) => `${l.username} ${l.ip} ${l.geo.city} ${l.geo.country} ${l.deviceLabel}` }}
      filters={[
        { key: 'result', label: 'Results', options: [{ value: 'success', label: 'Successful' }, { value: 'failed', label: 'Failed' }], predicate: (l, v) => l.result === v },
        { key: 'risk', label: 'Risk', options: [{ value: 'any', label: 'Any risk flag' }, { value: 'new_device', label: 'New device' }, { value: 'impossible_travel', label: 'Impossible travel' }, { value: 'new_country', label: 'New country' }, { value: 'repeated_failures', label: 'Repeated failures' }], predicate: (l, v) => (v === 'any' ? l.risk.length > 0 : l.risk.includes(v)) },
        { key: 'method', label: 'Methods', options: ['passkey', 'mobile_approval', 'password_otp', 'sso'].map((v) => ({ value: v, label: v.replace('_', ' ') })), predicate: (l, v) => l.method === v },
        { key: 'channel', label: 'Channels', options: ['web', 'mobile', 'workstation'].map((v) => ({ value: v, label: v })), predicate: (l, v) => l.channel === v },
      ]}
      columns={[
        { key: 'at', header: 'When', cell: (l) => <span className="text-xs"><span className="block">{dts(l.at)}</span><span className="text-muted-foreground">{ago(l.at)}</span></span>, sort: (l) => l.at },
        ...(showUser ? [{ key: 'user', header: 'User', cell: (l: LoginEvent) => (l.userId ? <PersonCell id={l.userId} sub={l.username} /> : <span className="mono text-xs">{l.username}</span>), sort: (l: LoginEvent) => l.username }] : []),
        { key: 'result', header: 'Result', cell: (l) => <span><StatusBadge status={l.result === 'success' ? 'success' : 'failed'} label={l.result} />{l.reason && <span className="block text-[11px] text-muted-foreground">{l.reason}</span>}</span> },
        { key: 'method', header: 'Method', cell: (l) => <span className="text-xs capitalize">{l.method.replace('_', ' ')} · {l.channel}</span>, hideable: true },
        { key: 'ip', header: 'IP address', cell: (l) => <span className="mono text-xs">{l.ip}<span className="block text-muted-foreground">{l.geo.asn}</span></span> },
        { key: 'geo', header: 'Location', cell: (l) => <span className="flex items-center gap-1 text-xs"><MapPin className="size-3 text-muted-foreground" />{l.geo.city}, {l.geo.country}</span>, sort: (l) => l.geo.country },
        { key: 'device', header: 'Device', cell: (l) => <span className="text-xs">{l.deviceLabel}</span>, hideable: true },
        { key: 'risk', header: 'Risk', cell: (l) => <span className="flex flex-wrap gap-1">{l.risk.length ? l.risk.map((r) => <Pill key={r} tone={r === 'impossible_travel' || r === 'repeated_failures' ? 'danger' : 'warn'}>{r.replace(/_/g, ' ')}</Pill>) : <span className="text-xs text-muted-foreground">—</span>}</span> },
      ]}
      rowActions={(l) => [
        { label: 'Login details', icon: Eye, onSelect: () => openCustom(() => (<DialogContent><DialogHeader><DialogTitle>{l.result === 'success' ? 'Successful' : 'Failed'} sign-in</DialogTitle><DialogDescription>{l.username} · {dts(l.at)}</DialogDescription></DialogHeader><KV items={[['IP address', l.ip], ['City / region', `${l.geo.city}, ${l.geo.region}`], ['Country', l.geo.country], ['ISP / ASN', l.geo.asn], ['Coordinates', `${l.geo.lat}, ${l.geo.lng}`], ['Method', l.method.replace('_', ' ')], ['Channel', l.channel], ['Device', l.deviceLabel], ['User agent', l.userAgent], ['Risk flags', l.risk.join(', ') || 'None'], ['Failure reason', l.reason ?? '—']]} /></DialogContent>)) },
        { label: 'Block this IP for 30 min', icon: ShieldOff, destructive: true, onSelect: async () => { const r = await confirmDialog({ title: `Block ${l.ip}?`, description: 'Sign-ins from this address are refused for 30 minutes at the gateway.', confirmText: 'Block IP', destructive: true }); if (r.ok) { recordAudit({ action: 'IP_BLOCKED', entity: { type: 'ip', id: l.ip, label: `${l.ip} (${l.geo.city}, ${l.geo.country})` }, reason: 'Blocked for 30 minutes from login activity' }); toast.success(`${l.ip} blocked for 30 minutes`, { description: 'Gateway rate-limit rule added · recorded in the audit trail' }) } } },
      ]}
      empty={{ title: 'No sign-ins recorded' }}
    />
  )
}
