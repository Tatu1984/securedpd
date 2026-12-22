'use client'

import * as React from 'react'
import { Fingerprint, ShieldCheck, ShieldX, Loader2, FlaskConical, Wrench, Link2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { CardTitle, Glass, ModuleNav, PageHeader, Pill } from '@/securedpd/ui/kit'
import { confirmDialog } from '@/securedpd/ui/dialogs'
import { verifyIntegrity, simulateTamper, repairTamperForDemo } from '@/securedpd/services/audit-admin'
import { openAuditRecord } from '@/securedpd/ui/audit-list'
import { dts } from '@/securedpd/lib/format'
import { toast } from 'sonner'

export default function Integrity() {
  const audit = useDB((d) => d.audit)
  const [result, setResult] = React.useState<ReturnType<typeof verifyIntegrity> | null>(null)
  const [busy, setBusy] = React.useState(false)
  const verify = () => { setBusy(true); setTimeout(() => { const r = verifyIntegrity(); setResult(r); setBusy(false); if (r.ok) toast.success('Audit trail intact', { description: `${r.checked} records verified` }); else toast.error('Tampering detected', { description: `Chain broken at record #${r.checked}` }) }, 900) }
  const days = [...new Set(audit.map((a) => a.at.slice(0, 10)))].slice(-7).reverse()
  return (
    <div>
      <PageHeader title="Integrity" description="Each audit record carries the hash of the one before it. Changing or removing any record breaks the chain, so tampering is always detectable (BR-015).">
        <ModuleNav base="/audit" />
      </PageHeader>
      <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
        <Glass className="p-6">
          <div className="flex items-center gap-4">
            <span className={`grid size-16 place-items-center rounded-3xl ${!result ? 'bg-muted' : result.ok ? 'bg-ok-bg text-ok' : 'bg-danger-bg text-danger'}`}>{busy ? <Loader2 className="size-7 animate-spin" /> : !result ? <Fingerprint className="size-7" /> : result.ok ? <ShieldCheck className="size-7" /> : <ShieldX className="size-7" />}</span>
            <div className="flex-1"><div className="text-xl font-semibold">{!result ? 'Not verified in this session' : result.ok ? 'Chain intact' : 'Chain broken'}</div><div className="text-sm text-muted-foreground">{result ? `${result.checked} of ${audit.length} records checked · ${dts(result.verifiedAt)}` : `${audit.length} records in the chain`}</div></div>
            <Button onClick={verify} disabled={busy}><Fingerprint className="size-4" />Verify now</Button>
          </div>
          {result && !result.ok && result.brokenAt && (
            <div className="mt-5 rounded-xl border border-danger/40 bg-danger-bg p-4 text-sm text-danger">Record #{result.brokenAt.seq} ({result.brokenAt.action} · {result.brokenAt.entity.label}) no longer matches its hash. A critical alert was sent to the CSO and Auditor. <button className="underline" onClick={() => openAuditRecord(result.brokenAt!)}>Inspect record</button></div>
          )}
          <div className="mt-6 rounded-xl border bg-muted/40 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold"><FlaskConical className="size-4" />Demonstrate tamper detection</div>
            <p className="mt-1 text-sm text-muted-foreground">Simulate someone editing a record directly in the database (bypassing the application), then verify. Repair restores the demo chain.</p>
            <div className="mt-3 flex gap-2">
              <Button variant="outline" size="sm" onClick={async () => { const r = await confirmDialog({ title: 'Simulate database tampering?', description: 'This edits one record’s reason directly, without updating its hash — exactly what an attacker with database access might do.', confirmText: 'Tamper with a record', destructive: true }); if (r.ok) { const t = simulateTamper(); setResult(null); toast.warning(`Record #${t.seq} edited directly`, { description: 'Now press “Verify now”' }) } }}>Tamper with a record</Button>
              <Button variant="outline" size="sm" onClick={() => { repairTamperForDemo(); setResult(null); toast.success('Demo chain repaired') }}><Wrench className="size-4" />Repair demo chain</Button>
            </div>
          </div>
        </Glass>
        <Glass className="p-6">
          <CardTitle icon={Link2}>Daily anchors (HSM-signed)</CardTitle>
          <div className="space-y-2">{days.map((d) => { const last = [...audit].reverse().find((a) => a.at.startsWith(d)); return <div key={d} className="flex items-center gap-3 rounded-lg border px-3 py-2 text-xs"><span className="mono w-24">{d}</span><span className="mono flex-1 truncate text-muted-foreground">{last?.hash}</span><Pill tone="ok">WORM</Pill></div> })}</div>
          <p className="mt-3 text-xs text-muted-foreground">Each day’s last hash is signed with an HSM key and archived to object-locked storage, so even a full database rewrite is detectable.</p>
        </Glass>
      </div>
    </div>
  )
}
