'use client'

import * as React from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, Pencil, UserX, KeyRound, ScanFace, ShieldCheck, Trash2, Car, Plus, Camera, BadgeCheck, CircleAlert, MapPin } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB, ROLE_LABEL } from '@/securedpd/data/store'
import { Avatar, Glass, CardTitle, KV, Pill, RowMenu, StatusBadge, UrlTabs, Meter, Empty, PersonCell } from '@/securedpd/ui/kit'
import { personActions, editPerson, suspendPerson, showBindingCode, grantAccessDialog } from '@/securedpd/ui/people-actions'
import { DevicesTable, SessionsTable, LoginsTable } from '@/securedpd/ui/identity-tables'
import { AuditTable } from '@/securedpd/ui/audit-list'
import { effectivePermissions, revokeGrant } from '@/securedpd/services/access'
import { deleteBiometrics, requestReEnrol } from '@/securedpd/services/people'
import { askReason, run } from '@/securedpd/ui/dialogs'
import { logSensitiveView } from '@/securedpd/services/audit-admin'
import { vehicleFormDialog } from '@/securedpd/ui/vehicle-dialogs'
import { ago, date, dt } from '@/securedpd/lib/format'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'

export default function PersonPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const e = useDB((d) => d.employees.find((x) => x.id === id))
  const dept = useDB((d) => d.departments.find((x) => x.id === e?.departmentId))
  const manager = useDB((d) => d.employees.find((x) => x.id === e?.managerId))
  const reports = useDB((d) => d.employees.filter((x) => x.managerId === id && !x.deletedAt))
  const devices = useDB((d) => d.devices.filter((x) => x.userId === id && !x.deletedAt))
  const sessions = useDB((d) => d.sessions.filter((x) => x.userId === id))
  const logins = useDB((d) => d.logins.filter((x) => x.userId === id))
  const vehicles = useDB((d) => d.vehicles.filter((v) => v.ownerIds.includes(id) && !v.deletedAt))
  const grants = useDB((d) => d.accessRequests.filter((r) => r.personId === id))
  const zones = useDB((d) => d.zones)
  const presence = useDB((d) => d.presence.find((p) => p.personId === id))
  const byActor = useDB((d) => d.audit.filter((a) => a.actor.id === id))
  const aboutMe = useDB((d) => d.audit.filter((a) => a.entity.id === id || (a.entity.type === 'device' && devices.some((x) => x.id === a.entity.id))))
  const thresholds = useDB((d) => d.settings.thresholds)
  const rules = useDB((d) => d.rules)
  const [, force] = React.useState(0)

  if (!e) return <Empty title="Person not found" description="They may have been deleted. Check Audit › Deleted records." action={<Button variant="outline" onClick={() => router.push('/people')}>Back to people</Button>} />
  const activeSessions = sessions.filter((s) => !s.endedAt)
  const perms = effectivePermissions(e.id)
  const zoneName = (zid: string) => zones.find((z) => z.id === zid)?.name ?? zid

  return (
    <div className="space-y-4">
      <Link href="/people" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" />People</Link>
      {e.deletedAt && <div className="rounded-xl bg-danger-bg px-4 py-3 text-sm text-danger">This person was deleted {ago(e.deletedAt)} by {e.deletedBy}: “{e.deleteReason}”. Restore from Audit › Deleted records.</div>}
      <Glass className="p-5">
        <div className="flex flex-wrap items-start gap-5">
          <Avatar name={e.name} hue={e.avatarHue} size={72} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-[-0.02em]">{e.name}</h1>
              <StatusBadge status={e.status} />
              <StatusBadge status={e.clearance} label={e.clearance.replace('_', ' ')} />
            </div>
            <div className="mt-1 text-sm text-muted-foreground">{e.designation} · {dept?.name} · <span className="mono">{e.empId}</span> · {ROLE_LABEL[e.role]}</div>
            {e.statusReason && e.status !== 'active' && <div className="mt-1 text-sm text-danger">Reason: {e.statusReason}</div>}
            <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-1"><MapPin className="size-3.5" />{presence ? `${zoneName(presence.zoneId)} · ${presence.confidence} · ${ago(presence.at)}` : 'Not on site'}</span>
              <span>{devices.filter((x) => x.status === 'active').length} active devices</span>
              <span>{activeSessions.length} active sessions</span>
              <span>Last sign-in {ago(logins[0]?.at)}{logins[0] ? ` from ${logins[0].ip} (${logins[0].geo.city})` : ''}</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => editPerson(e)}><Pencil className="size-4" />Edit</Button>
            <Button variant="outline" onClick={() => showBindingCode(e)}><KeyRound className="size-4" />Binding code</Button>
            {e.status === 'active' && <Button variant="destructive" onClick={() => suspendPerson(e)}><UserX className="size-4" />Suspend</Button>}
            <RowMenu actions={personActions(e, router, { inProfile: true })} className="size-9 border" />
          </div>
        </div>
      </Glass>

      <UrlTabs tabs={[
        {
          id: 'overview', label: 'Overview', content: () => (
            <div className="grid gap-4 lg:grid-cols-3">
              <Glass className="p-5 lg:col-span-2">
                <CardTitle>Identity</CardTitle>
                <KV items={[['Email', e.email], ['Mobile', e.phone], ['Department', dept?.name], ['Reports to', manager ? <Link key="m" href={`/people/${manager.id}`} className="text-primary hover:underline">{manager.name}</Link> : '—'], ['Joined', date(e.joinedAt)], ['Site', e.site], ['Platform role', ROLE_LABEL[e.role]], ['Biometric consent', e.consentAt ? `Recorded ${date(e.consentAt)}` : 'Not recorded']]} />
              </Glass>
              <Glass className="p-5">
                <CardTitle action={reports.length > 0 ? <Pill>{reports.length}</Pill> : null}>Direct reports</CardTitle>
                {reports.length === 0 ? <p className="text-sm text-muted-foreground">No one reports to {e.name.split(' ')[0]}.</p> : <div className="space-y-2.5">{reports.slice(0, 8).map((r) => <PersonCell key={r.id} id={r.id} />)}</div>}
              </Glass>
            </div>
          ),
        },
        {
          id: 'biometrics', label: 'Biometrics', content: () => (
            <div className="grid gap-4 lg:grid-cols-3">
              <Glass className="p-5 lg:col-span-2">
                <CardTitle icon={ScanFace} action={<StatusBadge status={e.biometricStatus} label={e.biometricStatus === 're_enrol' ? 'Re-enrol requested' : undefined} />}>Face references</CardTitle>
                <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
                  {Array.from({ length: 5 }, (_, i) => (
                    <button key={i} onClick={() => { if (i < e.faceRefs) { logSensitiveView('employee', e.id, `${e.name} — face reference ${i + 1}`); toast('Viewing a biometric reference', { description: 'This view was recorded in the sensitive-access log' }); force((x) => x + 1) } }} className={cn('relative grid aspect-square place-items-center rounded-xl border text-muted-foreground', i < e.faceRefs ? 'bg-gradient-to-br from-muted to-transparent' : 'border-dashed')}>
                      {i < e.faceRefs ? <><Avatar name={e.name} hue={e.avatarHue + i * 8} size={44} /><BadgeCheck className="absolute right-1.5 bottom-1.5 size-4 text-ok" /></> : <Camera className="size-5 opacity-50" />}
                    </button>
                  ))}
                </div>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div><div className="mb-1 flex justify-between text-xs"><span className="text-muted-foreground">Liveness score</span><b>{Math.round(e.livenessScore * 100)}%</b></div><Meter value={e.livenessScore} tone={e.livenessScore >= thresholds.liveness ? 'ok' : 'warn'} /></div>
                  <div><div className="mb-1 flex justify-between text-xs"><span className="text-muted-foreground">References</span><b>{e.faceRefs} / 5</b></div><Meter value={e.faceRefs / 5} tone={e.faceRefs >= 3 ? 'ok' : 'warn'} /></div>
                </div>
                <p className="mt-4 text-xs text-muted-foreground">Templates are stored as encrypted embeddings (AES-256-GCM, HSM-wrapped key). Thumbnails are generated avatars; opening a reference image is logged as sensitive access.</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button onClick={() => router.push(`/people/new?enrol=${e.id}`)}><ScanFace className="size-4" />{e.biometricStatus === 'enrolled' ? 'Re-capture faces' : 'Enrol now'}</Button>
                  <Button variant="outline" onClick={async () => { const r = await askReason({ title: 'Request re-enrolment?', confirmText: 'Request' }); if (r) run(() => requestReEnrol(e.id, r), { success: 'Re-enrolment requested' }) }}>Request re-enrolment</Button>
                  <Button variant="outline" className="text-danger" disabled={!e.faceRefs} onClick={async () => { const r = await askReason({ title: 'Delete biometric data?', description: 'Face templates are erased (e.g. after a data-principal request under the DPDP Act). The person can no longer pass face checks until re-enrolled.', confirmText: 'Delete biometrics', destructive: true }); if (r) run(() => deleteBiometrics(e.id, r), { success: 'Biometric data deleted' }) }}><Trash2 className="size-4" />Delete biometrics</Button>
                </div>
              </Glass>
              <Glass className="p-5">
                <CardTitle icon={ShieldCheck}>Verification policy</CardTitle>
                <KV cols={1} items={[['Match threshold', `${Math.round(thresholds.faceMatch * 100)}%`], ['Liveness threshold', `${Math.round(thresholds.liveness * 100)}%`], ['Image quality minimum', `${Math.round(thresholds.quality * 100)}%`], ['Consent', e.consentAt ? dt(e.consentAt) : 'Missing']]} />
                {!e.consentAt && <div className="mt-3 flex items-start gap-2 rounded-lg bg-warn-bg p-2.5 text-xs text-warn"><CircleAlert className="mt-0.5 size-3.5 shrink-0" />Consent must be recorded before enrolment.</div>}
              </Glass>
            </div>
          ),
        },
        { id: 'devices', label: 'Devices', count: devices.length, content: () => (<div className="space-y-3"><div className="flex justify-end"><Button variant="outline" onClick={() => showBindingCode(e)}><KeyRound className="size-4" />Issue binding code</Button></div><DevicesTable rows={devices} showOwner={false} exportName={`devices-${e.empId}`} /></div>) },
        { id: 'sessions', label: 'Sessions & sign-ins', count: activeSessions.length, content: () => (<div className="space-y-4"><SessionsTable rows={sessions} showOwner={false} exportName={`sessions-${e.empId}`} /><LoginsTable rows={logins} showUser={false} exportName={`logins-${e.empId}`} /></div>) },
        {
          id: 'access', label: 'Access', content: () => (
            <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
              <Glass className="p-5">
                <CardTitle icon={ShieldCheck} action={<Button size="sm" variant="outline" onClick={() => grantAccessDialog(e)}><Plus className="size-4" />Request temporary access</Button>}>Effective permissions right now</CardTitle>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {perms.map(({ zone, decision }) => (
                    <Link key={zone.id} href={`/zones/${zone.id}`} className={cn('flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[13px] transition hover:bg-muted', decision.allow ? '' : 'opacity-70')}>
                      <span className="min-w-0"><span className="block truncate font-medium">{zone.name}</span><span className="block truncate text-[11px] text-muted-foreground">{decision.reason}</span></span>
                      <Pill tone={decision.allow ? 'ok' : 'muted'}>{decision.allow ? 'Allowed' : 'No'}</Pill>
                    </Link>
                  ))}
                </div>
              </Glass>
              <Glass className="p-5">
                <CardTitle>Temporary grants & requests</CardTitle>
                {grants.length === 0 && <p className="text-sm text-muted-foreground">No temporary access requests.</p>}
                <div className="space-y-2">
                  {grants.map((g) => (
                    <div key={g.id} className="flex items-center gap-2 rounded-lg border p-2.5 text-sm">
                      <div className="min-w-0 flex-1"><div className="font-medium">{zoneName(g.zoneId)}</div><div className="text-xs text-muted-foreground">{dt(g.from)} → {dt(g.to)}</div></div>
                      <StatusBadge status={g.status} />
                      {g.status === 'approved' && <RowMenu actions={[{ label: 'Revoke now…', destructive: true, onSelect: async () => { const r = await askReason({ title: 'Revoke this temporary access?', confirmText: 'Revoke', destructive: true }); if (r) run(() => revokeGrant(g.id, r), { success: 'Temporary access revoked' }) } }]} />}
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-xs text-muted-foreground">Rules in force: {rules.filter((r) => !r.deletedAt && r.status === 'active').length}. See Zones › Permission rules.</p>
              </Glass>
            </div>
          ),
        },
        {
          id: 'vehicles', label: 'Vehicles', count: vehicles.length, content: () => (
            <Glass className="p-5">
              <CardTitle icon={Car} action={<Button size="sm" variant="outline" onClick={() => vehicleFormDialog({ ownerIds: [e.id] })}><Plus className="size-4" />Add vehicle</Button>}>Registered vehicles</CardTitle>
              {vehicles.length === 0 ? <p className="text-sm text-muted-foreground">No vehicles mapped to {e.name.split(' ')[0]}.</p> : (
                <div className="grid gap-2 sm:grid-cols-2">{vehicles.map((v) => <Link key={v.id} href={`/vehicles/register/${v.id}`} className="flex items-center justify-between rounded-lg border p-3 hover:bg-muted"><span><span className="mono block font-semibold">{v.plate}</span><span className="text-xs text-muted-foreground">{v.color} {v.make} {v.model}</span></span><StatusBadge status={v.status} /></Link>)}</div>
              )}
            </Glass>
          ),
        },
        { id: 'activity', label: 'Activity by this person', count: byActor.length, content: () => <AuditTable rows={byActor} exportName={`activity-${e.empId}`} /> },
        { id: 'history', label: 'Record history', count: aboutMe.length, content: () => <AuditTable rows={aboutMe} exportName={`history-${e.empId}`} compact /> },
      ]} />
    </div>
  )
}
