'use client'

import * as React from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowLeft, ArrowRight, Check, Camera, RefreshCw, ScanFace, ShieldCheck, Smartphone, X, Loader2, VideoOff, Trash2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { db, useDB, useStore } from '@/securedpd/data/store'
import { Glass, Pill, Meter, KV, Avatar } from '@/securedpd/ui/kit'
import { FieldInput } from '@/securedpd/ui/dialogs'
import { personFields } from '@/securedpd/ui/people-actions'
import { createEmployee, enrolBiometrics, issueBindingCode, type Capture } from '@/securedpd/services/people'
import { cn } from '@/lib/utils'

const STEPS = ['Identity', 'Organisation', 'Consent', 'Face capture', 'Device & review'] as const

type Shot = Capture & { img: string | null; mirrored?: boolean; pose: string; ok: boolean; reason: string; captureId?: string | null }

export default function NewPersonPage() {
  const router = useRouter()
  const sp = useSearchParams()
  const enrolId = sp.get('enrol')
  const existing = useDB((d) => d.employees.find((e) => e.id === enrolId))
  const thresholds = useDB((d) => d.settings.thresholds)
  const [step, setStep] = React.useState(enrolId ? 2 : 0)
  const fields = React.useMemo(() => personFields(), [])
  const [v, setV] = React.useState<Record<string, unknown>>({ role: 'employee', clearance: 'general', managerId: '' })
  const [errs, setErrs] = React.useState<Record<string, string>>({})
  const [consent, setConsent] = React.useState({ notice: false, purpose: false, retention: false })
  const [shots, setShots] = React.useState<Shot[]>([])
  const [code, setCode] = React.useState<{ code: string; expiresAt: string } | null>(null)
  const [createdId, setCreatedId] = React.useState<string | null>(enrolId)
  const [busy, setBusy] = React.useState(false)

  const stepFields = step === 0 ? fields.slice(0, 4) : fields.slice(4)
  const validate = () => {
    const e: Record<string, string> = {}
    stepFields.forEach((f) => {
      const val = v[f.name]
      if (f.required && (val === '' || val === undefined)) e[f.name] = `${f.label} is required`
      else if (val && f.type === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(val))) e[f.name] = 'Enter a valid email'
      else if (val && f.pattern && !f.pattern.test(String(val))) e[f.name] = f.patternMessage ?? 'Invalid'
    })
    if (step === 0) {
      const d = db()
      if (d.employees.some((x) => !x.deletedAt && x.empId.toLowerCase() === String(v.empId ?? '').toLowerCase())) e.empId = 'This employee ID already exists'
      if (d.employees.some((x) => !x.deletedAt && x.email.toLowerCase() === String(v.email ?? '').toLowerCase())) e.email = 'Email already in use'
    }
    setErrs(e)
    return !Object.keys(e).length
  }
  const passed = shots.filter((s) => s.ok).length
  const allConsent = consent.notice && consent.purpose && consent.retention
  const name = existing?.name ?? String(v.name ?? 'New person')

  const next = async () => {
    if (step <= 1 && !validate()) return
    if (step === 2 && !allConsent) { toast.error('Record all three consent confirmations'); return }
    if (step === 3) {
      if (passed < 3) { toast.error(`${passed} of 3 required captures passed`, { description: 'Retake the failed ones in better light, facing the camera' }); return }
      setBusy(true)
      try {
        let id = createdId
        if (!id) {
          const emp = await createEmployee({ name: String(v.name), empId: String(v.empId), email: String(v.email), phone: String(v.phone), departmentId: String(v.departmentId), designation: String(v.designation), managerId: (v.managerId as string) || null, role: v.role as never, clearance: v.clearance as never })
          id = emp.id
          setCreatedId(id)
        }
        const real = shots.filter((s) => s.ok && s.captureId)
        if (real.length) {
          // Real enrolment: the server turns the analysed captures into encrypted templates.
          const r = await fetch('/api/v1/biometrics/enrol', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ employeeId: id, captureIds: real.map((s) => s.captureId), consent: true }) })
          const body = await r.json().catch(() => ({}))
          if (!r.ok) throw new Error(body.error ?? 'Enrolment failed')
          await useStore.getState().refresh()
        } else {
          await enrolBiometrics(id, shots.filter((s) => s.ok), true)
        }
        setCode(await issueBindingCode(id))
        toast.success(existing ? 'Biometrics re-enrolled' : `${name} created and enrolled`, { description: `${passed} face references stored · consent recorded` })
      } catch (e) {
        toast.error('Enrolment failed', { description: (e as Error).message })
        setBusy(false)
        return
      }
      setBusy(false)
    }
    setStep((s) => Math.min(STEPS.length - 1, s + 1))
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <Link href={existing ? `/people/${existing.id}` : '/people'} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" />{existing ? existing.name : 'People'}</Link>
      <div>
        <h1 className="text-[26px] font-semibold tracking-[-0.025em]">{existing ? `Re-enrol ${existing.name}` : 'Add a person'}</h1>
        <p className="text-sm text-muted-foreground">Create the digital identity, record consent, capture face references and bind the phone.</p>
      </div>
      <div className="flex gap-2">
        {STEPS.map((s, i) => (
          <div key={s} className="flex-1">
            <div className={cn('h-1.5 rounded-full transition', i <= step ? 'bg-primary' : 'bg-muted')} />
            <div className={cn('mt-1.5 text-xs font-medium', i === step ? 'text-foreground' : 'text-muted-foreground')}>{i + 1}. {s}</div>
          </div>
        ))}
      </div>

      <Glass className="p-6">
        {(step === 0 || step === 1) && (
          <div className="grid gap-4 sm:grid-cols-2">
            {stepFields.map((f) => (
              <div key={f.name} className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor={`f-${f.name}`}>{f.label}{f.required && <span className="text-danger"> *</span>}</label>
                <FieldInput f={f} value={v[f.name]} onChange={(x) => { setV((s) => ({ ...s, [f.name]: x })); setErrs((e) => ({ ...e, [f.name]: '' })) }} />
                {errs[f.name] && <p className="text-xs text-danger">{errs[f.name]}</p>}
              </div>
            ))}
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <div className="flex items-center gap-3"><ShieldCheck className="size-5 text-primary" /><h2 className="text-lg font-semibold">Biometric consent — {name}</h2></div>
            <div className="rounded-xl border bg-muted/40 p-4 text-sm leading-relaxed text-muted-foreground">
              <p><b className="text-foreground">Notice under the Digital Personal Data Protection Act, 2023.</b> HQ Campus processes facial images and derived templates only to verify identity at controlled entrances, vehicle gates and restricted zones, and to account for people during emergencies.</p>
              <p className="mt-2">Templates are encrypted, never shared outside the institution, and deleted 30 days after employment ends or on request to the Data Protection Officer (dpo@hqcampus.in). Washrooms and private areas are never tracked by name.</p>
            </div>
            {([['notice', 'The person has read the notice above (shown on screen or as a printed copy).'], ['purpose', 'They agree to face verification for access, vehicle entry and emergency accounting.'], ['retention', 'They understand the retention period and how to withdraw consent.']] as const).map(([k, t]) => (
              <label key={k} className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 hover:bg-muted/50">
                <Checkbox checked={consent[k]} onCheckedChange={(c) => setConsent((s) => ({ ...s, [k]: !!c }))} className="mt-0.5" />
                <span className="text-sm">{t}</span>
              </label>
            ))}
          </div>
        )}

        {step === 3 && <FaceCapture name={name} shots={shots} setShots={setShots} thresholds={thresholds} />}

        {step === 4 && (
          <div className="grid gap-6 md:grid-cols-2">
            <div>
              <div className="flex items-center gap-3"><Avatar name={name} size={48} /><div><div className="font-semibold">{name}</div><div className="text-sm text-muted-foreground">{passed} face references · consent recorded</div></div></div>
              <div className="mt-4"><KV cols={1} items={existing ? [['Employee ID', existing.empId], ['Designation', existing.designation]] : [['Employee ID', String(v.empId)], ['Email', String(v.email)], ['Department', db().departments.find((d) => d.id === v.departmentId)?.name], ['Designation', String(v.designation)]]} /></div>
            </div>
            <div className="rounded-2xl border bg-muted/40 p-5 text-center">
              <Smartphone className="mx-auto size-8 text-primary" />
              <div className="mt-2 font-semibold">Bind the phone</div>
              <p className="mt-1 text-sm text-muted-foreground">Enter this one-time code in the SecuredPD app on the institution-issued phone.</p>
              <div className="mono mt-4 text-4xl font-semibold tracking-[0.3em]">{code?.code ?? '······'}</div>
              <div className="mt-1 text-xs text-muted-foreground">Expires in 15 minutes · single use</div>
              <div className="mt-4 flex justify-center gap-2">
                <Button variant="outline" size="sm" onClick={async () => { if (createdId) { setCode(await issueBindingCode(createdId)); toast.success('New code issued', { description: 'The previous code no longer works' }) } }}><RefreshCw className="size-4" />New code</Button>
                <Button variant="outline" size="sm" onClick={() => toast.success('Code sent by SMS', { description: existing?.phone ?? String(v.phone) })}>Send by SMS</Button>
              </div>
            </div>
          </div>
        )}

        <div className="mt-6 flex items-center justify-between border-t pt-4">
          <Button variant="ghost" disabled={step === 0 || (step === 2 && !!enrolId) || step === 4} onClick={() => setStep((s) => s - 1)}><ArrowLeft className="size-4" />Back</Button>
          {step < 4 ? (
            <Button onClick={next} disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" />}{step === 3 ? (existing ? 'Save biometrics' : 'Create & enrol') : 'Continue'}<ArrowRight className="size-4" /></Button>
          ) : (
            <Button onClick={() => router.push(`/people/${createdId}`)}><Check className="size-4" />Finish — open profile</Button>
          )}
        </div>
      </Glass>
    </div>
  )
}

