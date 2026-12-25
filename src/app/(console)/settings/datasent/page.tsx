'use client'

import * as React from 'react'
import { Database, Fingerprint, Loader2, RefreshCw, ShieldCheck, ShieldAlert, Activity, KeyRound, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Glass, Pill } from '@/securedpd/ui/kit'
import { askReason } from '@/securedpd/ui/dialogs'
import { dts, num } from '@/securedpd/lib/format'

// Datasent Polygen vault (securedpd-api: server/datasent.ts): face templates and access activity kept as
// fingerprinted tokens, sealed with the biometric key; restoring needs a named role and a reason.

interface Item { id: string; kind: 'biometric' | 'activity'; label: string; subject: string | null; provider: string; rows: number; cols: number; raw_bytes: number; token_bytes: number; token_sha256: string; lossless: boolean | null; created_at: string; verified_at: string | null; verified_ok: boolean | null; meta: { z?: number } }
interface Status { mode: 'live' | 'stand-in'; endpoint: string; license: boolean; health: { ok: boolean; version: string | null; error?: string }; items: Item[]; summary: { kind: string; provider: string; n: number; raw: number; tok: number; last: string; verified: string | null; bad: number }[] }

const kb = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${(b / 1024).toFixed(1)} KB`)

export default function DatasentPage() {
  const [s, setS] = React.useState<Status | null>(null)
  const [busy, setBusy] = React.useState<string | null>(null)
  const [restored, setRestored] = React.useState<{ label: string; rows: number; columns: number; preview: Record<string, number>[] | null } | null>(null)
  const load = React.useCallback(() => {
    fetch('/api/v1/datasent/status').then(async (r) => { const b = await r.json(); if (!r.ok) throw new Error(b.error); setS(b) }).catch((e) => toast.error('Could not load the vault', { description: (e as Error).message }))
  }, [])
  React.useEffect(() => { load() }, [load])
  const post = async (path: string, body: unknown, what: string) => {
    setBusy(path)
    try {
      const r = await fetch(`/api/v1/datasent/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const b = await r.json()
      if (!r.ok) throw new Error(b.error)
      load()
      return b
    } catch (e) {
      toast.error(what, { description: (e as Error).message })
      return null
    } finally { setBusy(null) }
  }
  const sum = (kind: string) => (s?.summary ?? []).filter((x) => x.kind === kind).reduce((a, x) => ({ n: a.n + x.n, raw: a.raw + x.raw, tok: a.tok + x.tok, bad: a.bad + x.bad }), { n: 0, raw: 0, tok: 0, bad: 0 })
  const bio = sum('biometric'), act = sum('activity')
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Datasent vault</h2>
          <p className="max-w-3xl text-sm text-muted-foreground">Face templates and the last 24 hours of access activity (doors, face checks, gate entries and exits, phone and computer sign-ins) are encoded by Datasent Polygen into compact tokens with a SHA-256 fingerprint per segment, sealed with the biometric key. Restoring data needs the CSO, DPO or Super Administrator and a reason. The anomaly signal on activity raises an incident when the latest 5 minutes look unusual.</p>
        </div>
        <Button variant="outline" onClick={load}><RefreshCw className="size-4" />Refresh</Button>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Glass className="p-4">
          <div className="mb-2 flex items-center gap-2 font-semibold"><KeyRound className="size-4" />Connection</div>
          {!s ? <Loader2 className="size-5 animate-spin" /> : (
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between"><span>Mode</span>{s.mode === 'live' ? <Pill tone="ok">Live · Datasent Polygen</Pill> : <Pill tone="warn">Local stand-in</Pill>}</div>
              <div className="flex items-center justify-between"><span>Service</span>{s.health.ok ? <Pill tone="ok">Reachable · Polygen {s.health.version}</Pill> : <Pill tone="danger">Unreachable</Pill>}</div>
              <div className="flex items-center justify-between"><span>Evaluation license</span>{s.license ? <Pill tone="ok">Installed</Pill> : <Pill tone="warn">Not installed</Pill>}</div>
              {!s.license && <p className="text-xs text-muted-foreground">Request an evaluation license at datasent.com/contact and set DATASENT_LICENSE on the API server. Until then the same flows run on a local stand-in (compression + fingerprints), shown as such.</p>}
              <div className="truncate text-xs text-muted-foreground">{s.endpoint}</div>
            </div>
          )}
        </Glass>
        <Glass className="p-4">
          <div className="mb-2 flex items-center gap-2 font-semibold"><Fingerprint className="size-4" />Biometric vault</div>
          <div className="text-3xl font-semibold">{bio.n}</div>
          <div className="text-xs text-muted-foreground">people’s face templates · {kb(bio.raw)} → {kb(bio.tok)} {bio.tok ? `(${(bio.raw / bio.tok).toFixed(1)}× smaller)` : ''}</div>
          {bio.bad > 0 && <Pill tone="danger">{bio.bad} failed their fingerprint check</Pill>}
        </Glass>
        <Glass className="p-4">
          <div className="mb-2 flex items-center gap-2 font-semibold"><Activity className="size-4" />Activity vault</div>
          <div className="text-3xl font-semibold">{act.n}</div>
          <div className="text-xs text-muted-foreground">hourly 24 h windows · {kb(act.raw)} → {kb(act.tok)} {act.tok ? `(${(act.raw / act.tok).toFixed(1)}× smaller)` : ''}</div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" disabled={!!busy} onClick={async () => { const r = await post('encode-now', {}, 'Encode failed'); if (r) toast.success('Activity encoded', { description: `${r.rows} rows · ${r.ratio.toFixed(1)}× smaller · anomaly ${r.z.toFixed(1)}σ` }) }}>{busy === 'encode-now' ? <Loader2 className="size-4 animate-spin" /> : <Database className="size-4" />}Encode now</Button>
            <Button size="sm" variant="outline" disabled={!!busy} onClick={async () => { const r = await post('verify', {}, 'Verify failed'); if (r) (r.bad ? toast.error : toast.success)(`${r.ok} of ${r.checked} tokens match their fingerprints`) }}>{busy === 'verify' ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}Verify all</Button>
          </div>
        </Glass>
      </div>

      {restored && (
        <Glass className="mb-4 p-4">
          <div className="flex items-center justify-between"><div className="font-semibold">Restored: {restored.label}</div><Button size="sm" variant="ghost" onClick={() => setRestored(null)}>Close</Button></div>
          <div className="mt-1 text-sm text-muted-foreground">{num(restored.rows)} rows × {restored.columns} columns reconstructed and checked. {restored.preview ? 'Latest rows:' : 'Biometric data is not displayed.'}</div>
          {restored.preview && (
            <div className="mt-2 overflow-x-auto"><table className="text-xs"><thead><tr>{Object.keys(restored.preview[0] ?? {}).map((k) => <th key={k} className="px-2 py-1 text-left font-medium text-muted-foreground">{k}</th>)}</tr></thead>
              <tbody>{restored.preview.map((r, i) => <tr key={i} className="border-t">{Object.values(r).map((v, k) => <td key={k} className="mono px-2 py-1">{v}</td>)}</tr>)}</tbody></table></div>
          )}
        </Glass>
      )}

      <Glass className="overflow-hidden">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2">Token</th><th className="px-2 py-2">Encoded by</th><th className="px-2 py-2">Size</th><th className="px-2 py-2">Fingerprint</th><th className="px-2 py-2">Created</th><th className="px-2 py-2" /></tr></thead>
          <tbody>
            {(s?.items ?? []).map((i) => (
              <tr key={i.id} className="border-b last:border-0">
                <td className="px-4 py-2"><div className="flex items-center gap-2 font-medium">{i.kind === 'biometric' ? <Fingerprint className="size-4 text-primary" /> : <Activity className="size-4 text-info" />}{i.label}</div><div className="text-xs text-muted-foreground">{i.rows} × {i.cols}{i.kind === 'activity' && typeof i.meta?.z === 'number' ? ` · anomaly ${i.meta.z.toFixed(1)}σ` : ''}</div></td>
                <td className="px-2 py-2">{i.provider === 'datasent' ? <Pill tone="ok">Datasent</Pill> : <Pill tone="warn">Stand-in</Pill>}</td>
                <td className="px-2 py-2 text-xs">{kb(i.raw_bytes)} → {kb(i.token_bytes)}</td>
                <td className="px-2 py-2 text-xs"><span className="mono">{i.token_sha256.slice(0, 12)}…</span><div>{i.verified_at ? (i.verified_ok ? <span className="flex items-center gap-1 text-ok"><ShieldCheck className="size-3.5" />verified {dts(i.verified_at)}</span> : <span className="flex items-center gap-1 text-danger"><ShieldAlert className="size-3.5" />FAILED</span>) : <span className="text-muted-foreground">not checked yet</span>}</div></td>
                <td className="px-2 py-2 text-xs">{dts(i.created_at)}</td>
                <td className="px-2 py-2 text-right"><Button size="sm" variant="ghost" disabled={!!busy} onClick={async () => { const reason = await askReason({ title: `Restore “${i.label}”?`, description: 'Reconstructing vault data is a sensitive, audited action. Only the CSO, DPO or Super Administrator may do it.', confirmText: 'Restore' }); if (!reason) return; const r = await post('restore', { id: i.id, reason }, 'Restore refused'); if (r) setRestored(r) }}><RotateCcw className="size-4" />Restore</Button></td>
              </tr>
            ))}
            {s && !s.items.length && <tr><td colSpan={6} className="px-4 py-8 text-center text-sm text-muted-foreground">Nothing in the vault yet: press Encode now, or enrol a face.</td></tr>}
          </tbody>
        </table>
      </Glass>
    </div>
  )
}
