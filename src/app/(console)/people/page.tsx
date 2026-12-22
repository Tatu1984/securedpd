'use client'

import * as React from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Users, UserPlus, Upload, RefreshCw, ScanFace, UserX, Building2, Trash2, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB, ROLE_LABEL } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { Kpi, PageHeader, PersonCell, StatusBadge, ModuleNav, Pill } from '@/securedpd/ui/kit'
import { personActions, movePeopleDialog } from '@/securedpd/ui/people-actions'
import { askReason, run, openCustom } from '@/securedpd/ui/dialogs'
import { setEmployeeStatus, deleteEmployee, createEmployee } from '@/securedpd/services/people'
import { syncIntegration } from '@/securedpd/services/ops'
import { ago } from '@/securedpd/lib/format'
import type { Employee } from '@/securedpd/data/types'
import { DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast } from 'sonner'

export default function PeoplePage() {
  const router = useRouter()
  const sp = useSearchParams()
  const people = useDB((d) => d.employees.filter((e) => !e.deletedAt))
  const departments = useDB((d) => d.departments)
  const devices = useDB((d) => d.devices)
  const presence = useDB((d) => d.presence)
  const review = people.filter((p) => p.biometricStatus !== 'enrolled').length
  const dept = (id: string) => departments.find((d) => d.id === id)

  const importCsv = () => openCustom((close) => <ImportDialog close={close} />)

  return (
    <div>
      <PageHeader
        title="People"
        description="Every person with a digital identity: biometrics, bound devices, access and activity."
        actions={
          <>
            <Button variant="outline" onClick={() => run(() => syncIntegration('hrms'), { pending: 'Syncing with SAP SuccessFactors…', success: 'HRMS sync complete', description: (r) => String(r) })}><RefreshCw className="size-4" />Sync HRMS</Button>
            <Button variant="outline" onClick={importCsv}><Upload className="size-4" />Import CSV</Button>
            <Button onClick={() => router.push('/people/new')}><UserPlus className="size-4" />Add person</Button>
          </>
        }
      >
        <ModuleNav base="/people" counts={{ '/people/biometric-review': review }} />
      </PageHeader>

      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="People" value={people.length} icon={Users} tone="info" />
        <Kpi label="Active" value={people.filter((p) => p.status === 'active').length} icon={Users} tone="ok" />
        <Kpi label="Suspended / terminated" value={people.filter((p) => p.status === 'suspended' || p.status === 'terminated').length} icon={UserX} tone="danger" />
        <Kpi label="Biometrics need attention" value={review} icon={ScanFace} tone="warn" href="/people/biometric-review" />
      </div>

      <DataTable<Employee>
        rows={people}
        initialFilters={sp.get('dept') ? { dept: sp.get('dept')! } : undefined}
        exportName="people"
        exportRow={(e) => ({ empId: e.empId, name: e.name, email: e.email, phone: e.phone, department: dept(e.departmentId)?.name, designation: e.designation, role: ROLE_LABEL[e.role], status: e.status, biometrics: e.biometricStatus, clearance: e.clearance })}
        search={{ placeholder: 'Search name, ID, email, designation…', text: (e) => `${e.name} ${e.empId} ${e.email} ${e.designation}` }}
        filters={[
          { key: 'dept', label: 'Departments', options: departments.filter((d) => !d.deletedAt).map((d) => ({ value: d.id, label: d.name })), predicate: (e, v) => e.departmentId === v },
          { key: 'status', label: 'Statuses', options: ['active', 'on_leave', 'suspended', 'terminated'].map((s) => ({ value: s, label: s.replace('_', ' ') })), predicate: (e, v) => e.status === v },
          { key: 'bio', label: 'Biometrics', options: ['enrolled', 'pending', 're_enrol', 'failed'].map((s) => ({ value: s, label: s.replace('_', '-') })), predicate: (e, v) => e.biometricStatus === v },
          { key: 'role', label: 'Roles', options: Object.entries(ROLE_LABEL).map(([v, l]) => ({ value: v, label: l })), predicate: (e, v) => e.role === v },
        ]}
        columns={[
          { key: 'name', header: 'Person', cell: (e) => <PersonCell id={e.id} link={false} />, sort: (e) => e.name },
          { key: 'empId', header: 'Employee ID', cell: (e) => <span className="mono text-xs">{e.empId}</span>, sort: (e) => e.empId, hideable: true },
          { key: 'dept', header: 'Department', cell: (e) => <span className="flex items-center gap-1.5"><i className="size-2 rounded-full" style={{ background: dept(e.departmentId)?.color }} />{dept(e.departmentId)?.name}</span>, sort: (e) => dept(e.departmentId)?.name ?? '', hideable: true },
          { key: 'role', header: 'Role', cell: (e) => <span className="text-xs text-muted-foreground">{ROLE_LABEL[e.role]}</span>, hideable: true, defaultHidden: true },
          { key: 'clearance', header: 'Clearance', cell: (e) => <StatusBadge status={e.clearance} label={e.clearance.replace('_', ' ')} />, hideable: true },
          { key: 'status', header: 'Status', cell: (e) => <StatusBadge status={e.status} />, sort: (e) => e.status },
          { key: 'bio', header: 'Biometrics', cell: (e) => <StatusBadge status={e.biometricStatus} label={e.biometricStatus === 're_enrol' ? 'Re-enrol' : undefined} />, sort: (e) => e.biometricStatus },
          { key: 'devices', header: 'Devices', cell: (e) => { const ds = devices.filter((d) => d.userId === e.id && !d.deletedAt); const pend = ds.some((d) => d.status === 'pending'); return <span className="flex items-center gap-1.5">{ds.filter((d) => d.status === 'active').length} active{pend && <Pill tone="warn"><ShieldAlert className="size-3" />new</Pill>}</span> }, hideable: true },
          { key: 'seen', header: 'Last seen', cell: (e) => <span className="text-xs text-muted-foreground">{ago(presence.find((p) => p.personId === e.id)?.at ?? devices.find((d) => d.userId === e.id)?.lastSeen)}</span>, hideable: true },
        ]}
        onRowClick={(e) => router.push(`/people/${e.id}`)}
        rowActions={(e) => personActions(e, router)}
        bulk={[
          { label: 'Move department', icon: Building2, run: (rows) => movePeopleDialog(rows) },
          { label: 'Suspend', icon: UserX, destructive: true, run: async (rows) => { const r = await askReason({ title: `Suspend ${rows.length} people?`, description: 'Devices are revoked and sessions ended for each person.', confirmText: 'Suspend all', destructive: true }); if (r) run(() => Promise.all(rows.map((e) => setEmployeeStatus(e.id, 'suspended', r))), { success: `${rows.length} people suspended` }) } },
          { label: 'Delete', icon: Trash2, destructive: true, run: async (rows) => { const r = await askReason({ title: `Delete ${rows.length} people?`, description: 'Each deletion is recorded separately. Deleting many records at once alerts the CSO.', confirmText: `Delete ${rows.length}`, destructive: true }); if (r) run(() => Promise.all(rows.map((e) => deleteEmployee(e.id, r))), { success: `${rows.length} people deleted`, description: 'See Audit › Deleted records' }) } },
        ]}
        empty={{ title: 'No people yet', description: 'Add people one by one, import a CSV, or sync from your HRMS.', action: <Button onClick={() => router.push('/people/new')}><UserPlus className="size-4" />Add person</Button> }}
      />
    </div>
  )
}

