'use client'

import * as React from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Maximize2, DoorOpen, Film, Flag, ScrollText, PowerOff, Power, RotateCw, CircleDot, VideoOff, Camera as CamIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { RowMenu, type MenuAction } from './kit'
import { useDB, db } from '../data/store'
import type { Camera } from '../data/types'
import { askReason, openForm, run, openCustom } from './dialogs'
import { setCameraEnabled, rebootCamera, setRecording } from '../services/ops'
import { newClip, raiseIncident } from '../services/incidents'
import { pulseOpen } from '../services/access'
import { timeS } from '../lib/format'
import { DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'

type Box = { x: number; y: number; w: number; h: number; label: string; tone: 'ok' | 'warn' | 'bad' | 'info' }

function seeded(id: string) {
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return () => { h = (h * 1664525 + 1013904223) >>> 0; return h / 4294967296 }
}

export function useDetections(cam: Camera): Box[] {
  const lastPlate = useDB((d) => d.vehicleSessions[0])
  const names = useDB((d) => d.presence.filter((p) => p.zoneId === cam.zoneId && p.personId).slice(0, 3).map((p) => d.employees.find((e) => e.id === p.personId)?.name ?? 'Unknown'))
  const companion = useDB((d) => d.incidents.find((i) => i.cameraId === cam.id && ['open', 'acknowledged', 'investigating'].includes(i.status)))
  const namesKey = names.join('|')
  const companionId = companion?.id ?? null
  return React.useMemo(() => {
    const names = namesKey ? namesKey.split('|') : []
    if (cam.status !== 'online' && cam.status !== 'degraded') return []
    const r = seeded(cam.id)
    if (cam.kind === 'anpr' && lastPlate) {
      const tone = lastPlate.status === 'allowed' || lastPlate.status === 'manual_approved' ? 'ok' : lastPlate.status === 'manual_review' ? 'warn' : 'bad'
      return [{ x: 34, y: 50, w: 32, h: 26, label: `${lastPlate.plate} · ${Math.round(lastPlate.plateConfidence * 100)}%`, tone }]
    }
    const boxes: Box[] = names.map((n, i) => ({ x: 14 + i * 26 + r() * 6, y: 18 + r() * 10, w: 15 + r() * 4, h: 52 + r() * 10, label: `${n.split(' ')[0]} ${n.split(' ')[1]?.[0] ?? ''}. · ${88 + Math.floor(r() * 11)}%`, tone: 'ok' as const }))
    if (companionId) boxes.push({ x: 66, y: 22, w: 15, h: 56, label: 'Unknown', tone: 'bad' })
    if (!boxes.length && cam.kind === 'cctv') boxes.push({ x: 20 + r() * 40, y: 30, w: 16, h: 48, label: `Person · ${80 + Math.floor(r() * 15)}%`, tone: 'info' })
    if (cam.status === 'degraded') boxes.push({ x: 8, y: 26, w: 18, h: 44, label: 'Low confidence 61%', tone: 'warn' })
    return boxes
  }, [cam.id, cam.kind, cam.status, lastPlate, namesKey, companionId])
}

const BOX_TONE = {
  ok: 'border-[#34f5a8] shadow-[0_0_18px_rgba(52,245,168,.45)] [&>em]:bg-[#34f5a8] [&>em]:text-[#062b1c]',
  warn: 'border-[#ffb020] shadow-[0_0_18px_rgba(255,176,32,.5)] [&>em]:bg-[#ffb020] [&>em]:text-[#3b2500]',
  bad: 'border-[#ff4d6d] shadow-[0_0_18px_rgba(255,77,109,.55)] [&>em]:bg-[#ff4d6d] [&>em]:text-white',
  info: 'border-[#7dd3fc] shadow-[0_0_18px_rgba(125,211,252,.45)] [&>em]:bg-[#7dd3fc] [&>em]:text-[#06283d]',
}

export function cameraActions(cam: Camera, router: ReturnType<typeof useRouter>, opts: { fullscreen?: () => void } = {}): MenuAction[] {
  const ap = db().accessPoints.find((a) => a.id === cam.accessPointId)
  return [
    { label: 'Open full screen', icon: Maximize2, shortcut: 'F', onSelect: () => (opts.fullscreen ? opts.fullscreen() : router.push(`/cameras/${cam.id}`)) },
    {
      label: ap?.kind === 'barrier' || ap?.kind === 'gate' ? 'Open barrier manually…' : 'Open door manually…', icon: DoorOpen, hidden: !ap,
      onSelect: async () => {
        const reason = await askReason({ title: `Open ${ap!.name}?`, description: 'The controller will release once. Manual opens are recorded with your name, IP and device.', confirmText: 'Open now', reasonLabel: 'Reason for manual open', placeholder: 'e.g. Ambulance entry, visitor with escort' })
        if (reason) run(() => pulseOpen(ap!.id, reason), { success: `${ap!.name} opened`, description: 'Released for 5 seconds · logged to the audit trail' })
      },
    },
    { label: 'Save clip as evidence', icon: Film, onSelect: () => openForm({ title: 'Save clip', description: `From ${cam.name}`, fields: [{ name: 'label', label: 'Clip label', required: true, placeholder: 'What does it show?' }, { name: 'minutes', label: 'Minutes before now', type: 'select', options: [{ value: '1', label: 'Last 1 minute' }, { value: '2', label: 'Last 2 minutes' }, { value: '5', label: 'Last 5 minutes' }, { value: '15', label: 'Last 15 minutes' }] }], initial: { minutes: '2' }, submitText: 'Save clip', onSubmit: (v) => run(() => newClip(cam.id, String(v.label), Number(v.minutes)), { success: 'Clip saved', description: 'Find it under Cameras › Clips & evidence' }) }) },
    {
      label: 'Raise incident…', icon: Flag, onSelect: () => openForm({
        title: 'Raise incident from camera', description: cam.name, fields: [
          { name: 'title', label: 'Title', required: true },
          { name: 'type', label: 'Type', type: 'select', required: true, options: ['unknown_person', 'tailgating', 'unauthorised_companion', 'restricted_zone', 'visitor_violation', 'camera_failure', 'other'].map((v) => ({ value: v, label: v.replace(/_/g, ' ') })) },
          { name: 'severity', label: 'Severity', type: 'select', required: true, options: ['critical', 'high', 'medium', 'low'].map((v) => ({ value: v, label: v })) },
          { name: 'description', label: 'What happened?', type: 'textarea' },
        ], initial: { severity: 'medium', type: 'unknown_person' }, submitText: 'Raise incident',
        onSubmit: async (v) => {
          const inc = await raiseIncident({ title: String(v.title), description: String(v.description ?? ''), type: v.type as never, severity: v.severity as never, zoneId: cam.zoneId, cameraId: cam.id, personIds: [], source: `Raised from ${cam.name}` })
          await newClip(cam.id, `${cam.name} — ${v.title}`, 2, inc.id)
          await run(() => inc, { success: `Incident #${inc.number} raised`, description: 'Clip attached as evidence' })
          router.push(`/incidents/${inc.id}`)
        },
      }),
    },
    { label: cam.recording ? 'Pause recording…' : 'Resume recording', icon: CircleDot, onSelect: async () => { if (cam.recording) { const r = await askReason({ title: 'Pause recording?', description: 'Recording gaps are visible in the audit trail.', confirmText: 'Pause', destructive: true }); if (r) run(() => setRecording(cam.id, false), { success: 'Recording paused', undo: () => setRecording(cam.id, true) }) } else run(() => setRecording(cam.id, true), { success: 'Recording resumed' }) } },
    { label: 'Reboot camera', icon: RotateCw, onSelect: () => run(() => rebootCamera(cam.id), { success: `${cam.name} rebooted`, description: 'Stream back online' }) },
    { label: 'View camera activity', icon: ScrollText, separatorBefore: true, onSelect: () => router.push(`/cameras/${cam.id}?tab=activity`) },
    cam.status === 'disabled'
      ? { label: 'Enable camera', icon: Power, onSelect: () => run(() => setCameraEnabled(cam.id, true, ''), { success: `${cam.name} enabled` }) }
      : { label: 'Disable camera…', icon: PowerOff, destructive: true, onSelect: async () => { const r = await askReason({ title: `Disable ${cam.name}?`, description: 'This creates a coverage gap. Security supervisors are notified.', confirmText: 'Disable camera', destructive: true }); if (r) run(() => setCameraEnabled(cam.id, false, r), { success: `${cam.name} disabled`, undo: () => setCameraEnabled(cam.id, true, '') }) } },
  ]
}

export function CameraTile({ cam, className, showMenu = true, onFullscreen, compact }: { cam: Camera; className?: string; showMenu?: boolean; onFullscreen?: () => void; compact?: boolean }) {
  const router = useRouter()
  const boxes = useDetections(cam)
  const [clock, setClock] = React.useState(() => new Date().toISOString())
  React.useEffect(() => { const t = setInterval(() => setClock(new Date().toISOString()), 1000); return () => clearInterval(t) }, [])
  const off = cam.status === 'offline' || cam.status === 'disabled'
  // Real video from the edge agent while it keeps arriving; the still image and simulated boxes otherwise.
  const live = !off && !!cam.liveAt && new Date(clock).getTime() - new Date(cam.liveAt).getTime() < 45_000
  const [liveFailed, setLiveFailed] = React.useState<string | null>(null) // the liveAt that failed
  const onLiveFail = React.useCallback(() => setLiveFailed(cam.liveAt ?? 'x'), [cam.liveAt])
  // A newer upload after a failure gets another try.
  const showLive = live && liveFailed !== cam.liveAt
  return (
    <div className={cn('group relative overflow-hidden rounded-xl bg-black', className)}>
      {off ? (
        <div className="flex h-full min-h-[140px] flex-col items-center justify-center gap-2 bg-[repeating-linear-gradient(45deg,#0b0f19,#0b0f19_10px,#111827_10px,#111827_20px)] text-slate-400">
          <VideoOff className="size-6" /><span className="text-xs">{cam.status === 'disabled' ? 'Camera disabled' : 'No signal'}{cam.statusReason ? ` · ${cam.statusReason}` : ''}</span>
        </div>
      ) : (
        <>
          {showLive ? <LiveVideo src={`/api/v1/media/${cam.id}/index.m3u8`} onFail={onLiveFail} /> : (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/securedpd/cams/${cam.image}.jpg`} alt={cam.name} className={cn('h-full w-full object-cover', cam.status === 'obstructed' && 'blur-md brightness-50', 'saturate-[.85] contrast-[1.05]')} />
            </>
          )}
          {showLive && <span className="absolute top-2 right-12 z-10 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white">LIVE · EDGE</span>}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-white/5 to-transparent opacity-0 group-hover:opacity-100" style={{ animation: 'scan 3.5s linear infinite' }} />
          {!showLive && boxes.map((b, i) => (
            <div key={i} className={cn('absolute rounded-md border-2 transition-all duration-700 [&>em]:absolute [&>em]:-top-[21px] [&>em]:-left-[2px] [&>em]:rounded [&>em]:px-1.5 [&>em]:py-px [&>em]:text-[10px] [&>em]:font-bold [&>em]:whitespace-nowrap [&>em]:not-italic', BOX_TONE[b.tone])} style={{ left: `${b.x}%`, top: `${b.y}%`, width: `${b.w}%`, height: `${b.h}%`, animation: `bbox-drift ${5 + i}s ease-in-out infinite` }}>
              {!compact && <em>{b.label}</em>}
            </div>
          ))}
          {cam.status === 'obstructed' && <div className="absolute inset-0 grid place-items-center text-xs font-semibold text-amber-300">Lens obstructed</div>}
        </>
      )}
      <div className="absolute top-2 left-2 flex gap-1.5">
        {cam.recording && !off && <span className="rounded-md bg-rose-500/90 px-1.5 py-0.5 text-[10px] font-bold text-white">● REC</span>}
        <Link href={`/cameras/${cam.id}`} className="max-w-[170px] truncate rounded-md border border-white/10 bg-black/50 px-1.5 py-0.5 text-[10.5px] font-semibold text-white backdrop-blur hover:bg-black/70">{cam.name}</Link>
      </div>
      {showMenu && (
        <div className="absolute top-1.5 right-1.5 opacity-80 group-hover:opacity-100">
          <RowMenu label={cam.name} actions={cameraActions(cam, router, { fullscreen: onFullscreen })} className="size-7 bg-black/50 text-white backdrop-blur hover:bg-black/70 hover:text-white" />
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 flex justify-between bg-gradient-to-t from-black/75 to-transparent px-2.5 pt-6 pb-1.5 text-[10.5px] text-white/90">
        <span className="truncate">{cam.location} · {cam.kind.toUpperCase()}</span>
        <span className="mono">{timeS(clock)}</span>
      </div>
    </div>
  )
}

export function openCameraFullscreen(cam: Camera) {
  return openCustom(() => (
    <DialogContent className="dark max-w-[min(1200px,95vw)] border-white/10 bg-[#05070d] p-3 text-white">
      <DialogHeader className="px-2 pt-1"><DialogTitle className="flex items-center gap-2"><CamIcon className="size-4" />{cam.name}</DialogTitle><DialogDescription>{cam.location} · {cam.resolution} @ {cam.fps} fps · {cam.vendor} · {cam.ip}</DialogDescription></DialogHeader>
      <CameraTile cam={cam} className="aspect-video w-full" showMenu={false} />
    </DialogContent>
  ))
}

/** Plays the camera's HLS stream (hls.js, or native HLS on Safari). Calls onFail on a fatal error. */
function LiveVideo({ src, onFail }: { src: string; onFail: () => void }) {
  const ref = React.useRef<HTMLVideoElement>(null)
  const failRef = React.useRef(onFail)
  React.useEffect(() => { failRef.current = onFail }, [onFail])
  React.useEffect(() => {
    const fail = () => failRef.current()
    const v = ref.current
    if (!v) return
    let destroy = () => {}
    if (v.canPlayType('application/vnd.apple.mpegurl')) {
      v.src = src
      v.play().catch(() => {})
      v.onerror = fail
      destroy = () => { v.removeAttribute('src'); v.load() }
    } else {
      import('hls.js').then(({ default: Hls }) => {
        if (!Hls.isSupported()) { fail(); return }
        const hls = new Hls({ liveSyncDurationCount: 2, lowLatencyMode: true })
        hls.on(Hls.Events.ERROR, (_e, data) => { if (data.fatal) { hls.destroy(); fail() } })
        hls.loadSource(src)
        hls.attachMedia(v)
        v.play().catch(() => {})
        destroy = () => hls.destroy()
      }).catch(fail)
    }
    return () => destroy()
  }, [src])
  return <video ref={ref} muted playsInline autoPlay className="h-full w-full object-cover" />
}
