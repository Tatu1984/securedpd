'use client'

import { useRouter } from 'next/navigation'
import { LogOut, Smartphone, Bell, Repeat } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useDB, usePersona, useStore, ROLE_LABEL } from '@/securedpd/data/store'
import { Avatar, CardTitle, Glass, KV, UrlTabs } from '@/securedpd/ui/kit'
import { SessionsTable, DevicesTable, LoginsTable } from '@/securedpd/ui/identity-tables'
import { AuditTable } from '@/securedpd/ui/audit-list'
import { askReason, run } from '@/securedpd/ui/dialogs'
import { endSession } from '@/securedpd/services/people'
import { homeFor } from '@/securedpd/nav/nav'
import { toast } from 'sonner'
import * as React from 'react'

export default function Profile() {
  const router = useRouter()
  const p = usePersona()
  const personas = useStore((s) => s.personas)
  const signIn = useStore((s) => s.signIn)
  const e = useDB((d) => d.employees.find((x) => x.id === p.employeeId))
  const sessions = useDB((d) => d.sessions.filter((s) => s.userId === p.employeeId))
  const devices = useDB((d) => d.devices.filter((x) => x.userId === p.employeeId && !x.deletedAt))
  const logins = useDB((d) => d.logins.filter((l) => l.userId === p.employeeId))
  const mine = useDB((d) => d.audit.filter((a) => a.actor.id === p.employeeId))
  const [prefs, setPrefs] = React.useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem(`securedpd-prefs-${p.id}`) ?? '{}') } catch { return {} } })
  const setPref = (k: string, v: boolean) => { const n = { ...prefs, [k]: v }; setPrefs(n); localStorage.setItem(`securedpd-prefs-${p.id}`, JSON.stringify(n)); toast.success('Preference saved') }
  const others = sessions.filter((s) => !s.endedAt)
  return (
    <div className="space-y-4">
      <Glass className="flex flex-wrap items-center gap-4 p-5">
        <Avatar name={p.name} size={64} />
        <div className="flex-1"><h1 className="text-2xl font-semibold">{p.name}</h1><div className="text-sm text-muted-foreground">{p.title} · {ROLE_LABEL[p.role]}</div><div className="mono mt-1 text-xs text-muted-foreground">This session: {p.ip} · {p.geo.city}, {p.geo.country} · {p.device.label}</div></div>
        <Button variant="outline" disabled={!others.length} onClick={async () => { const r = await askReason({ title: 'Sign out all my other sessions?', confirmText: 'Sign out others', destructive: true }); if (r) run(() => Promise.all(others.map((s) => endSession(s.id, r))), { success: `${others.length} sessions ended` }) }}><LogOut className="size-4" />Sign out other sessions</Button>
      </Glass>
      <UrlTabs tabs={[
        { id: 'overview', label: 'Overview', content: () => (
          <div className="grid gap-4 lg:grid-cols-2">
            <Glass className="p-5"><CardTitle>My account</CardTitle><KV items={[['Email', e?.email], ['Employee ID', e?.empId], ['Designation', e?.designation], ['Role', ROLE_LABEL[p.role]], ['Biometrics', e?.biometricStatus], ['Clearance', e?.clearance.replace('_', ' ')]]} /></Glass>
            {personas.length > 0 && (            <Glass className="p-5"><CardTitle icon={Repeat}>Demo personas</CardTitle><p className="mb-3 text-sm text-muted-foreground">Switch persona to see each role’s view. Every switch is recorded as a sign-in with that persona’s IP and device.</p><div className="grid gap-2 sm:grid-cols-2">{personas.filter((x) => x.id !== p.id).map((x) => <button key={x.id} onClick={async () => { await signIn(x.id); toast.success(`Signed in as ${x.name}`); router.push(homeFor(x.role)) }} className="flex items-center gap-2 rounded-lg border p-2 text-left text-sm hover:bg-muted"><Avatar name={x.name} size={26} /><span className="min-w-0"><span className="block truncate font-medium">{x.name}</span><span className="block truncate text-[11px] text-muted-foreground">{x.title}</span></span></button>)}</div></Glass>)}
          </div>
        ) },
        { id: 'sessions', label: 'My sessions', count: others.length, content: () => <div className="space-y-4"><SessionsTable rows={sessions} showOwner={false} exportName="my-sessions" /><LoginsTable rows={logins} showUser={false} exportName="my-logins" /></div> },
        { id: 'devices', label: 'My devices', count: devices.length, content: () => <DevicesTable rows={devices} showOwner={false} exportName="my-devices" /> },
        { id: 'activity', label: 'My activity', content: () => <AuditTable rows={mine} exportName="my-activity" /> },
        { id: 'notifications', label: 'Notification preferences', content: () => (
          <Glass className="max-w-2xl p-5"><CardTitle icon={Bell}>What I want to hear about</CardTitle><div className="space-y-2">{['Critical incidents', 'Incidents in my department', 'My visitors arriving', 'Access requests I must approve', 'Sign-ins from a new device', 'Daily digest email'].map((k) => (
            <label key={k} className="flex items-center justify-between rounded-xl border p-3 text-sm"><span>{k}</span><Switch checked={prefs[k] ?? true} onCheckedChange={(c) => setPref(k, c)} /></label>
          ))}</div><p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground"><Smartphone className="size-3.5" />Critical incidents and evacuations are always delivered.</p></Glass>
        ) },
      ]} />
    </div>
  )
}
