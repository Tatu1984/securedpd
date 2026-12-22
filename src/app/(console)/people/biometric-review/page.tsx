'use client'

import * as React from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ScanFace, Check, X, RefreshCw, Clock, AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { Avatar, Empty, Glass, Meter, ModuleNav, PageHeader, Pill, RowMenu, StatusBadge } from '@/securedpd/ui/kit'
import { ToggleGroup } from '@/securedpd/ui/toggle-group'
import { askReason, run } from '@/securedpd/ui/dialogs'
import { resolveException } from '@/securedpd/services/people'
import { logSensitiveView } from '@/securedpd/services/audit-admin'
import { ago } from '@/securedpd/lib/format'
import { toast } from 'sonner'
import type { Employee } from '@/securedpd/data/types'

const REASON: Record<string, string> = { pending: 'Not yet enrolled — no face references on file', re_enrol: 'Re-enrolment requested (appearance change or low match rate)', failed: 'Enrolment rejected — liveness or duplicate check failed' }

export default function BiometricReview() {
  const router = useRouter()
  const people = useDB((d) => d.employees.filter((e) => !e.deletedAt && e.biometricStatus !== 'enrolled'))
  const lowConf = useDB((d) => d.vehicleSessions.filter((s) => s.status === 'manual_review' && s.occupants.some((o) => o.status === 'low_confidence')))
  const [filter, setFilter] = React.useState('all')
  const list = people.filter((p) => filter === 'all' || p.biometricStatus === filter)

  const decide = async (e: Employee, outcome: 'approve' | 'reject' | 're_enrol') => {
    const titles = { approve: `Approve ${e.name}'s biometrics?`, reject: `Reject ${e.name}'s enrolment?`, re_enrol: `Ask ${e.name} to re-enrol?` }
    const r = await askReason({ title: titles[outcome], description: outcome === 'approve' ? 'Confirm you verified the person in person against their institutional ID.' : undefined, confirmText: outcome === 'approve' ? 'Approve' : outcome === 'reject' ? 'Reject' : 'Request re-enrolment', destructive: outcome === 'reject', reasonLabel: 'Review note' })
    if (r) run(() => resolveException(e.id, outcome, r), { success: outcome === 'approve' ? 'Biometrics approved' : outcome === 'reject' ? 'Enrolment rejected' : 'Re-enrolment requested' })
  }

  return (
    <div>
      <PageHeader title="Biometric review" description="People whose face references need a human decision. A failed or low-confidence match never counts as proof of wrongdoing (BR-012)." actions={<ToggleGroup value={filter} onChange={setFilter} items={[{ value: 'all', label: 'All' }, { value: 'pending', label: 'Pending' }, { value: 're_enrol', label: 'Re-enrol' }, { value: 'failed', label: 'Failed' }]} />}>
        <ModuleNav base="/people" counts={{ '/people/biometric-review': people.length }} />
      </PageHeader>

      {lowConf.length > 0 && (
        <Glass className="mb-4 flex items-center gap-3 p-4">
          <AlertTriangle className="size-5 text-warn" />
          <div className="flex-1 text-sm"><b>{lowConf.length} vehicle{lowConf.length > 1 ? 's are' : ' is'} held at the gate</b> because of low-confidence faces (poor light or partial faces).</div>
          <Button size="sm" variant="outline" onClick={() => router.push('/vehicles?status=manual_review')}>Review at gate</Button>
        </Glass>
      )}

      {list.length === 0 ? <Glass><Empty icon={ScanFace} title="Nothing to review" description="Everyone in this view is enrolled." /></Glass> : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.map((e) => (
            <Glass key={e.id} className="p-4">
              <div className="flex items-start gap-3">
                <Avatar name={e.name} hue={e.avatarHue} size={44} />
                <div className="min-w-0 flex-1">
                  <Link href={`/people/${e.id}?tab=biometrics`} className="font-semibold hover:underline">{e.name}</Link>
                  <div className="text-xs text-muted-foreground">{e.designation} · <span className="mono">{e.empId}</span></div>
                </div>
                <StatusBadge status={e.biometricStatus} label={e.biometricStatus === 're_enrol' ? 'Re-enrol' : undefined} />
                <RowMenu actions={[{ label: 'Open profile', onSelect: () => router.push(`/people/${e.id}`) }, { label: 'Enrol now', icon: ScanFace, onSelect: () => router.push(`/people/new?enrol=${e.id}`) }]} />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button onClick={() => { logSensitiveView('employee', e.id, `${e.name} — latest capture`); toast('Viewing the latest capture', { description: 'Recorded in the sensitive-access log' }) }} className="rounded-xl border bg-muted/40 p-2 text-center">
                  <div className="mx-auto grid size-16 place-items-center"><Avatar name={e.name} hue={e.avatarHue + 25} size={56} /></div>
                  <div className="mt-1 text-[11px] text-muted-foreground">Latest capture</div>
                </button>
                <div className="rounded-xl border bg-muted/40 p-2 text-center">
                  <div className="mx-auto grid size-16 place-items-center">{e.faceRefs ? <Avatar name={e.name} hue={e.avatarHue} size={56} /> : <ScanFace className="size-8 text-muted-foreground" />}</div>
                  <div className="mt-1 text-[11px] text-muted-foreground">{e.faceRefs ? 'Reference on file' : 'No reference'}</div>
                </div>
              </div>
              <div className="mt-3 space-y-2 text-xs">
                <div className="flex items-start gap-1.5 text-muted-foreground"><Clock className="mt-0.5 size-3 shrink-0" />{REASON[e.biometricStatus]} · updated {ago(e.updatedAt)}</div>
                <div><div className="mb-1 flex justify-between"><span className="text-muted-foreground">Liveness</span><b>{Math.round(e.livenessScore * 100)}%</b></div><Meter value={e.livenessScore} tone={e.livenessScore > 0.7 ? 'ok' : 'warn'} /></div>
                {!e.consentAt && <Pill tone="warn">Consent missing</Pill>}
              </div>
              <div className="mt-4 flex gap-2">
                <Button size="sm" className="flex-1" disabled={!e.faceRefs} onClick={() => decide(e, 'approve')}><Check className="size-4" />Approve</Button>
                <Button size="sm" variant="outline" onClick={() => decide(e, 're_enrol')}><RefreshCw className="size-4" />Re-enrol</Button>
                <Button size="sm" variant="outline" className="text-danger" onClick={() => decide(e, 'reject')}><X className="size-4" /></Button>
              </div>
            </Glass>
          ))}
        </div>
      )}
    </div>
  )
}
