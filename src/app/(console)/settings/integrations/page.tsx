'use client'

import * as React from 'react'
import { PlugZap, RefreshCw, Settings2, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useDB } from '@/securedpd/data/store'
import { Glass, KV, StatusBadge } from '@/securedpd/ui/kit'
import { openForm, run } from '@/securedpd/ui/dialogs'
import { updateSettings, testIntegration, syncIntegration } from '@/securedpd/services/ops'
import { ago } from '@/securedpd/lib/format'
import { toast } from 'sonner'

const DESC: Record<string, string> = { hrms: 'Joiners, movers and leavers sync automatically; leavers are suspended.', entra: 'Federated sign-in and group sync via Keycloak.', ldap: 'On-premise directory (fallback).', mdm: 'Device inventory, IMEI/serial and compliance for institution phones.', siem: 'Streams audit and login events (CEF).', sms: 'Visitor passes, evacuation alerts, binding codes.', email: 'Reports, notifications and passes.', push: 'Mobile app notifications.', vms: 'Recorded video and clips from the existing VMS.' }

export default function Integrations() {
  const list = useDB((d) => d.settings.integrations)
  const [busy, setBusy] = React.useState<string | null>(null)
  const save = (kind: string, patch: Partial<(typeof list)[number]>, label: string) => updateSettings('integrations', list.map((i) => (i.kind === kind ? { ...i, ...patch } : i)), label)
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {list.map((i) => (
        <Glass key={i.kind} className="flex flex-col p-5">
          <div className="flex items-start gap-3"><div className="flex-1"><div className="font-semibold">{i.name}</div><div className="text-xs text-muted-foreground uppercase">{i.kind}</div></div><StatusBadge status={i.status} /><Switch checked={i.enabled} onCheckedChange={(c) => run(() => save(i.kind, { enabled: c, status: c ? 'connected' : 'disabled' }, `${i.name} ${c ? 'enabled' : 'disabled'}`), { success: `${i.name} ${c ? 'enabled' : 'disabled'}` })} aria-label={`Enable ${i.name}`} /></div>
          <p className="mt-2 text-sm text-muted-foreground">{DESC[i.kind]}</p>
          <div className="mt-3 flex-1"><KV cols={1} items={[...Object.entries(i.config), ['Last sync', ago(i.lastSync)]]} /></div>
          <div className="mt-4 flex gap-2">
            <Button size="sm" variant="outline" disabled={busy === i.kind} onClick={async () => { setBusy(i.kind); const r = await testIntegration(i.kind); setBusy(null); if (r.ok) toast.success(r.message, { description: `${r.latencyMs} ms` }); else toast.error('Connection test failed', { description: r.message }) }}>{busy === i.kind ? <Loader2 className="size-4 animate-spin" /> : <PlugZap className="size-4" />}Test</Button>
            <Button size="sm" variant="outline" onClick={() => run(() => syncIntegration(i.kind), { pending: `Syncing ${i.name}…`, success: `${i.name} synced`, description: (r) => String(r) })}><RefreshCw className="size-4" />Sync</Button>
            <Button size="sm" variant="ghost" onClick={() => openForm({ title: `Configure ${i.name}`, description: 'Secrets (client secrets, tokens) are stored in Vault and never shown again.', fields: [...Object.keys(i.config).map((k) => ({ name: k, label: k, required: true })), { name: '__secret', label: 'Client secret / token (leave empty to keep)', type: 'password' as const }], initial: i.config, onSubmit: (v) => { const { __secret, ...cfg } = v; return run(() => save(i.kind, { config: cfg as Record<string, string> }, `${i.name} configuration${__secret ? ' + secret rotated' : ''}`), { success: `${i.name} saved`, description: __secret ? 'Secret stored in Vault' : undefined }) } })}><Settings2 className="size-4" />Configure</Button>
          </div>
        </Glass>
      ))}
    </div>
  )
}
