'use client'

import { Plus, Ban, Copy, KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { Pill, StatusBadge } from '@/securedpd/ui/kit'
import { askReason, openCustom, openForm, run } from '@/securedpd/ui/dialogs'
import { createApiKey, revokeApiKey } from '@/securedpd/services/ops'
import { ago } from '@/securedpd/lib/format'
import type { ApiKey } from '@/securedpd/data/types'
import { DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast } from 'sonner'

// Scopes the API enforces (see /api/v1/ingest and /api/v1/export).
const SCOPES = ['gates:write', 'access:decide', 'cameras:write', 'cameras:read', 'video:write', 'employees:write', 'biometrics:write', 'vehicles:write', 'audit:read', 'metrics:read']

export default function ApiKeys() {
  const keys = useDB((d) => d.apiKeys.filter((k) => !k.deletedAt))
  const create = () => openForm({
    title: 'Create API key', fields: [{ name: 'name', label: 'What is it for?', required: true, placeholder: 'e.g. Payroll sync' }, { name: 'scopes', label: 'Scopes (least privilege)', type: 'multiselect', required: true, options: SCOPES.map((s) => ({ value: s, label: s })) }],
    submitText: 'Create key',
    onSubmit: async (v) => {
      const out = await createApiKey(String(v.name), v.scopes as string[])
      setTimeout(() => openCustom((close) => (
        <DialogContent>
          <DialogHeader><DialogTitle>Copy your API key now</DialogTitle><DialogDescription>This is the only time the full key is shown. Store it in your secret manager.</DialogDescription></DialogHeader>
          <div className="mono break-all rounded-xl border bg-muted p-3 text-sm">{out.secret}</div>
          <DialogFooter><Button variant="outline" onClick={() => { navigator.clipboard?.writeText(out.secret); toast.success('Key copied') }}><Copy className="size-4" />Copy</Button><Button onClick={close}>I saved it</Button></DialogFooter>
        </DialogContent>
      )), 50)
    },
  })
  return (
    <DataTable<ApiKey>
      title={<div className="flex items-center justify-between"><div className="flex items-center gap-2 text-sm font-semibold"><KeyRound className="size-4" />API keys</div><Button size="sm" onClick={create}><Plus className="size-4" />Create key</Button></div>}
      rows={keys}
      columns={[
        { key: 'name', header: 'Name', cell: (k) => <span className="font-medium">{k.name}</span> },
        { key: 'prefix', header: 'Key', cell: (k) => <span className="mono text-xs">{k.prefix}••••••••</span> },
        { key: 'scopes', header: 'Scopes', cell: (k) => <span className="flex flex-wrap gap-1">{k.scopes.map((s) => <Pill key={s}>{s}</Pill>)}</span> },
        { key: 'used', header: 'Last used', cell: (k) => <span className="text-xs">{k.lastUsed ? ago(k.lastUsed) : 'Never'}</span> },
        { key: 'status', header: 'Status', cell: (k) => <StatusBadge status={k.status} /> },
      ]}
      rowActions={(k) => [{ label: 'Revoke…', icon: Ban, destructive: true, hidden: k.status === 'revoked', onSelect: async () => { const r = await askReason({ title: `Revoke “${k.name}”?`, description: 'Integrations using this key stop working immediately.', confirmText: 'Revoke', destructive: true }); if (r) run(() => revokeApiKey(k.id, r), { success: 'Key revoked' }) } }]}
      empty={{ title: 'No API keys', action: <Button size="sm" onClick={create}><Plus className="size-4" />Create key</Button> }}
    />
  )
}
