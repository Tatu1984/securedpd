'use client'

import * as React from 'react'
import { localeString } from '@/securedpd/lib/format'
import { useSearchParams } from 'next/navigation'
import { FileBarChart, Download, FileText, Play, Plus, Pause, Pencil, Trash2, CalendarClock, Send, RefreshCw } from 'lucide-react'
import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useDB, recordAudit } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { CardTitle, Glass, ModuleNav, PageHeader, Pill, StatusBadge } from '@/securedpd/ui/kit'
import { askReason, openForm, run } from '@/securedpd/ui/dialogs'
import { REPORT_TYPES, buildReport, saveReportRun, createSchedule, updateReportSchedule, deleteReportSchedule } from '@/securedpd/services/ops'
import { ago, downloadFile, toCsv } from '@/securedpd/lib/format'
import type { ReportRun, ReportSchedule } from '@/securedpd/data/types'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'

function exportPdf(title: string, rows: Record<string, unknown>[]) {
  const doc = new jsPDF({ orientation: 'landscape' })
  doc.setFontSize(14); doc.text(title, 14, 14)
  doc.setFontSize(8); doc.text(`SecuredPD · HQ Campus · generated ${localeString(new Date())} · Infinititech Partners`, 14, 20)
  const cols = rows.length ? Object.keys(rows[0]) : []
  autoTable(doc, { startY: 25, head: [cols], body: rows.slice(0, 500).map((r) => cols.map((c) => String(r[c] ?? ''))), styles: { fontSize: 7 }, headStyles: { fillColor: [234, 88, 12] } })
  doc.save(`${title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.pdf`)
}

