'use client'

import * as React from 'react'
import Link from 'next/link'
import { tzLabel } from '@/securedpd/lib/format'
import { useRouter } from 'next/navigation'
import { Eye, Copy, User, Fingerprint, MonitorSmartphone, Globe2, ArrowRight } from 'lucide-react'
import { toast } from 'sonner'
import type { AuditRecord } from '../data/types'
import { DataTable } from './data-table'
import { Avatar, KV, Pill, type Tone } from './kit'
import { openCustom } from './dialogs'
import { dts, ago, sentence } from '../lib/format'
import { DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ROLE_LABEL } from '../data/store'

export function actionTone(a: string): Tone {
  if (/DELETE|REVOKE|SUSPEND|TERMINATE|DENY|REJECT|FAILED|LOCKDOWN|DISABLE|BLOCK|LOST/.test(a)) return 'danger'
  if (/OVERRIDE|MANUAL|EXPORT|SENSITIVE|ESCALAT|BREAK_GLASS|RISK/.test(a)) return 'warn'
  if (/LOGIN|LOGOUT|SESSION/.test(a)) return 'info'
  if (/CREATE|APPROVE|RESTORE|ENROL|ALLOWED|ENABLE|REACTIVATE|BIND|PASSED/.test(a)) return 'ok'
  return 'muted'
}

function fmt(v: unknown) {
  if (v === null || v === undefined || v === '') return '—'
  if (typeof v === 'object') return JSON.stringify(v).slice(0, 140)
  return String(v)
}

const ENTITY_HREF: Record<string, (id: string) => string> = {
  employee: (id) => `/people/${id}`, vehicle: (id) => `/vehicles/register/${id}`, incident: (id) => `/incidents/${id}`, zone: (id) => `/zones/${id}`, camera: (id) => `/cameras/${id}`, visit: (id) => `/visitors/${id}`, visitor: (id) => `/visitors/people/${id}`, vehicle_session: (id) => `/vehicles/sessions/${id}`, emergency: (id) => `/emergency/${id}`,
}

