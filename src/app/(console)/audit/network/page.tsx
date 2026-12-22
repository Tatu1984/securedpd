'use client'

import * as React from 'react'
import { Plus, Pencil, Trash2, ShieldCheck, ShieldX, Siren, Check, X, Ban, Network } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useDB, usePersona } from '@/securedpd/data/store'
import { CardTitle, Glass, ModuleNav, PageHeader, PersonCell, Pill, RowMenu, StatusBadge } from '@/securedpd/ui/kit'
import { askReason, openForm, run } from '@/securedpd/ui/dialogs'
import { addIpRule, updateIpRule, removeIpRule, ipAllowed, requestBreakGlass, decideBreakGlass, revokeBreakGlass } from '@/securedpd/services/audit-admin'
import { updateSettings } from '@/securedpd/services/ops'
import { ago, dt } from '@/securedpd/lib/format'

export default function NetworkPage() {
  const rules = useDB((d) => d.ipRules.filter((r) => !r.deletedAt))
  const bg = useDB((d) => d.breakGlass.filter((b) => !b.deletedAt))
  const security = useDB((d) => d.settings.security)
  const persona = usePersona()
  const [test, setTest] = React.useState(persona.ip)
  const allowed = /^\d{1,3}(\.\d{1,3}){3}$/.test(test) ? ipAllowed(test) : null
  const ruleForm = (existing?: (typeof rules)[number]) => openForm({ title: existing ? 'Edit allowed range' : 'Allow an IP range', fields: [{ name: 'cidr', label: 'IPv4 range (CIDR)', required: true, placeholder: '10.20.0.0/16' }, { name: 'label', label: 'Label', required: true, placeholder: 'HQ Campus LAN' }], initial: existing, onSubmit: (v) => (existing ? run(() => updateIpRule(existing.id, v.cidr, v.label), { success: 'Range updated' }) : run(() => addIpRule(v.cidr, v.label), { success: `${v.cidr} allowed` })) })
  return (
    <div>
      <PageHeader title="IP allowlist & break-glass" description="The admin portal only works from approved networks (BR-017). Emergency access from elsewhere needs the CSO’s time-boxed approval.">
        <ModuleNav base="/audit" />
      </PageHeader>
      <div className="grid gap-4 xl:grid-cols-2">
        <Glass className="p-5">
          <CardTitle icon={Network} action={<Button size="sm" onClick={() => ruleForm()}><Plus className="size-4" />Allow range</Button>}>Allowed networks</CardTitle>
          <label className="mb-3 flex items-center justify-between rounded-xl border p-3 text-sm"><span><b className="block">Enforce admin IP allowlist</b><span className="text-muted-foreground">Requests from other networks are refused and logged</span></span><Switch checked={security.adminIpAllowlistEnabled} onCheckedChange={async (c) => { if (!c) { const r = await askReason({ title: 'Turn off the admin IP allowlist?', description: 'Administrators could sign in from any network. Not recommended.', confirmText: 'Turn off', destructive: true }); if (!r) return } run(() => updateSettings('security', { ...security, adminIpAllowlistEnabled: c }, 'Admin IP allowlist'), { success: c ? 'Allowlist enforced' : 'Allowlist turned off' }) }} /></label>
          <div className="space-y-2">{rules.map((r) => (
            <div key={r.id} className="flex items-center gap-3 rounded-xl border p-3"><span className="mono w-40 text-sm font-semibold">{r.cidr}</span><span className="flex-1 text-sm">{r.label}<span className="block text-xs text-muted-foreground">added by {r.addedBy}</span></span>
              <RowMenu actions={[{ label: 'Edit', icon: Pencil, onSelect: () => ruleForm(r) }, { label: 'Remove…', icon: Trash2, destructive: true, onSelect: async () => { const x = await askReason({ title: `Remove ${r.cidr}?`, description: 'Administrators on this network lose access to the portal.', confirmText: 'Remove', destructive: true }); if (x) run(() => removeIpRule(r.id, x), { success: 'Range removed' }) } }]} />
            </div>
          ))}</div>
          <div className="mt-4 rounded-xl bg-muted/50 p-3">
            <div className="mb-1.5 text-xs font-semibold">Test an address</div>
            <div className="flex items-center gap-2"><Input value={test} onChange={(e) => setTest(e.target.value)} className="mono h-9 max-w-52" />{allowed === null ? <Pill>enter an IPv4</Pill> : allowed ? <Pill tone="ok"><ShieldCheck className="size-3" />allowed</Pill> : <Pill tone="danger"><ShieldX className="size-3" />refused</Pill>}</div>
            <div className="mt-1 text-[11px] text-muted-foreground">Your current address: <span className="mono">{persona.ip}</span></div>
          </div>
        </Glass>
        <Glass className="p-5">
          <CardTitle icon={Siren} action={<Button size="sm" variant="outline" onClick={() => openForm({ title: 'Request break-glass access', description: `From ${persona.ip}. The CSO must approve; access expires automatically.`, fields: [{ name: 'reason', label: 'What is the emergency?', type: 'textarea', required: true }, { name: 'minutes', label: 'Duration', type: 'select', required: true, options: [{ value: '15', label: '15 minutes' }, { value: '30', label: '30 minutes' }, { value: '60', label: '1 hour' }] }], initial: { minutes: '30' }, submitText: 'Request', onSubmit: (v) => run(() => requestBreakGlass(String(v.reason), Number(v.minutes)), { success: 'Break-glass requested', description: 'The CSO was alerted' }) })}><Siren className="size-4" />Request</Button>}>Break-glass access</CardTitle>
          {bg.length === 0 && <p className="text-sm text-muted-foreground">No break-glass requests.</p>}
          <div className="space-y-2">{bg.map((b) => (
            <div key={b.id} className="rounded-xl border p-3">
              <div className="flex items-center gap-3"><div className="flex-1"><PersonCell id={b.requesterId} sub={`${b.ip} · ${ago(b.createdAt)} · ${b.minutes} min`} /></div><StatusBadge status={b.status} /></div>
              <div className="mt-2 text-sm">“{b.reason}”</div>
              {b.decidedBy && <div className="mt-1 text-xs text-muted-foreground">Decided by {b.decidedBy}{b.expiresAt ? ` · expires ${dt(b.expiresAt)}` : ''}</div>}
              <div className="mt-2 flex gap-2">
                {b.status === 'pending' && <><Button size="sm" onClick={() => run(() => decideBreakGlass(b.id, true), { success: 'Break-glass approved', description: `Valid for ${b.minutes} minutes` })}><Check className="size-4" />Approve</Button><Button size="sm" variant="outline" onClick={() => run(() => decideBreakGlass(b.id, false), { success: 'Break-glass rejected' })}><X className="size-4" />Reject</Button></>}
                {b.status === 'approved' && <Button size="sm" variant="outline" className="text-danger" onClick={() => run(() => revokeBreakGlass(b.id), { success: 'Break-glass revoked' })}><Ban className="size-4" />Revoke now</Button>}
              </div>
            </div>
          ))}</div>
          <p className="mt-3 text-xs text-muted-foreground">Only the Chief Security Officer can approve. Switch persona to the CSO to approve a request.</p>
        </Glass>
      </div>
    </div>
  )
}
