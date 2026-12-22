'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { Building2, Plus, Pencil, UserCog, Trash2, FolderTree, Network, Users, ListTree } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB, db } from '@/securedpd/data/store'
import { Avatar, Glass, ModuleNav, PageHeader, Pill, RowMenu } from '@/securedpd/ui/kit'
import { ToggleGroup } from '@/securedpd/ui/toggle-group'
import { askReason, openForm, run } from '@/securedpd/ui/dialogs'
import { createDepartment, updateDepartment, deleteDepartment } from '@/securedpd/services/people'
import type { Department } from '@/securedpd/data/types'
import { cn } from '@/lib/utils'

function deptForm(initial: Partial<Department> = {}, existing?: Department) {
  const d = db()
  return openForm({
    title: existing ? `Edit ${existing.name}` : initial.parentId ? 'Add sub-department' : 'Add department',
    fields: [
      { name: 'name', label: 'Name', required: true },
      { name: 'code', label: 'Code', required: true, pattern: /^[A-Za-z-]{2,8}$/, patternMessage: '2–8 letters', placeholder: 'FIN' },
      { name: 'parentId', label: 'Parent department', type: 'select', options: [{ value: '__none', label: 'None (top level)' }, ...d.departments.filter((x) => !x.deletedAt && x.id !== existing?.id).map((x) => ({ value: x.id, label: x.name }))] },
      { name: 'headId', label: 'Department head', type: 'select', options: d.employees.filter((e) => !e.deletedAt && e.status === 'active').map((e) => ({ value: e.id, label: e.name, hint: e.designation })) },
      { name: 'floor', label: 'Location', required: true, placeholder: 'Tower A · 3' },
      { name: 'color', label: 'Colour', type: 'select', options: ['#f58232', '#6366f1', '#ec4899', '#14b8a6', '#eab308', '#8b5cf6', '#06b6d4', '#22c55e', '#ef4444', '#64748b'].map((c) => ({ value: c, label: c })) },
    ],
    initial: { parentId: '__none', color: '#f58232', ...existing, ...initial, ...(existing?.parentId === null ? { parentId: '__none' } : {}) },
    submitText: existing ? 'Save' : 'Create department',
    onSubmit: (v) => {
      const payload = { name: String(v.name), code: String(v.code), parentId: v.parentId === '__none' ? null : String(v.parentId), headId: (v.headId as string) || null, floor: String(v.floor), color: String(v.color) }
      return existing ? run(() => updateDepartment(existing.id, payload), { success: 'Department updated' }) : run(() => createDepartment(payload), { success: (r) => `${r.name} created` })
    },
  })
}

