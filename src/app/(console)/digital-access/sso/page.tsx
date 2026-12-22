'use client'

import * as React from 'react'
import { KeyRound, Fingerprint, Link2, Plus, Trash2, RefreshCw, PlugZap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useDB, recordAudit } from '@/securedpd/data/store'
import { CardTitle, Glass, KV, ModuleNav, PageHeader, Pill, RowMenu, StatusBadge } from '@/securedpd/ui/kit'
import { askReason, openForm, run } from '@/securedpd/ui/dialogs'
import { testIntegration, syncIntegration, updateSettings } from '@/securedpd/services/ops'
import { toast } from 'sonner'

const DEFAULT_APPS = [
  { id: 'app-erp', name: 'SAP S/4HANA', protocol: 'SAML 2.0', users: 214, status: 'connected' },
  { id: 'app-mail', name: 'Microsoft 365', protocol: 'OIDC', users: 1180, status: 'connected' },
  { id: 'app-hrms', name: 'SuccessFactors', protocol: 'SAML 2.0', users: 96, status: 'connected' },
  { id: 'app-core', name: 'Core Banking Admin', protocol: 'OIDC', users: 38, status: 'connected' },
]

export default function SsoPage() {
  const integrations = useDB((d) => d.settings.integrations)
  const security = useDB((d) => d.settings.security)
  const [apps, setApps] = React.useState<typeof DEFAULT_APPS>(() => { try { return JSON.parse(localStorage.getItem('securedpd-sso-apps') ?? 'null') ?? DEFAULT_APPS } catch { return DEFAULT_APPS } })
  React.useEffect(() => { localStorage.setItem('securedpd-sso-apps', JSON.stringify(apps)) }, [apps])
  const idps = integrations.filter((i) => i.kind === 'entra' || i.kind === 'ldap')
  return (
    <div>
      <PageHeader title="Identity & SSO" description="Keycloak federates with Entra ID / Active Directory. Applications sign people in with passkeys or phone approval — never a password alone.">
        <ModuleNav base="/digital-access" />
      </PageHeader>
      <div className="grid gap-4 xl:grid-cols-2">
        <Glass className="p-5">
          <CardTitle icon={Link2}>Identity providers</CardTitle>
          <div className="space-y-2">{idps.map((i) => (
            <div key={i.kind} className="flex items-center gap-3 rounded-xl border p-3">
              <div className="flex-1"><div className="font-medium">{i.name}</div><div className="text-xs text-muted-foreground">{Object.values(i.config).join(' · ')}</div></div>
              <StatusBadge status={i.status} />
              <RowMenu actions={[
                { label: 'Test connection', icon: PlugZap, onSelect: async () => { const r = await testIntegration(i.kind); if (r.ok) toast.success(r.message, { description: `${r.latencyMs} ms` }); else toast.error('Connection failed', { description: r.message }) } },
                { label: 'Sync now', icon: RefreshCw, onSelect: () => run(() => syncIntegration(i.kind), { pending: `Syncing ${i.name}…`, success: 'Directory synced', description: (r) => String(r) }) },
                { label: i.enabled ? 'Disable' : 'Enable', onSelect: () => run(() => updateSettings('integrations', integrations.map((x) => (x.kind === i.kind ? { ...x, enabled: !x.enabled, status: (x.enabled ? 'disabled' : 'connected') as 'disabled' | 'connected' } : x)), `${i.name} ${i.enabled ? 'disabled' : 'enabled'}`), { success: `${i.name} ${i.enabled ? 'disabled' : 'enabled'}` }) },
              ]} />
            </div>
          ))}</div>
        </Glass>
        <Glass className="p-5">
          <CardTitle icon={Fingerprint}>Authentication policy</CardTitle>
          <div className="space-y-3">
            <label className="flex items-center justify-between rounded-xl border p-3 text-sm"><span><b className="block">Phone approval required on workstations</b><span className="text-muted-foreground">BR-002 — passwords alone never sign in</span></span><Switch checked={security.mobileRequiredForWorkstations} onCheckedChange={(c) => run(() => updateSettings('security', { ...security, mobileRequiredForWorkstations: c }, 'Workstation phone approval'), { success: c ? 'Phone approval required everywhere' : 'Per-workstation policy applies' })} /></label>
            <KV items={[['Access token lifetime', '5 minutes (DPoP-bound)'], ['Refresh tokens', 'Rotated, device-bound'], ['Session idle timeout', `${security.sessionIdleMinutes} minutes`], ['Max concurrent sessions', security.maxConcurrentSessions], ['Second factor', 'Passkey (FIDO2) or phone approval'], ['Signing keys', 'Vault + HSM, rotated every 90 days']]} />
          </div>
        </Glass>
        <Glass className="p-5 xl:col-span-2">
          <CardTitle icon={KeyRound} action={<Button size="sm" variant="outline" onClick={() => openForm({ title: 'Connect an application', fields: [{ name: 'name', label: 'Application', required: true }, { name: 'protocol', label: 'Protocol', type: 'select', required: true, options: [{ value: 'OIDC', label: 'OpenID Connect' }, { value: 'SAML 2.0', label: 'SAML 2.0' }] }, { name: 'url', label: 'Redirect / ACS URL', required: true, pattern: /^https:\/\//, patternMessage: 'Must be https://' }], initial: { protocol: 'OIDC' }, onSubmit: (v) => { setApps((a) => [...a, { id: `app-${Date.now()}`, name: v.name, protocol: v.protocol, users: 0, status: 'connected' }]); recordAudit({ action: 'SSO_APP_CONNECTED', entity: { type: 'sso_app', id: v.name, label: v.name } }); toast.success(`${v.name} connected`, { description: 'Users sign in with SecuredPD' }) } })}><Plus className="size-4" />Connect application</Button>}>Connected applications</CardTitle>
          <div className="grid gap-2 md:grid-cols-2">{apps.map((a) => (
            <div key={a.id} className="flex items-center gap-3 rounded-xl border p-3">
              <div className="flex-1"><div className="font-medium">{a.name}</div><div className="text-xs text-muted-foreground">{a.protocol} · {a.users} users</div></div><Pill tone="ok">connected</Pill>
              <RowMenu actions={[{ label: 'Disconnect…', icon: Trash2, destructive: true, onSelect: async () => { const r = await askReason({ title: `Disconnect ${a.name}?`, description: 'Users will no longer sign in to it with SecuredPD.', confirmText: 'Disconnect', destructive: true }); if (r) { setApps((x) => x.filter((y) => y.id !== a.id)); recordAudit({ action: 'SSO_APP_DISCONNECTED', entity: { type: 'sso_app', id: a.id, label: a.name }, reason: r }); toast.success(`${a.name} disconnected`) } } }]} />
            </div>
          ))}</div>
        </Glass>
      </div>
    </div>
  )
}
