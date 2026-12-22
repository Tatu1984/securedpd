'use client'

import { ModuleNav } from '@/securedpd/ui/kit'

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[26px] font-semibold tracking-[-0.025em]">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">Institution-wide configuration. Every change is recorded in the audit trail with before/after values.</p>
      </div>
      <ModuleNav base="/settings" />
      {children}
    </div>
  )
}
