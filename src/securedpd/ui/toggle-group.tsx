'use client'

import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export function ToggleGroup({ value, onChange, items, className }: { value: string; onChange: (v: string) => void; items: { value: string; label: string; icon?: LucideIcon }[]; className?: string }) {
  return (
    <div className={cn('inline-flex items-center gap-0.5 rounded-lg border bg-muted/60 p-0.5', className)} role="radiogroup">
      {items.map((i) => {
        const btn = (
          <button
            key={i.value}
            role="radio"
            aria-checked={value === i.value}
            aria-label={i.label}
            onClick={() => onChange(i.value)}
            className={cn('flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground transition', value === i.value ? 'bg-card-solid text-foreground shadow-sm' : 'hover:text-foreground')}
          >
            {i.icon ? <i.icon className="size-3.5" /> : i.label}
          </button>
        )
        return i.icon ? <Tooltip key={i.value}><TooltipTrigger asChild>{btn}</TooltipTrigger><TooltipContent>{i.label}</TooltipContent></Tooltip> : btn
      })}
    </div>
  )
}