export function openAuditRecord(r: AuditRecord) {
  return openCustom(() => (
    <DialogContent className="sm:max-w-[640px]">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><Pill tone={actionTone(r.action)}>{r.action.replace(/_/g, ' ')}</Pill><span className="truncate">{r.entity.label}</span></DialogTitle>
        <DialogDescription>Audit record #{r.seq} · {dts(r.at)} {tzLabel()}</DialogDescription>
      </DialogHeader>
      <div className="space-y-4 text-sm">
        <KV items={[
          [<span key="a" className="flex items-center gap-1"><User className="size-3" />Who</span>, `${r.actor.name} · ${ROLE_LABEL[r.actor.role]}`],
          [<span key="b" className="flex items-center gap-1"><Globe2 className="size-3" />From where</span>, <span key="ip" className="mono">{r.ip} · {r.geo.city}, {r.geo.country}</span>],
          [<span key="c" className="flex items-center gap-1"><MonitorSmartphone className="size-3" />Device</span>, r.deviceLabel],
          ['Site', r.site],
          ['Entity', `${r.entity.type} · ${r.entity.id}`],
          ['Result', r.result],
        ]} />
        {r.reason && <div><div className="text-xs text-muted-foreground">Reason</div><div className="mt-1 rounded-lg bg-muted px-3 py-2">{r.reason}</div></div>}
        {r.changes.length > 0 && (
          <div>
            <div className="mb-1 text-xs text-muted-foreground">Changes</div>
            <div className="overflow-hidden rounded-lg border">
              <table className="w-full text-xs">
                <thead className="bg-muted/60 text-left text-muted-foreground"><tr><th className="px-3 py-1.5">Field</th><th className="px-3 py-1.5">Before</th><th className="px-3 py-1.5">After</th></tr></thead>
                <tbody>{r.changes.map((c, i) => <tr key={i} className="border-t"><td className="px-3 py-1.5 font-medium">{c.field}</td><td className="px-3 py-1.5 text-danger line-through decoration-danger/40">{fmt(c.before)}</td><td className="px-3 py-1.5 text-ok">{fmt(c.after)}</td></tr>)}</tbody>
              </table>
            </div>
          </div>
        )}
        <div className="rounded-lg border bg-muted/40 p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold"><Fingerprint className="size-3.5" />Tamper evidence</div>
          <div className="mono mt-1.5 break-all text-[11px] text-muted-foreground">prev: {r.prevHash.slice(0, 32)}…<br />hash: {r.hash}</div>
          <button className="mt-2 flex items-center gap-1 text-xs text-primary hover:underline" onClick={() => { navigator.clipboard?.writeText(r.hash); toast.success('Hash copied') }}><Copy className="size-3" />Copy hash</button>
        </div>
        {ENTITY_HREF[r.entity.type] && <Link href={ENTITY_HREF[r.entity.type](r.entity.id)} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">Open {r.entity.type.replace('_', ' ')}<ArrowRight className="size-3.5" /></Link>}
      </div>
    </DialogContent>
  ))
}

export function AuditTable({ rows, exportName = 'audit-trail', pageSize = 12, compact, initialQuery }: { rows: AuditRecord[]; exportName?: string; pageSize?: number; compact?: boolean; initialQuery?: string }) {
  const router = useRouter()
  const data = React.useMemo(() => [...rows].reverse(), [rows])
  const actions = React.useMemo(() => [...new Set(rows.map((r) => r.action))].sort(), [rows])
  const types = React.useMemo(() => [...new Set(rows.map((r) => r.entity.type))].sort(), [rows])
  return (
    <DataTable<AuditRecord>
      rows={data}
      initialQuery={initialQuery}
      pageSize={pageSize}
      exportName={exportName}
      exportRow={(r) => ({ seq: r.seq, timeUtc: r.at, actor: r.actor.name, role: r.actor.role, action: r.action, entityType: r.entity.type, entity: r.entity.label, reason: r.reason, changes: r.changes.map((c) => `${c.field}: ${fmt(c.before)} → ${fmt(c.after)}`).join('; '), ip: r.ip, city: r.geo.city, country: r.geo.country, device: r.deviceLabel, site: r.site, result: r.result, hash: r.hash })}
      search={{ placeholder: 'Search actor, entity, IP, reason…', text: (r) => `${r.actor.name} ${r.entity.label} ${r.ip} ${r.reason ?? ''} ${r.action} ${r.deviceLabel}` }}
      filters={compact ? [] : [
        { key: 'action', label: 'Actions', options: actions.map((a) => ({ value: a, label: sentence(a.toLowerCase()) })), predicate: (r, v) => r.action === v },
        { key: 'type', label: 'Record types', options: types.map((a) => ({ value: a, label: sentence(a) })), predicate: (r, v) => r.entity.type === v },
        { key: 'sens', label: 'Sensitivity', options: [{ value: 'sensitive', label: 'Sensitive only' }, { value: 'normal', label: 'Normal only' }], predicate: (r, v) => (v === 'sensitive' ? r.sensitive : !r.sensitive) },
      ]}
      onRowClick={(r) => openAuditRecord(r)}
      columns={[
        { key: 'at', header: 'When', cell: (r) => <span className="text-xs"><span className="block">{dts(r.at)}</span><span className="text-muted-foreground">{ago(r.at)}</span></span>, sort: (r) => r.at },
        { key: 'actor', header: 'Who', cell: (r) => <span className="flex items-center gap-2"><Avatar name={r.actor.name} size={24} /><span><span className="block text-[13px] font-medium leading-tight">{r.actor.name}</span><span className="text-[11px] text-muted-foreground">{ROLE_LABEL[r.actor.role]}</span></span></span>, sort: (r) => r.actor.name },
        { key: 'action', header: 'Did what', cell: (r) => <Pill tone={actionTone(r.action)}>{r.action.replace(/_/g, ' ').toLowerCase()}</Pill>, sort: (r) => r.action },
        { key: 'entity', header: 'To which record', cell: (r) => <span className="block max-w-[260px] truncate text-[13px]"><span className="text-muted-foreground">{r.entity.type.replace('_', ' ')} · </span>{r.entity.label}{r.reason && <span className="block truncate text-[11px] text-muted-foreground">“{r.reason}”</span>}</span> },
        { key: 'ip', header: 'Where (IP)', cell: (r) => <span className="mono text-[11.5px]">{r.ip}<span className="block text-muted-foreground">{r.geo.city}, {r.geo.country}</span></span>, sort: (r) => r.ip, hideable: true },
        { key: 'device', header: 'Device', cell: (r) => <span className="block max-w-[180px] truncate text-xs text-muted-foreground">{r.deviceLabel}</span>, hideable: true },
      ]}
      rowActions={(r) => [
        { label: 'View full record', icon: Eye, onSelect: () => openAuditRecord(r) },
        { label: 'Copy hash', icon: Copy, onSelect: () => { navigator.clipboard?.writeText(r.hash); toast.success('Hash copied') } },
        { label: 'Open record', icon: ArrowRight, hidden: !ENTITY_HREF[r.entity.type], onSelect: () => router.push(ENTITY_HREF[r.entity.type](r.entity.id)) },
        { label: `All activity by ${r.actor.name}`, icon: User, onSelect: () => router.push(`/people/${r.actor.id}?tab=activity`) },
      ]}
      empty={{ title: 'No activity recorded', description: 'Actions appear here the moment they happen.' }}
    />
  )
}
