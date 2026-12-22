'use client'

import type { useRouter } from 'next/navigation'
import { Eye, Check, X, LogOut, Flag, Car } from 'lucide-react'
import { db } from '../data/store'
import type { VehicleSession } from '../data/types'
import { askReason, run } from './dialogs'
import type { MenuAction } from './kit'
import { manualDecision, markExit } from '../services/vehicles'
import { raiseIncidentDialog } from './incident-dialogs'

export async function approveSession(s: VehicleSession) {
  const r = await askReason({ title: `Approve entry for ${s.plate}?`, description: 'Confirm every occupant was verified (institutional ID, visitor pass or host confirmation). The barrier opens and a bay is assigned.', confirmText: 'Approve entry', reasonLabel: 'How were the occupants verified?', placeholder: 'e.g. Checked Aadhaar of rear passenger; host R. Iyer confirmed by phone' })
  if (r) return run(() => manualDecision(s.id, true, r), { success: `${s.plate} approved`, description: 'Barrier opened · bay assigned · decision logged' })
}
export async function denySession(s: VehicleSession) {
  const r = await askReason({ title: `Refuse entry for ${s.plate}?`, description: 'The barrier stays closed and a vehicle-exception incident is raised.', confirmText: 'Refuse entry', destructive: true })
  if (r) return run(() => manualDecision(s.id, false, r), { success: `${s.plate} refused`, description: 'Incident raised for follow-up' })
}

export function sessionActions(s: VehicleSession, router: ReturnType<typeof useRouter>, opts: { inDetail?: boolean } = {}): MenuAction[] {
  const v = db().vehicles.find((x) => x.id === s.vehicleId)
  return [
    { label: 'Open gate session', icon: Eye, hidden: opts.inDetail, onSelect: () => router.push(`/vehicles/sessions/${s.id}`) },
    { label: 'Approve entry…', icon: Check, hidden: s.status !== 'manual_review', onSelect: () => approveSession(s) },
    { label: 'Refuse entry…', icon: X, hidden: s.status !== 'manual_review', onSelect: () => denySession(s) },
    { label: 'Record exit', icon: LogOut, hidden: !['allowed', 'manual_approved'].includes(s.status), onSelect: () => run(() => markExit(s.id), { success: `${s.plate} exited`, description: s.bayId ? `Bay ${s.bayId} freed` : undefined }) },
    { label: 'View vehicle', icon: Car, hidden: !v, onSelect: () => router.push(`/vehicles/register/${v!.id}`) },
    { label: 'Raise incident…', icon: Flag, separatorBefore: true, onSelect: () => raiseIncidentDialog(router, { zoneId: 'zn-g-2', cameraId: 'cam-02', personId: s.occupants[0]?.personId ?? undefined }) },
  ]
}