const scheduleFields = [
  { name: 'name', label: 'Name', required: true },
  { name: 'type', label: 'Report', type: 'select' as const, required: true, options: REPORT_TYPES.map((r) => ({ value: r.type, label: r.name })) },
  { name: 'frequency', label: 'Frequency', type: 'select' as const, required: true, options: [{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly (Monday)' }, { value: 'monthly', label: 'Monthly (1st)' }] },
  { name: 'time', label: 'Time (IST)', type: 'time' as const, required: true },
  { name: 'format', label: 'Format', type: 'select' as const, required: true, options: [{ value: 'pdf', label: 'PDF' }, { value: 'csv', label: 'CSV' }] },
  { name: 'recipients', label: 'Recipients (comma-separated emails)', type: 'textarea' as const, required: true },
]

export default function ReportsPage() {
  const sp = useSearchParams()
  const runs = useDB((d) => d.reportRuns.filter((r) => !r.deletedAt))
  const schedules = useDB((d) => d.reportSchedules.filter((r) => !r.deletedAt))
  const [type, setType] = React.useState<string>(sp.get('type') ?? 'access')
  const [from, setFrom] = React.useState(() => new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10))
  const [to, setTo] = React.useState(() => new Date().toISOString().slice(0, 10))
  const [q, setQ] = React.useState('')
  const [rows, setRows] = React.useState<Record<string, unknown>[] | null>(null)
  const def = REPORT_TYPES.find((r) => r.type === type)!
  const generate = () => { const r = buildReport(type, { from, to, q }); setRows(r); toast(`${r.length} rows`, { description: `${def.name} · ${from} → ${to}` }) }
  const download = (fmt: 'csv' | 'pdf') => {
    const data = rows ?? buildReport(type, { from, to, q })
    const name = `${def.name} ${from} to ${to}`
    if (fmt === 'csv') downloadFile(`${name.replace(/\s+/g, '-').toLowerCase()}.csv`, toCsv(data)); else exportPdf(name, data)
    saveReportRun(type, name, { from, to, q }, data.length, fmt)
    toast.success(`${fmt.toUpperCase()} downloaded`, { description: `${data.length} rows · recorded in the audit trail` })
  }
  const schedForm = (s?: ReportSchedule) => openForm({ title: s ? `Edit ${s.name}` : 'Schedule a report', fields: scheduleFields, wide: true, initial: s ? { ...s, recipients: s.recipients.join(', ') } : { type, frequency: 'weekly', time: '08:00', format: 'pdf' }, onSubmit: (v) => { const payload = { name: v.name, type: v.type, frequency: v.frequency, time: v.time, format: v.format, recipients: String(v.recipients).split(/[,\s]+/).filter(Boolean) }; return s ? run(() => updateReportSchedule(s.id, payload), { success: 'Schedule updated' }) : run(() => createSchedule(payload), { success: 'Report scheduled' }) } })

  return (
    <div className="space-y-4">
      <PageHeader title="Reports" description="Generate, download and schedule reports. Every report generated or downloaded is recorded in the audit trail." actions={<Button variant="outline" onClick={() => schedForm()}><CalendarClock className="size-4" />Schedule report</Button>}><ModuleNav base="/reports" /></PageHeader>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {REPORT_TYPES.map((r) => (
          <button key={r.type} onClick={() => { setType(r.type); setRows(null) }} className={cn('glass rounded-2xl p-4 text-left transition hover:-translate-y-0.5', type === r.type && 'ring-2 ring-primary/50')}>
            <div className="flex items-center gap-2 font-semibold"><FileBarChart className="size-4 text-primary" />{r.name}</div>
            <div className="mt-1 text-sm text-muted-foreground">{r.description}</div>
          </button>
        ))}
      </div>
      <Glass className="p-5">
        <CardTitle icon={FileBarChart}>{def.name}</CardTitle>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1"><Label htmlFor="from">From</Label><Input id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 w-40" /></div>
          <div className="space-y-1"><Label htmlFor="to">To</Label><Input id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 w-40" /></div>
          <div className="space-y-1"><Label htmlFor="q">Contains</Label><Input id="q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, plate, IP…" className="h-9 w-52" /></div>
          <Button onClick={generate}><Play className="size-4" />Preview</Button>
          <Button variant="outline" onClick={() => download('csv')}><Download className="size-4" />CSV</Button>
          <Button variant="outline" onClick={() => download('pdf')}><FileText className="size-4" />PDF</Button>
        </div>
        {rows && (
          <div className="mt-4 overflow-x-auto rounded-xl border scrollbar-thin">
            {rows.length === 0 ? <div className="p-8 text-center text-sm text-muted-foreground">No rows for these filters.</div> : (
              <table className="w-full text-xs">
                <thead className="bg-muted/60 text-left text-muted-foreground"><tr>{Object.keys(rows[0]).map((k) => <th key={k} className="px-3 py-2 font-medium whitespace-nowrap">{k}</th>)}</tr></thead>
                <tbody>{rows.slice(0, 20).map((r, i) => <tr key={i} className="border-t">{Object.values(r).map((v, j) => <td key={j} className="max-w-[240px] truncate px-3 py-1.5">{String(v ?? '')}</td>)}</tr>)}</tbody>
              </table>
            )}
            {rows.length > 20 && <div className="border-t px-3 py-2 text-xs text-muted-foreground">Showing 20 of {rows.length} rows — download for the full report.</div>}
          </div>
        )}
      </Glass>
      <div className="grid gap-4 xl:grid-cols-2">
        <DataTable<ReportSchedule>
          title={<div className="text-sm font-semibold">Scheduled reports</div>}
          rows={schedules}
          columns={[
            { key: 'name', header: 'Report', cell: (s) => <span><span className="block font-medium">{s.name}</span><span className="text-xs text-muted-foreground">{s.frequency} at {s.time} · {s.format.toUpperCase()}</span></span> },
            { key: 'to', header: 'Recipients', cell: (s) => <span className="text-xs">{s.recipients.join(', ')}</span> },
            { key: 'st', header: 'Status', cell: (s) => <StatusBadge status={s.active ? 'active' : 'disabled'} label={s.active ? 'Active' : 'Paused'} /> },
          ]}
          rowActions={(s) => [
            { label: 'Run & send now', icon: Send, onSelect: () => { const r = buildReport(s.type, {}); saveReportRun(s.type, s.name, {}, r.length, s.format); recordAudit({ action: 'REPORT_SENT', entity: { type: 'report_schedule', id: s.id, label: s.name }, reason: s.recipients.join(', ') }); toast.success('Report sent', { description: `${r.length} rows to ${s.recipients.length} recipients` }) } },
            { label: 'Edit', icon: Pencil, onSelect: () => schedForm(s) },
            s.active ? { label: 'Pause', icon: Pause, onSelect: () => run(() => updateReportSchedule(s.id, { active: false }), { success: 'Schedule paused' }) } : { label: 'Resume', icon: Play, onSelect: () => run(() => updateReportSchedule(s.id, { active: true }), { success: 'Schedule resumed' }) },
            { label: 'Delete…', icon: Trash2, destructive: true, separatorBefore: true, onSelect: async () => { const r = await askReason({ title: `Delete “${s.name}”?`, confirmText: 'Delete', destructive: true }); if (r) run(() => deleteReportSchedule(s.id, r), { success: 'Schedule deleted' }) } },
          ]}
          empty={{ title: 'No schedules', action: <Button size="sm" onClick={() => schedForm()}><Plus className="size-4" />Schedule report</Button> }}
        />
        <DataTable<ReportRun>
          title={<div className="text-sm font-semibold">Recently generated</div>}
          rows={runs}
          columns={[
            { key: 'n', header: 'Report', cell: (r) => <span><span className="block font-medium">{r.name}</span><span className="text-xs text-muted-foreground">{r.rows.toLocaleString('en-IN')} rows · by {r.by}</span></span> },
            { key: 'f', header: 'Format', cell: (r) => <Pill>{r.format.toUpperCase()}</Pill> },
            { key: 'w', header: 'When', cell: (r) => <span className="text-xs">{ago(r.createdAt)}</span>, sort: (r) => r.createdAt },
          ]}
          rowActions={(r) => [{ label: 'Download again', icon: RefreshCw, onSelect: () => { const data = buildReport(r.type, r.filters); if (r.format === 'csv') downloadFile(`${r.name.replace(/\s+/g, '-').toLowerCase()}.csv`, toCsv(data)); else exportPdf(r.name, data); recordAudit({ action: 'EXPORT', entity: { type: 'report', id: r.id, label: r.name }, sensitive: true }); toast.success('Downloaded') } }]}
        />
      </div>
    </div>
  )
}
