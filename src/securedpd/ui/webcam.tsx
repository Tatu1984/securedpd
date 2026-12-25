'use client'

import * as React from 'react'
import { Camera, Loader2, X } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * This computer's webcam as a live camera: shows the picture and hands back one still (JPEG data URL) on capture.
 * Used for the driver camera at the gate, the door's face reader and the phone app's Face ID check.
 */
export function Webcam({ onCapture, onClose, captureLabel = 'Capture', busy = false, className, round = false, autoMs }: {
  onCapture: (dataUrl: string, blob: Blob) => void
  onClose?: () => void
  captureLabel?: string
  busy?: boolean
  className?: string
  /** A round face guide (phone Face ID). */
  round?: boolean
  /** Capture automatically after this many ms of live picture. */
  autoMs?: number
}) {
  const video = React.useRef<HTMLVideoElement>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [live, setLive] = React.useState(false)
  React.useEffect(() => {
    let stream: MediaStream | null = null
    let stopped = false
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      .then((s) => {
        if (stopped) { s.getTracks().forEach((t) => t.stop()); return }
        stream = s
        if (video.current) { video.current.srcObject = s; void video.current.play().then(() => setLive(true)).catch(() => setLive(true)) }
      })
      .catch((e) => setError(e?.name === 'NotAllowedError' ? 'Camera access was refused: allow the camera for this site in the browser.' : 'No camera available on this computer.'))
    return () => { stopped = true; stream?.getTracks().forEach((t) => t.stop()) }
  }, [])
  const capture = React.useCallback(() => {
    const v = video.current
    if (!v || !v.videoWidth) return
    const c = document.createElement('canvas')
    const scale = Math.min(1, 1280 / v.videoWidth)
    c.width = Math.round(v.videoWidth * scale); c.height = Math.round(v.videoHeight * scale)
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height)
    const dataUrl = c.toDataURL('image/jpeg', 0.9)
    c.toBlob((b) => { if (b) onCapture(dataUrl, b) }, 'image/jpeg', 0.9)
  }, [onCapture])
  React.useEffect(() => {
    if (!live || !autoMs) return
    const t = setTimeout(capture, autoMs)
    return () => clearTimeout(t)
  }, [live, autoMs, capture])
  return (
    <div className={cn('relative overflow-hidden bg-black', className)}>
      {/* mirrored like a selfie; the captured still is not mirrored */}
      <video ref={video} playsInline muted className="h-full w-full -scale-x-100 object-cover" />
      {round && <div className="pointer-events-none absolute inset-0 grid place-items-center"><div className="aspect-[3/4] w-[62%] rounded-[50%] border-4 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" /></div>}
      {!live && !error && <div className="absolute inset-0 grid place-items-center text-sm text-white/80"><Loader2 className="size-6 animate-spin" /></div>}
      {error && <div className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-white">{error}</div>}
      <span className="absolute top-2 left-2 flex items-center gap-1.5 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white"><span className={cn('size-2 rounded-full', live ? 'animate-pulse bg-red-500' : 'bg-slate-500')} />{live ? 'LIVE · webcam' : 'webcam'}</span>
      {onClose && <button onClick={onClose} aria-label="Close camera" className="absolute top-2 right-2 grid size-8 place-items-center rounded-md border border-white/20 bg-black/60 text-white hover:bg-black/80"><X className="size-4" /></button>}
      {!autoMs && (
        <div className="absolute inset-x-0 bottom-3 flex justify-center">
          <button disabled={!live || busy} onClick={capture} className="flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black shadow-lg disabled:opacity-50">{busy ? <Loader2 className="size-4 animate-spin" /> : <Camera className="size-4" />}{captureLabel}</button>
        </div>
      )}
    </div>
  )
}