export default function DepartmentsPage() {
  const router = useRouter()
  const deps = useDB((d) => d.departments.filter((x) => !x.deletedAt))
  const employees = useDB((d) => d.employees.filter((e) => !e.deletedAt))
  const [view, setView] = React.useState('tree')
  const members = (id: string) => employees.filter((e) => e.departmentId === id)
  const head = (id: string | null) => employees.find((e) => e.id === id)
  const roots = deps.filter((d) => !d.parentId)
  const children = (id: string) => deps.filter((d) => d.parentId === id)

  const actions = (d: Department) => [
    { label: 'Edit department', icon: Pencil, onSelect: () => deptForm({}, d) },
    { label: 'Add sub-department', icon: Plus, onSelect: () => deptForm({ parentId: d.id, floor: d.floor, color: d.color }) },
    { label: 'Change head…', icon: UserCog, onSelect: () => openForm({ title: `Head of ${d.name}`, fields: [{ name: 'headId', label: 'Department head', type: 'select', required: true, options: employees.filter((e) => e.status === 'active').map((e) => ({ value: e.id, label: e.name, hint: e.designation })) }], initial: { headId: d.headId ?? '' }, onSubmit: (v) => run(() => updateDepartment(d.id, { headId: String(v.headId) }), { success: 'Department head changed', description: 'Approvals and alerts now route to the new head' }) }) },
    { label: 'View people', icon: Users, onSelect: () => router.push(`/people?dept=${d.id}`) },
    { label: 'Delete…', icon: Trash2, destructive: true, separatorBefore: true, onSelect: async () => { const r = await askReason({ title: `Delete ${d.name}?`, description: 'Only empty departments without sub-departments can be deleted.', confirmText: 'Delete', destructive: true }); if (r) run(() => deleteDepartment(d.id, r), { success: `${d.name} deleted` }) } },
  ]

  const Row = ({ d, depth }: { d: Department; depth: number }) => {
    const h = head(d.headId)
    return (
      <>
        <div className="flex items-center gap-3 border-b px-4 py-3 last:border-0 hover:bg-muted/40" style={{ paddingLeft: 16 + depth * 28 }}>
          {depth > 0 && <span className="-ml-4 h-4 w-3 rounded-bl border-b border-l border-border" />}
          <span className="grid size-9 place-items-center rounded-xl text-white" style={{ background: d.color }}><Building2 className="size-4" /></span>
          <div className="min-w-0 flex-1"><div className="font-medium">{d.name} <span className="mono text-xs text-muted-foreground">{d.code}</span></div><div className="text-xs text-muted-foreground">{d.floor}</div></div>
          <div className="hidden w-52 items-center gap-2 md:flex">{h ? <><Avatar name={h.name} size={24} /><span className="truncate text-sm">{h.name}</span></> : <span className="text-sm text-muted-foreground">No head</span>}</div>
          <Pill>{members(d.id).length} people</Pill>
          <RowMenu label={d.name} actions={actions(d)} />
        </div>
        {children(d.id).map((c) => <Row key={c.id} d={c} depth={depth + 1} />)}
      </>
    )
  }

  const Node = ({ d }: { d: Department }) => {
    const h = head(d.headId)
    const kids = children(d.id)
    return (
      <div className="flex flex-col items-center">
        <div className="glass w-52 rounded-2xl p-3 text-center">
          <div className="mx-auto mb-2 h-1 w-10 rounded-full" style={{ background: d.color }} />
          <div className="text-sm font-semibold">{d.name}</div>
          <div className="mt-1 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">{h && <Avatar name={h.name} size={18} />}{h?.name ?? 'No head'}</div>
          <div className="mt-1 text-[11px] text-muted-foreground">{members(d.id).length} people</div>
          <div className="mt-1 flex justify-center"><RowMenu actions={actions(d)} /></div>
        </div>
        {kids.length > 0 && (
          <>
            <div className="h-5 w-px bg-border" />
            <div className="flex gap-4 border-t pt-5">{kids.map((k) => <Node key={k.id} d={k} />)}</div>
          </>
        )}
      </div>
    )
  }

  return (
    <div>
      <PageHeader title="Departments & hierarchy" description="Departments own zones and approve access; reporting lines decide who is alerted about incidents." actions={<><ToggleGroup value={view} onChange={setView} items={[{ value: 'tree', label: 'Tree', icon: ListTree }, { value: 'chart', label: 'Org chart', icon: Network }]} /><Button onClick={() => deptForm()}><Plus className="size-4" />Add department</Button></>}>
        <ModuleNav base="/people" />
      </PageHeader>
      {view === 'tree' ? (
        <Glass>
          <div className="flex items-center gap-2 border-b px-4 py-3 text-sm font-semibold"><FolderTree className="size-4 opacity-70" />{deps.length} departments · {employees.length} people</div>
          {roots.map((d) => <Row key={d.id} d={d} depth={0} />)}
        </Glass>
      ) : (
        <Glass className="overflow-x-auto p-6 scrollbar-thin">
          <div className="flex flex-col items-center">
            <div className="glass mb-5 rounded-2xl px-5 py-3 text-center"><div className="text-sm font-semibold">HQ Campus</div><div className="text-xs text-muted-foreground">Central Security Administration</div></div>
            <div className="h-5 w-px bg-border" />
            <div className={cn('flex gap-4 border-t pt-5')}>{roots.map((d) => <Node key={d.id} d={d} />)}</div>
          </div>
        </Glass>
      )}
    </div>
  )
}