function FaceCapture({ name, shots, setShots, thresholds }: { name: string; shots: Shot[]; setShots: React.Dispatch<React.SetStateAction<Shot[]>>; thresholds: { quality: number; liveness: number; faceMatch: number } }) {
  const video = React.useRef<HTMLVideoElement>(null)
  const [cam, setCam] = React.useState<'off' | 'starting' | 'on' | 'denied'>('off')
  const [capturing, setCapturing] = React.useState(false)
  const poses = ['Front', 'Slight left', 'Slight right', 'Chin up', 'Chin down']
  const stream = React.useRef<MediaStream | null>(null)

  React.useEffect(() => () => { stream.current?.getTracks().forEach((t) => t.stop()) }, [])

  const start = async () => {
    setCam('starting')
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } })
      stream.current = s
      if (video.current) { video.current.srcObject = s; await video.current.play() }
      setCam('on')
    } catch {
      setCam('denied')
      toast('Camera not available', { description: 'Using the simulated capture station instead' })
    }
  }

  // The full image goes to SecuredPD, which asks the face service; only scores come back.
  const analyse = async (full: string, thumb: string, mirrored: boolean) => {
    const r = await fetch('/api/v1/biometrics/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: full }) })
    const body = await r.json()
    if (!r.ok) throw new Error(body.error ?? 'Analysis failed')
    setShots((s) => [...s, { img: thumb, mirrored, pose: poses[s.length % poses.length], quality: body.quality, liveness: body.liveness, ok: body.ok, reason: body.reason, captureId: body.captureId }])
  }

  // POC: enrol from photo files instead of the camera (each file is one capture).
  const fileInput = React.useRef<HTMLInputElement>(null)
  const uploadPhotos = async (files: FileList | null) => {
    if (!files?.length) return
    setCapturing(true)
    for (const file of Array.from(files).slice(0, 8)) {
      try {
        const bmp = await createImageBitmap(file)
        const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height))
        const full = document.createElement('canvas')
        full.width = Math.round(bmp.width * scale); full.height = Math.round(bmp.height * scale)
        full.getContext('2d')!.drawImage(bmp, 0, 0, full.width, full.height)
        const thumb = document.createElement('canvas')
        const ts = 180 / Math.max(bmp.width, bmp.height)
        thumb.width = Math.round(bmp.width * ts); thumb.height = Math.round(bmp.height * ts)
        thumb.getContext('2d')!.drawImage(bmp, 0, 0, thumb.width, thumb.height)
        await analyse(full.toDataURL('image/jpeg', 0.92), thumb.toDataURL('image/jpeg', 0.7), false)
      } catch (e) {
        toast.error(`Could not analyse ${file.name}`, { description: (e as Error).message })
      }
    }
    setCapturing(false)
    if (fileInput.current) fileInput.current.value = ''
  }

  const simulationAvailable = useStore((st) => st.simulationAvailable)
  const capture = async () => {
    setCapturing(true)
    if (cam === 'on' && video.current) {
      // Real capture from the camera.
      const v = video.current
      const full = document.createElement('canvas')
      full.width = v.videoWidth || 640; full.height = v.videoHeight || 480
      full.getContext('2d')!.drawImage(v, 0, 0, full.width, full.height)
      const thumb = document.createElement('canvas')
      thumb.width = 240; thumb.height = 180
      thumb.getContext('2d')!.drawImage(v, 0, 0, 240, 180)
      try {
        await analyse(full.toDataURL('image/jpeg', 0.92), thumb.toDataURL('image/jpeg', 0.7), true)
      } catch (e) {
        toast.error('Could not analyse the photo', { description: (e as Error).message })
      } finally {
        setCapturing(false)
      }
      return
    }
    if (!simulationAvailable) {
      setCapturing(false)
      toast.error('A camera is needed to enrol', { description: 'Simulated captures are turned off on this server' })
      return
    }
    // Demo capture station (no camera): simulated scores, and no face template is created.
    setTimeout(() => {
      const roll = Math.random()
      const quality = roll < 0.18 ? 0.35 + Math.random() * 0.2 : 0.72 + Math.random() * 0.26
      const liveness = roll > 0.92 ? 0.4 + Math.random() * 0.2 : 0.78 + Math.random() * 0.2
      const ok = quality >= thresholds.quality && liveness >= thresholds.liveness
      const reason = ok ? 'Passed (simulated)' : quality < thresholds.quality ? 'Low light / blur' : 'Liveness check failed (possible photo or screen)'
      setShots((s) => [...s, { img: null, pose: poses[s.length % poses.length], quality, liveness, match: 0.1 + Math.random() * 0.2, ok, reason, captureId: null }])
      setCapturing(false)
    }, 700)
  }

  return (
    <div className="grid gap-5 md:grid-cols-[1.1fr_1fr]">
      <div>
        <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-black">
          <video ref={video} muted playsInline className={cn('h-full w-full -scale-x-100 object-cover', cam !== 'on' && 'hidden')} />
          {cam !== 'on' && (
            <div className="absolute inset-0 grid place-items-center bg-gradient-to-br from-slate-900 to-slate-800 text-slate-300">
              <div className="text-center">
                {cam === 'denied' ? <VideoOff className="mx-auto size-8" /> : <ScanFace className="mx-auto size-10" />}
                <div className="mt-2 text-sm">{cam === 'denied' ? 'Simulated capture station' : 'Capture station'}</div>
                {cam === 'off' && <Button size="sm" className="mt-3" onClick={start}><Camera className="size-4" />Use this computer’s camera</Button>}
                {cam === 'starting' && <Loader2 className="mx-auto mt-3 size-5 animate-spin" />}
              </div>
            </div>
          )}
          <div className="pointer-events-none absolute inset-[18%_26%] rounded-[45%] border-2 border-dashed border-white/60" />
          <div className="absolute top-3 left-3 rounded-md bg-black/50 px-2 py-1 text-xs text-white">Pose: {poses[shots.length % poses.length]}</div>
          {capturing && <div className="absolute inset-0 animate-pulse bg-white/30" />}
        </div>
        <div className="mt-3 flex gap-2">
          <Button onClick={capture} disabled={capturing || shots.length >= 8}>{capturing ? <Loader2 className="size-4 animate-spin" /> : <Camera className="size-4" />}Capture</Button>
          <Button variant="outline" onClick={() => fileInput.current?.click()} disabled={capturing || shots.length >= 8}><Upload className="size-4" />Upload photos</Button>
          <input ref={fileInput} type="file" accept="image/*" multiple className="hidden" onChange={(e) => uploadPhotos(e.target.files)} />
          <Button variant="outline" onClick={() => setShots([])} disabled={!shots.length}><RefreshCw className="size-4" />Start over</Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Capture or upload at least 3 photos that pass quality (≥ {Math.round(thresholds.quality * 100)}%) and liveness (≥ {Math.round(thresholds.liveness * 100)}%). A duplicate check runs against all enrolled identities.</p>
      </div>
      <div>
        <div className="mb-2 flex items-center justify-between"><div className="font-semibold">Captures for {name}</div><Pill tone={shots.filter((s) => s.ok).length >= 3 ? 'ok' : 'warn'}>{shots.filter((s) => s.ok).length} / 3 passed</Pill></div>
        {shots.length === 0 && <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">No captures yet</div>}
        <div className="space-y-2">
          {shots.map((s, i) => (
            <div key={i} className={cn('flex items-center gap-3 rounded-xl border p-2.5', !s.ok && 'border-danger/40 bg-danger-bg/40')}>
              <div className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {s.img ? <img src={s.img} alt="" className={cn('h-full w-full object-cover', s.mirrored !== false && '-scale-x-100')} /> : <Avatar name={name} size={40} />}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2 text-sm font-medium">{s.pose}{s.ok ? <Pill tone="ok"><Check className="size-3" />passed</Pill> : <Pill tone="danger"><X className="size-3" />{s.reason}</Pill>}</div>
                <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
                  <div>Quality {Math.round(s.quality * 100)}%<Meter value={s.quality} tone={s.quality >= thresholds.quality ? 'ok' : 'danger'} /></div>
                  <div>Liveness {Math.round(s.liveness * 100)}%<Meter value={s.liveness} tone={s.liveness >= thresholds.liveness ? 'ok' : 'danger'} /></div>
                </div>
              </div>
              <Button size="icon" variant="ghost" className="size-8" aria-label="Remove capture" onClick={() => setShots((all) => all.filter((_, k) => k !== i))}><Trash2 className="size-4" /></Button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
