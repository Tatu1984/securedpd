'use client'

import { ShieldCheck } from 'lucide-react'
import { useDB, ROLE_LABEL } from '@/securedpd/data/store'
import { CardTitle, Glass } from '@/securedpd/ui/kit'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { run } from '@/securedpd/ui/dialogs'
import { updateSettings } from '@/securedpd/services/ops'
import type { Role } from '@/securedpd/data/types'
import { cn } from '@/lib/utils'

const LEVELS = ['full', 'read', 'scoped', 'self', 'none'] as const
const TONE = { full: 'bg-ok-bg text-ok', read: 'bg-info-bg text-info', scoped: 'bg-violet-bg text-violet', self: 'bg-warn-bg text-warn', none: 'bg-muted text-muted-foreground' }
const ROLES = Object.keys(ROLE_LABEL) as Role[]

export default function RolesPage() {
  const matrix = useDB((d) => d.settings.roleMatrix)
  const employees = useDB((d) => d.employees.filter((e) => !e.deletedAt))
  const set = (cap: string, role: Role, level: (typeof LEVELS)[number]) => run(() => updateSettings('roleMatrix', { ...matrix, [cap]: { ...matrix[cap], [role]: level } }, `${cap} · ${ROLE_LABEL[role]}`), { success: 'Permission updated', description: `${ROLE_LABEL[role]}: ${cap} → ${level}` })
  return (
    <Glass className="p-5">
      <CardTitle icon={ShieldCheck}>Roles & permissions</CardTitle>
      <p className="mb-4 text-sm text-muted-foreground">Full · Read-only · Scoped (own department/zone) · Self (own record) · None. Changes apply immediately and are audited.</p>
      <div className="overflow-x-auto scrollbar-thin">
        <table className="w-full text-xs">
          <thead><tr className="text-left text-muted-foreground"><th className="sticky left-0 bg-card-solid px-2 py-2">Capability</th>{ROLES.map((r) => <th key={r} className="px-1 py-2 text-center font-medium"><div className="w-[92px]">{ROLE_LABEL[r]}<div className="font-normal opacity-70">{employees.filter((e) => e.role === r).length} people</div></div></th>)}</tr></thead>
          <tbody>
            {Object.keys(matrix).map((cap) => (
              <tr key={cap} className="border-t">
                <td className="sticky left-0 bg-card-solid px-2 py-1.5 font-medium whitespace-nowrap">{cap}</td>
                {ROLES.map((r) => (
                  <td key={r} className="px-1 py-1 text-center">
                    <Select value={matrix[cap][r]} onValueChange={(v) => set(cap, r, v as (typeof LEVELS)[number])}>
                      <SelectTrigger className={cn('h-7 w-[92px] border-0 text-[11px] font-semibold capitalize', TONE[matrix[cap][r]])}><SelectValue /></SelectTrigger>
                      <SelectContent>{LEVELS.map((l) => <SelectItem key={l} value={l} className="capitalize">{l}</SelectItem>)}</SelectContent>
                    </Select>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Glass>
  )
}
