'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { Play, CheckCircle2, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { SCENARIOS, runScenario } from '../../sim/engine'
import { Pill } from '../kit'

export function WalkthroughSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter()
  const [done, setDone] = React.useState<Set<string>>(new Set())
  const modules = [...new Set(SCENARIOS.map((s) => s.module))]
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-[520px]">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2"><Sparkles className="size-5 text-primary" />Guided walk-through</SheetTitle>
          <SheetDescription>Run a real scenario end to end. Each one creates live data (gate reads, faces, incidents, logins) exactly as the cameras and gates would, then takes you to the screen where you act on it.</SheetDescription>
        </SheetHeader>
        <div className="space-y-6 px-4 pb-8">
          {modules.map((m) => (
            <div key={m}>
              <div className="mb-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{m}</div>
              <div className="space-y-2.5">
                {SCENARIOS.filter((s) => s.module === m).map((s) => (
                  <div key={s.id} className="rounded-xl border bg-card p-3.5">
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 font-semibold">{s.title}{done.has(s.id) && <Pill tone="ok"><CheckCircle2 className="size-3" />Ran</Pill>}</div>
                        <p className="mt-1 text-[13px] text-muted-foreground">{s.summary}</p>
                        <ol className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                          {s.steps.map((st, i) => <li key={i} className="flex gap-2"><span className="grid size-4 shrink-0 place-items-center rounded-full bg-muted text-[10px] font-semibold">{i + 1}</span>{st}</li>)}
                        </ol>
                      </div>
                      <Button
                        size="sm"
                        onClick={async () => {
                          try {
                            const r = await runScenario(s.id)
                            setDone((d) => new Set(d).add(s.id))
                            toast.success(s.title, { description: r.message })
                            onOpenChange(false)
                            router.push(r.href)
                          } catch (e) {
                            toast.error('Scenario could not run', { description: (e as Error).message })
                          }
                        }}
                      >
                        <Play className="size-3.5" />Run
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  )
}
