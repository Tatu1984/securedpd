'use client'

import * as React from 'react'
import { Fingerprint, ShieldCheck, ShieldX, Loader2, FlaskConical, Wrench, Link2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { CardTitle, Glass, ModuleNav, PageHeader, Pill } from '@/securedpd/ui/kit'
import { confirmDialog } from '@/securedpd/ui/dialogs'
import { verifyIntegrity } from '@/securedpd/services/audit-admin'
import { applyState, type StatePayload } from '@/securedpd/data/store'
import { openAuditRecord } from '@/securedpd/ui/audit-list'
import { dts } from '@/securedpd/lib/format'
import { toast } from 'sonner'

export default function Integrity() {
  const audit = useDB((d) => d.audit)
  const [result, setResult] = React.useState<Awaited<ReturnType<typeof verifyIntegrity>> | null>(null)
  const [archive, setArchive] = React.useState<{ ok: boolean; chainOk?: boolean; checked: number; brokenAtSeq: number | null; anchors?: { ok: boolean; anchors: number; lastAnchoredSeq: number | null; problem: string | null } } | null>(null)
  const [archiveBusy, setArchiveBusy] = React.useState(false)
  const [tamper, setTamper] = React.useState<{ blocked: boolean; message: string; seq: number } | null>(null)
  const [busy, setBusy] = React.useState(false)
  const verify = async () => { setBusy(true); const r = await verifyIntegrity().then((x) => x, (e) => { toast.error('Verification failed', { description: (e as Error).message }); return null }); setBusy(false); if (!r) return; setResult(r); if (r.ok) toast.success('Audit trail intact', { description: `${r.checked} records verified` }); else toast.error('Tampering detected', { description: `Chain broken at record #${r.checked}` }) }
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
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border p-3 text-sm">
            <span className="flex-1">{archive ? (archive.ok ? <span className="text-ok">Full archive intact · {archive.checked} records in Postgres verified{archive.anchors ? ` · ${archive.anchors.anchors} signed anchors match${archive.anchors.lastAnchoredSeq ? ` (last at #${archive.anchors.lastAnchoredSeq})` : ''}` : ''}</span> : archive.chainOk === false || !archive.anchors ? <span className="text-danger">Archive chain broken at record #{archive.brokenAtSeq}</span> : <span className="text-danger">Signed anchors do not match: {archive.anchors.problem}</span>) : <span className="text-muted-foreground">The server keeps the newest records in memory{result?.fromSeq && result.fromSeq > 1 ? ` (from #${result.fromSeq})` : ''}; the full trail is in Postgres.</span>}</span>
            <Button variant="outline" size="sm" disabled={archiveBusy} onClick={async () => { setArchiveBusy(true); try { const r = await fetch('/api/v1/audit/verify-archive', { method: 'POST' }); const b = await r.json(); if (!r.ok) throw new Error(b.error); setArchive(b) } catch (e) { toast.error('Archive check failed', { description: (e as Error).message }) } finally { setArchiveBusy(false) } }}>{archiveBusy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}Verify full archive</Button>
          </div>
          {result && !result.ok && result.brokenAt && (
            <div className="mt-5 rounded-xl border border-danger/40 bg-danger-bg p-4 text-sm text-danger">Record #{result.brokenAt.seq} ({result.brokenAt.action} · {result.brokenAt.entity.label}) no longer matches its hash. A critical alert was sent to the CSO and Auditor. <button className="underline" onClick={() => openAuditRecord(result.brokenAt!)}>Inspect record</button></div>
          )}
          <div className="mt-6 rounded-xl border bg-muted/40 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold"><FlaskConical className="size-4" />Try to tamper with the audit log</div>
            <p className="mt-1 text-sm text-muted-foreground">Attempts a direct UPDATE on an audit row in the Neon database, bypassing the application — exactly what an attacker with database access would try. A database trigger refuses it, and the attempt itself is recorded.</p>
            <div className="mt-3 flex gap-2">
              <Button variant="outline" size="sm" onClick={async () => { const r = await confirmDialog({ title: 'Attempt a direct database edit?', description: 'This sends a real UPDATE to the spd_audit table in Postgres.', confirmText: 'Attempt edit', destructive: true }); if (!r.ok) return; const res = await fetch('/api/v1/audit/tamper-test', { method: 'POST' }); const body = await res.json(); applyState(body as StatePayload); setTamper(body); if (body.blocked) toast.success('Database refused the edit', { description: body.message }); else toast.error('Edit was not blocked', { description: body.message }) }}><Wrench className="size-4" />Attempt direct edit</Button>
            </div>
            {tamper && <div className={`mt-3 rounded-lg p-3 text-sm ${tamper.blocked ? 'bg-ok-bg text-ok' : 'bg-danger-bg text-danger'}`}><b>{tamper.blocked ? 'Blocked by Postgres' : 'Not blocked'}</b> · record #{tamper.seq}<div className="mono mt-1 text-xs opacity-80">{tamper.message}</div></div>}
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
