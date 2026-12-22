'use client'

import * as React from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB } from '@/securedpd/data/store'
import { Empty } from '@/securedpd/ui/kit'
import { openForm, run } from '@/securedpd/ui/dialogs'
import { updateFloorPlan } from '@/securedpd/services/floorplans'
import { PlanEditor } from '@/securedpd/ui/plan/plan-editor'

export default function FloorPlanEditorPage() {
  const { id } = useParams<{ id: string }>()
  const plan = useDB((d) => d.floorPlans.find((p) => p.id === id && !p.deletedAt))
  if (!plan) return <Empty title="Floor plan not found" description="It may have been deleted." action={<Button asChild variant="outline"><Link href="/settings/floor-plans">All floor plans</Link></Button>} />
  const details = () => openForm({
    title: 'Plan details',
    fields: [{ name: 'label', label: 'Name', required: true, colSpan: 2 }, { name: 'width', label: 'Width (metres)', type: 'number', required: true, min: 5, max: 2000, step: 0.5 }, { name: 'height', label: 'Depth (metres)', type: 'number', required: true, min: 5, max: 2000, step: 0.5 }],
    initial: { label: plan.label, width: plan.width, height: plan.height },
    onSubmit: (v) => run(() => updateFloorPlan(plan.id, { label: v.label, width: Number(v.width), height: Number(v.height) }), { success: 'Plan updated' }),
  })
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" size="sm"><Link href="/settings/floor-plans"><ArrowLeft className="size-4" />Floor plans</Link></Button>
        <h2 className="text-lg font-semibold">{plan.label}</h2>
        <span className="text-xs text-muted-foreground">{plan.width} × {plan.height} m</span>
        <Button size="sm" variant="outline" className="ml-auto" onClick={details}><Pencil className="size-3.5" />Name & size</Button>
      </div>
      <PlanEditor key={plan.id} plan={plan} />
    </div>
  )
}
