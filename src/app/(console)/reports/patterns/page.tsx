'use client'

import * as React from 'react'
import Link from 'next/link'
import { Download, Repeat, ShieldAlert, Car, Moon, UserX, DoorClosed, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useDB } from '@/securedpd/data/store'
import { Glass, Kpi, ModuleNav, PageHeader, Pill } from '@/securedpd/ui/kit'
import { detectPatterns, PATTERN_LABEL, type PatternKind } from '@/securedpd/services/analytics'
import { buildReport, saveReportRun } from '@/securedpd/services/ops'
import { ago, dts, downloadFile, toCsv } from '@/securedpd/lib/format'
import { recordAudit } from '@/securedpd/data/store'

// PLT-008: repeated violations and unusual patterns across incidents, access decisions and the vehicle gate.

const ICON: Record<PatternKind, typeof Repeat> = { repeat_tailgating: Repeat, repeat_restricted: ShieldAlert, repeated_denials: DoorClosed, off_hours: Moon, vehicle_repeat: Car, unknown_returning: UserX, first_high_security: Sparkles }
const TONE = { critical: 'danger', high: 'danger', medium: 'warn', low: 'info' } as const

export default function PatternsPage() {
  const db = useDB((d) => d)
  const findings = React.useMemo(() => detectPatterns(db), [db])
  const [kind, setKind] = React.useState<'all' | PatternKind>('all')
  const list = kind === 'all' ? findings : findings.filter((f) => f.kind === kind)
  const count = (k: PatternKind) => findings.filter((f) => f.kind === k).length
  const exportCsv = () => {
    const rows = buildReport('patterns', {})
    downloadFile('repeated-violations-and-patterns.csv', toCsv(rows))
    saveReportRun('patterns', 'Repeated violations & patterns', {}, rows.length, 'csv')
    recordAudit({ action: 'EXPORT', entity: { type: 'report', id: 'patterns', label: 'Repeated violations & patterns' }, sensitive: true })
  }
  return (
    <div>
      <PageHeader title="Patterns" description="Repeated violations and unusual patterns found in incidents, door and reader decisions (including offline ones) and the vehicle gate. Recomputed live; nothing here changes anyone’s access by itself." actions={<Button variant="outline" onClick={exportCsv}><Download className="size-4" />Export CSV</Button>}>
        <ModuleNav base="/reports" />
      </PageHeader>
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Findings" value={findings.length} icon={Repeat} tone="info" />
        <Kpi label="Critical or high" value={findings.filter((f) => f.severity === 'critical' || f.severity === 'high').length} icon={ShieldAlert} tone="danger" />
        <Kpi label="People involved" value={new Set(findings.filter((f) => f.subject.type === 'person').map((f) => f.subject.id)).size} icon={UserX} tone="warn" />
        <Kpi label="Vehicles involved" value={new Set(findings.filter((f) => f.subject.type === 'vehicle').map((f) => f.subject.id)).size} icon={Car} tone="violet" />
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select value={kind} onValueChange={(v) => setKind(v as typeof kind)}>
          <SelectTrigger className="w-72"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All patterns ({findings.length})</SelectItem>{(Object.keys(PATTERN_LABEL) as PatternKind[]).map((k) => <SelectItem key={k} value={k}>{PATTERN_LABEL[k]} ({count(k)})</SelectItem>)}</SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground">Windows: incidents 30 days · refused taps 24 h · off-hours 7 days ({db.settings.security.offHoursStart}–{db.settings.security.offHoursEnd} IST) · vehicles 30 days · unknown people 7 days</span>
      </div>
      <div className="space-y-3">
        {list.map((f) => {
          const I = ICON[f.kind]
          return (
            <Glass key={f.id} className="p-4">
              <div className="flex flex-wrap items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted"><I className="size-5" /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><Pill tone={TONE[f.severity]}>{f.severity}</Pill><span className="text-xs text-muted-foreground">{PATTERN_LABEL[f.kind]}</span></div>
                  <div className="mt-1 font-semibold">{f.title}</div>
                  <div className="text-sm text-muted-foreground">{f.detail}</div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                    <Link href={f.subject.href} className="font-medium text-primary hover:underline">{f.subject.type === 'person' ? 'Open person' : f.subject.type === 'vehicle' ? 'Open gate sessions' : 'Open camera'}: {f.subject.label}</Link>
                    <span className="text-muted-foreground">{f.count > 1 ? `${dts(f.firstAt)} → ${dts(f.lastAt)}` : dts(f.lastAt)} · last {ago(f.lastAt)}</span>
                  </div>
                </div>
              </div>
              <div className="mt-3 space-y-1 border-t pt-2">
                {f.evidence.slice(0, 6).map((e) => <Link key={e.id} href={e.href} className="flex justify-between gap-3 rounded-md px-1.5 py-1 text-xs hover:bg-muted"><span className="truncate">{e.label}</span><span className="shrink-0 text-muted-foreground">{dts(e.at)}</span></Link>)}
                {f.evidence.length > 6 && <div className="px-1.5 text-xs text-muted-foreground">+{f.evidence.length - 6} more</div>}
              </div>
            </Glass>
          )
        })}
        {!list.length && <Glass className="p-10 text-center text-sm text-muted-foreground">No patterns found in this window.</Glass>}
      </div>
    </div>
  )
}
