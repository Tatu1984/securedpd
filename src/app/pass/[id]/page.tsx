'use client'

import * as React from 'react'
import { Suspense } from 'react'
import { useParams, useSearchParams } from 'next/navigation'
import { MapPin, Clock, UserRound, ShieldCheck, ShieldX } from 'lucide-react'
import { QR } from '@/securedpd/ui/visitor-actions'
import { passStatus } from '@/securedpd/services/ops'
import { Splash } from '@/securedpd/ui/shell/console-shell'
import { Brand } from '@/securedpd/ui/shell/sidebar'

export default function PassPage() {
  return <Suspense fallback={<Splash />}><PassInner /></Suspense>
}

type PassData = { visit: import('@/securedpd/data/types').Visit; visitor: { name?: string; company?: string }; host?: string; zones: (string | undefined)[] }

function PassInner() {
  const { id } = useParams<{ id: string }>()
  const code = useSearchParams().get('c')
  const [data, setData] = React.useState<PassData | null | undefined>(undefined)
  React.useEffect(() => { fetch(`/api/v1/pass/${id}?c=${encodeURIComponent(code ?? '')}`).then((r) => (r.ok ? r.json() : null)).then(setData, () => setData(null)) }, [id, code])
  if (data === undefined) return <Splash />
  const v = data?.visit
  const ps = v ? passStatus(v) : { valid: false, label: 'Pass not found' }
  return (
    <div className="min-h-screen bg-gradient-to-b from-[#fff4ec] to-[#f6f5f2] px-4 py-8">
      <div className="mx-auto max-w-sm">
        <Brand />
        <div className="glass mt-2 overflow-hidden rounded-3xl">
          <div className="brand-gradient px-6 py-5 text-white">
            <div className="text-xs tracking-wider uppercase opacity-80">Visitor pass · HQ Campus</div>
            <div className="mt-1 text-2xl font-semibold">{v ? data!.visitor.name : 'Invalid pass'}</div>
            {v && <div className="text-sm opacity-90">{data!.visitor.company}</div>}
          </div>
          {v ? (
            <div className="flex flex-col items-center gap-4 p-6">
              <QR value={`${location.origin}/pass/${v.id}?c=${v.passCode}`} size={200} />
              <div className="mono text-lg font-semibold tracking-widest">{v.passCode}</div>
              <div className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold ${ps.valid ? 'bg-ok-bg text-ok' : 'bg-danger-bg text-danger'}`}>{ps.valid ? <ShieldCheck className="size-4" /> : <ShieldX className="size-4" />}{ps.label}</div>
              <div className="w-full space-y-2 text-sm">
                <div className="flex items-center gap-2"><Clock className="size-4 text-muted-foreground" />{v.date} · {v.start}–{v.end}</div>
                <div className="flex items-center gap-2"><UserRound className="size-4 text-muted-foreground" />Host: {data!.host}</div>
                <div className="flex items-start gap-2"><MapPin className="mt-0.5 size-4 text-muted-foreground" />{data!.zones.join(', ')}</div>
              </div>
              <p className="text-center text-xs text-muted-foreground">Show this QR at the gate. Cameras will also recognise you if you consented to face verification. Stay within the listed areas.</p>
            </div>
          ) : (
            <div className="p-6 text-center text-sm text-muted-foreground">This link is not a valid visitor pass. Please contact reception.</div>
          )}
        </div>
      </div>
    </div>
  )
}
