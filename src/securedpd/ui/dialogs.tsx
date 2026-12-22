'use client'

import * as React from 'react'
import { create } from 'zustand'
import { toast } from 'sonner'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/utils'
import { ValidationError, PermissionError } from '../data/store'

// ---------------- imperative dialog stack ----------------
export type FieldType = 'text' | 'email' | 'tel' | 'number' | 'textarea' | 'select' | 'multiselect' | 'switch' | 'date' | 'time' | 'datetime-local' | 'password'
export interface Field {
  name: string
  label: string
  type?: FieldType
  required?: boolean
  placeholder?: string
  help?: string
  options?: { value: string; label: string; hint?: string }[]
  min?: number
  max?: number
  step?: number
  pattern?: RegExp
  patternMessage?: string
  colSpan?: 1 | 2
  disabled?: boolean
}

interface ConfirmOpts {
  title: string
  description?: React.ReactNode
  confirmText?: string
  destructive?: boolean
  typeToConfirm?: string
  reason?: { label?: string; placeholder?: string; required?: boolean }
  body?: React.ReactNode
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type FormValues = Record<string, any>
interface FormOpts<T extends FormValues = FormValues> {
  title: string
  description?: React.ReactNode
  fields: Field[]
  initial?: FormValues
  submitText?: string
  destructive?: boolean
  wide?: boolean
  validate?: (v: T) => string | null
  onSubmit: (values: T) => Promise<unknown> | unknown
}

type Entry =
  | { id: number; kind: 'confirm'; opts: ConfirmOpts; resolve: (v: { ok: boolean; reason: string }) => void }
  | { id: number; kind: 'form'; opts: FormOpts; resolve: (v: boolean) => void }
  | { id: number; kind: 'custom'; render: (close: () => void) => React.ReactNode; resolve: (v: boolean) => void }

const useDialogStack = create<{ stack: Entry[]; push: (e: Entry) => void; pop: (id: number) => void }>((set) => ({
  stack: [],
  push: (e) => set((s) => ({ stack: [...s.stack, e] })),
  pop: (id) => set((s) => ({ stack: s.stack.filter((x) => x.id !== id) })),
}))
let seq = 1

/** Confirmation dialog. Resolves { ok, reason }. */
export function confirmDialog(opts: ConfirmOpts) {
  return new Promise<{ ok: boolean; reason: string }>((resolve) => useDialogStack.getState().push({ id: seq++, kind: 'confirm', opts, resolve }))
}
/** Reason-required dialog (e.g. delete, suspend). Resolves the reason, or null when cancelled. */
export async function askReason(opts: Omit<ConfirmOpts, 'reason'> & { reasonLabel?: string; placeholder?: string }) {
  const r = await confirmDialog({ ...opts, reason: { label: opts.reasonLabel ?? 'Reason', placeholder: opts.placeholder ?? 'Why are you doing this? This is recorded in the audit trail.', required: true } })
  return r.ok ? r.reason : null
}
/** Generic form dialog; resolves true when submitted successfully. */
export function openForm(opts: FormOpts<FormValues>) {
  return new Promise<boolean>((resolve) => useDialogStack.getState().push({ id: seq++, kind: 'form', opts, resolve }))
}
/** Custom dialog content. */
export function openCustom(render: (close: () => void) => React.ReactNode) {
  return new Promise<boolean>((resolve) => useDialogStack.getState().push({ id: seq++, kind: 'custom', render, resolve }))
}

// ---------------- action runner with toast + undo ----------------
// While a form dialog is submitting, errors are re-thrown so the form shows them inline and stays open.
let formDepth = 0
export async function run<T>(
  fn: () => Promise<T> | T,
  opts: { success?: string | ((r: T) => string); description?: string | ((r: T) => string); undo?: (r: T) => Promise<unknown> | unknown; undoLabel?: string; error?: string; pending?: string } = {},
): Promise<T | undefined> {
  const pendingId = opts.pending ? toast.loading(opts.pending) : undefined
  try {
    const r = await fn()
    if (pendingId !== undefined) toast.dismiss(pendingId)
    if (opts.success) {
      const title = typeof opts.success === 'function' ? opts.success(r) : opts.success
      const description = typeof opts.description === 'function' ? opts.description(r) : opts.description ?? 'Recorded in the audit trail'
      toast.success(title, {
        description,
        action: opts.undo
          ? {
              label: opts.undoLabel ?? 'Undo',
              onClick: async () => {
                await opts.undo!(r)
                toast('Change undone', { description: 'The undo was also recorded in the audit trail' })
              },
            }
          : undefined,
      })
    }
    return r
  } catch (e) {
    if (pendingId !== undefined) toast.dismiss(pendingId)
    if (formDepth > 0) throw e
    const msg = e instanceof ValidationError || e instanceof PermissionError ? e.message : opts.error ?? (e as Error).message ?? 'Something went wrong'
    toast.error(e instanceof PermissionError ? 'Not allowed' : 'Could not complete the action', { description: msg })
    return undefined
  }
}

// ---------------- host ----------------
export function DialogHost() {
  const stack = useDialogStack((s) => s.stack)
  const pop = useDialogStack((s) => s.pop)
  return (
    <>
      {stack.map((e) =>
        e.kind === 'confirm' ? (
          <ConfirmView key={e.id} opts={e.opts} onClose={(v) => { e.resolve(v); pop(e.id) }} />
        ) : e.kind === 'form' ? (
          <FormView key={e.id} opts={e.opts} onClose={(v) => { e.resolve(v); pop(e.id) }} />
        ) : (
          <Dialog key={e.id} open onOpenChange={(o) => { if (!o) { e.resolve(false); pop(e.id) } }}>
            {e.render(() => { e.resolve(true); pop(e.id) })}
          </Dialog>
        ),
      )}
    </>
  )
}

function ConfirmView({ opts, onClose }: { opts: ConfirmOpts; onClose: (v: { ok: boolean; reason: string }) => void }) {
  const [typed, setTyped] = React.useState('')
  const [reason, setReason] = React.useState('')
  const needType = !!opts.typeToConfirm
  const needReason = !!opts.reason?.required
  const blocked = (needType && typed.trim() !== opts.typeToConfirm) || (needReason && !reason.trim())
  return (
    <Dialog open onOpenChange={(o) => !o && onClose({ ok: false, reason: '' })}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <div className="flex items-start gap-3">
            {opts.destructive && (
              <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-danger-bg text-danger"><AlertTriangle className="size-5" /></div>
            )}
            <div className="space-y-1.5">
              <DialogTitle>{opts.title}</DialogTitle>
              {opts.description && <DialogDescription asChild><div className="text-sm text-muted-foreground">{opts.description}</div></DialogDescription>}
            </div>
          </div>
        </DialogHeader>
        {opts.body}
        {opts.reason && (
          <div className="space-y-1.5">
            <Label htmlFor="reason">{opts.reason.label ?? 'Reason'}{opts.reason.required && <span className="text-danger"> *</span>}</Label>
            <Textarea id="reason" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder={opts.reason.placeholder} rows={3} />
          </div>
        )}
        {needType && (
          <div className="space-y-1.5">
            <Label htmlFor="typed">Type <span className="mono font-semibold text-foreground">{opts.typeToConfirm}</span> to confirm</Label>
            <Input id="typed" autoFocus={!opts.reason} value={typed} onChange={(e) => setTyped(e.target.value)} className="mono" />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose({ ok: false, reason: '' })}>Cancel</Button>
          <Button variant={opts.destructive ? 'destructive' : 'default'} disabled={blocked} onClick={() => onClose({ ok: true, reason: reason.trim() })}>
            {opts.confirmText ?? 'Confirm'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function FormView({ opts, onClose }: { opts: FormOpts; onClose: (v: boolean) => void }) {
  const [values, setValues] = React.useState<Record<string, unknown>>(() => {
    const v: Record<string, unknown> = {}
    opts.fields.forEach((f) => { v[f.name] = opts.initial?.[f.name] ?? (f.type === 'switch' ? false : f.type === 'multiselect' ? [] : '') })
    return v
  })
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const [busy, setBusy] = React.useState(false)
  const set = (k: string, v: unknown) => { setValues((s) => ({ ...s, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })) }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    opts.fields.forEach((f) => {
      const v = values[f.name]
      const empty = v === '' || v === null || v === undefined || (Array.isArray(v) && v.length === 0)
      if (f.required && empty) errs[f.name] = `${f.label} is required`
      else if (!empty && f.type === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v))) errs[f.name] = 'Enter a valid email address'
      else if (!empty && f.pattern && !f.pattern.test(String(v))) errs[f.name] = f.patternMessage ?? 'Invalid format'
      else if (!empty && f.type === 'number') {
        const n = Number(v)
        if (Number.isNaN(n)) errs[f.name] = 'Enter a number'
        else if (f.min !== undefined && n < f.min) errs[f.name] = `Minimum is ${f.min}`
        else if (f.max !== undefined && n > f.max) errs[f.name] = `Maximum is ${f.max}`
      }
    })
    if (!Object.keys(errs).length && opts.validate) {
      const m = opts.validate(values)
      if (m) errs._form = m
    }
    setErrors(errs)
    if (Object.keys(errs).length) return
    setBusy(true)
    try {
      const out: Record<string, unknown> = { ...values }
      opts.fields.forEach((f) => { if (f.type === 'number' && out[f.name] !== '') out[f.name] = Number(out[f.name]) })
      formDepth++
      try {
        await opts.onSubmit(out)
      } finally {
        formDepth--
      }
      onClose(true)
    } catch (err) {
      setErrors({ _form: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent className={cn('max-h-[90vh] overflow-y-auto', opts.wide ? 'sm:max-w-[720px]' : 'sm:max-w-[520px]')}>
        <form onSubmit={submit} className="space-y-5" noValidate>
          <DialogHeader>
            <DialogTitle>{opts.title}</DialogTitle>
            {opts.description && <DialogDescription asChild><div>{opts.description}</div></DialogDescription>}
          </DialogHeader>
          <div className={cn('grid gap-4', opts.wide && 'sm:grid-cols-2')}>
            {opts.fields.map((f) => (
              <div key={f.name} className={cn('space-y-1.5', f.colSpan === 2 && 'sm:col-span-2', f.type === 'textarea' && opts.wide && 'sm:col-span-2')}>
                {f.type !== 'switch' && (
                  <Label htmlFor={`f-${f.name}`}>{f.label}{f.required && <span className="text-danger"> *</span>}</Label>
                )}
                <FieldInput f={f} value={values[f.name]} onChange={(v) => set(f.name, v)} />
                {errors[f.name] ? <p className="text-xs text-danger">{errors[f.name]}</p> : f.help ? <p className="text-xs text-muted-foreground">{f.help}</p> : null}
              </div>
            ))}
          </div>
          {errors._form && <p className="rounded-lg bg-danger-bg px-3 py-2 text-sm text-danger">{errors._form}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onClose(false)}>Cancel</Button>
            <Button type="submit" variant={opts.destructive ? 'destructive' : 'default'} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />}{opts.submitText ?? 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function FieldInput({ f, value, onChange }: { f: Field; value: unknown; onChange: (v: unknown) => void }) {
  const id = `f-${f.name}`
  switch (f.type) {
    case 'textarea':
      return <Textarea id={id} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} rows={3} disabled={f.disabled} />
    case 'select':
      return (
        <Select value={String(value ?? '')} onValueChange={onChange} disabled={f.disabled}>
          <SelectTrigger id={id} className="w-full"><SelectValue placeholder={f.placeholder ?? 'Select…'} /></SelectTrigger>
          <SelectContent className="max-h-72">
            {f.options?.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}{o.hint && <span className="ml-2 text-xs text-muted-foreground">{o.hint}</span>}</SelectItem>)}
          </SelectContent>
        </Select>
      )
    case 'multiselect': {
      const arr = (value as string[]) ?? []
      return (
        <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border p-2 scrollbar-thin">
          {f.options?.map((o) => (
            <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-muted">
              <Checkbox checked={arr.includes(o.value)} onCheckedChange={(c) => onChange(c ? [...arr, o.value] : arr.filter((x) => x !== o.value))} />
              <span>{o.label}</span>{o.hint && <span className="ml-auto text-xs text-muted-foreground">{o.hint}</span>}
            </label>
          ))}
        </div>
      )
    }
    case 'switch':
      return (
        <label className="flex items-center justify-between gap-4 rounded-lg border px-3 py-2.5">
          <span className="text-sm font-medium">{f.label}</span>
          <Switch id={id} checked={!!value} onCheckedChange={onChange} disabled={f.disabled} />
        </label>
      )
    default:
      return <Input id={id} type={f.type ?? 'text'} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} min={f.min} max={f.max} step={f.step} disabled={f.disabled} />
  }
}