function ImportDialog({ close }: { close: () => void }) {
  const [rows, setRows] = React.useState<string[][]>([])
  const [err, setErr] = React.useState('')
  const depts = useDB((d) => d.departments)
  const onFile = async (f: File) => {
    const text = await f.text()
    const lines = text.trim().split(/\r?\n/).map((l) => l.split(',').map((c) => c.trim()))
    if (!lines.length || lines[0].join(',').toLowerCase() !== 'name,empid,email,phone,department,designation') { setErr('Header must be: name,empId,email,phone,department,designation'); setRows([]); return }
    setErr(''); setRows(lines.slice(1))
  }
  const sample = 'name,empId,email,phone,department,designation\nRiya Bose,HQ20001,riya.bose@hqcampus.in,+91 9830012345,FIN,Accountant\nKaran Das,HQ20002,karan.das@hqcampus.in,+91 9830012346,IT,Support Engineer'
  return (
    <DialogContent className="sm:max-w-[560px]">
      <DialogHeader><DialogTitle>Import people from CSV</DialogTitle><DialogDescription>Columns: name, empId, email, phone, department code, designation. Each new person starts with biometrics pending.</DialogDescription></DialogHeader>
      <input type="file" accept=".csv,text/csv" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} className="block w-full rounded-lg border p-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1.5" />
      <button className="text-left text-xs text-primary hover:underline" onClick={() => { const b = new Blob([sample], { type: 'text/csv' }); const u = URL.createObjectURL(b); const a = document.createElement('a'); a.href = u; a.download = 'people-template.csv'; a.click() }}>Download a template</button>
      {err && <p className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger">{err}</p>}
      {rows.length > 0 && <div className="rounded-lg border p-3 text-sm">{rows.length} rows ready to import: {rows.slice(0, 3).map((r) => r[0]).join(', ')}{rows.length > 3 ? '…' : ''}</div>}
      <DialogFooter>
        <Button variant="outline" onClick={close}>Cancel</Button>
        <Button disabled={!rows.length} onClick={async () => {
          let ok = 0; const fails: string[] = []
          for (const r of rows) { try { const dep = depts.find((d) => d.code.toLowerCase() === r[4]?.toLowerCase()); if (!dep) throw new Error(`unknown department ${r[4]}`); await createEmployee({ name: r[0], empId: r[1], email: r[2], phone: r[3], departmentId: dep.id, designation: r[5], role: 'employee', clearance: 'general' }); ok++ } catch (e) { fails.push(`${r[0]}: ${(e as Error).message}`) } }
          if (ok) toast.success(`Imported ${ok} people`, { description: 'Biometric enrolment pending for each' })
          if (fails.length) toast.error(`${fails.length} rows skipped`, { description: fails.slice(0, 3).join(' · ') })
          close()
        }}>Import {rows.length || ''}</Button>
      </DialogFooter>
    </DialogContent>
  )
}
