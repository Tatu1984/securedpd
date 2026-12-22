'use client'

// Floor-plan editor: upload the client's drawing, scale it, and trace rooms, doors and cameras over it.
import * as React from 'react'
import { toast } from 'sonner'
import {
  MousePointer2, Hand, Square, Pentagon, Ruler, Move, Undo2, Redo2, Maximize2, Upload, Trash2, Check, DoorOpen, Video, Magnet, ImageOff, Plus, Building, CircleDashed,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Slider } from '@/components/ui/slider'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useDB } from '../../data/store'
import type { AccessPoint, Camera, FloorPlan, PlanFeature, Pt, Zone } from '../../data/types'
import { area, bbox, centroid, dist, headingTo, pointsAttr, rect, round } from '../../data/geometry'
import { defaultCamera, defaultDoor } from '../../data/floorplans'
import { saveFloorLayout, updateFloorPlan, type LayoutDraft } from '../../services/floorplans'
import { openForm, run } from '../dialogs'
import { Pill } from '../kit'
import { usePanZoom } from './use-pan-zoom'
import { CameraMarks, DoorMarks, FeatureLabels, PlanBase, PlanDefs, ZONE_TONE, mix } from './plan-layers'

type Tool = 'select' | 'pan' | 'rect' | 'poly' | 'calibrate' | 'drawing'
type Sel = { t: 'zone'; id: string } | { t: 'feature'; id: string } | { t: 'outline' } | { t: 'ap'; id: string } | { t: 'cam'; id: string } | null
/** What the next rectangle / outline drawn becomes. */
type Target = { t: 'zone'; id: string } | { t: 'feature'; kind: PlanFeature['kind'] } | { t: 'outline' }
type Place = { t: 'ap'; id: string } | { t: 'cam'; id: string } | null
type Drag =
  | { k: 'pan'; x: number; y: number }
  | { k: 'rect'; a: Pt; b: Pt }
  | { k: 'vertex'; sel: Sel; i: number; orig: LayoutDraft; changed?: boolean }
  | { k: 'move'; sel: Sel; from: Pt; orig: LayoutDraft; changed?: boolean }
  | { k: 'drawing'; from: Pt; orig: LayoutDraft; changed?: boolean }

const FEATURE_KINDS: { kind: PlanFeature['kind']; label: string }[] = [
  { kind: 'corridor', label: 'Corridor' }, { kind: 'room', label: 'Room (not a zone)' }, { kind: 'lift', label: 'Lifts' }, { kind: 'stairs', label: 'Stairs' },
  { kind: 'washroom', label: 'Washrooms' }, { kind: 'entrance', label: 'Entrance' }, { kind: 'parking', label: 'Parking bays' }, { kind: 'road', label: 'Road / aisle' },
  { kind: 'green', label: 'Green area' }, { kind: 'building', label: 'Building' }, { kind: 'void', label: 'Void / no access' },
]
const KIND_LABEL = Object.fromEntries(FEATURE_KINDS.map((k) => [k.kind, k.label])) as Record<PlanFeature['kind'], string>

/** Equal drafts, without serialising the drawing (it can be megabytes). */
function same(a: LayoutDraft, b: LayoutDraft) {
  if (a === b) return true
  const strip = (d: LayoutDraft) => JSON.stringify({ ...d, backdrop: d.backdrop ? { ...d.backdrop, src: d.backdrop.src.length } : null })
  return (a.backdrop?.src ?? null) === (b.backdrop?.src ?? null) && strip(a) === strip(b)
}

function draftFrom(plan: FloorPlan, zones: Zone[], doors: AccessPoint[], cams: Camera[]): LayoutDraft {
  return {
    outline: plan.outline,
    features: plan.features,
    backdrop: plan.backdrop,
    zones: Object.fromEntries(zones.map((z) => [z.id, z.shape ?? null])),
    accessPoints: Object.fromEntries(doors.map((a) => [a.id, a.pos ?? null])),
    cameras: Object.fromEntries(cams.map((c) => [c.id, c.pos ? { pos: c.pos, heading: c.heading ?? 0 } : null])),
  }
}

/** Reads an image file, shrinking very large drawings so they fit the 3 MB limit. */
async function readDrawing(file: File): Promise<{ src: string; w: number; h: number }> {
  const raw: string = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('Could not read the file')); r.readAsDataURL(file) })
  const img = new Image()
  await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('That file is not an image the browser can open')); img.src = raw })
  const iw = img.naturalWidth || 1000, ih = img.naturalHeight || 700
  if (file.type === 'image/svg+xml' && raw.length < 3_800_000) return { src: raw, w: iw, h: ih }
  const max = 3200
  const k = Math.min(1, max / Math.max(iw, ih))
  const c = document.createElement('canvas')
  c.width = Math.round(iw * k); c.height = Math.round(ih * k)
  const g = c.getContext('2d')!
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height)
  g.drawImage(img, 0, 0, c.width, c.height)
  let src = c.toDataURL('image/png')
  for (const q of [0.9, 0.8, 0.65, 0.5]) { if (src.length < 3_800_000) break; src = c.toDataURL('image/jpeg', q) }
  if (src.length >= 3_800_000) throw new Error('The drawing is still too large — export it at a lower resolution')
  return { src, w: c.width, h: c.height }
}

export function PlanEditor({ plan }: { plan: FloorPlan }) {
  const zones = useDB((d) => d.zones.filter((z) => !z.deletedAt && z.building === plan.building && z.floor === plan.floor))
  const zoneIds = React.useMemo(() => new Set(zones.map((z) => z.id)), [zones])
  const doors = useDB((d) => d.accessPoints.filter((a) => !a.deletedAt && zoneIds.has(a.zoneId)))
  const cams = useDB((d) => d.cameras.filter((c) => !c.deletedAt && !!c.zoneId && zoneIds.has(c.zoneId)))

  const [draft, setDraft] = React.useState<LayoutDraft>(() => draftFrom(plan, zones, doors, cams))
  const [past, setPast] = React.useState<LayoutDraft[]>([])
  const [future, setFuture] = React.useState<LayoutDraft[]>([])
  const [saved, setSaved] = React.useState<LayoutDraft>(draft)
  const [tool, setTool] = React.useState<Tool>('select')
  const [target, setTarget] = React.useState<Target | null>(null)
  const [place, setPlace] = React.useState<Place>(null)
  const [sel, setSel] = React.useState<Sel>(null)
  const [poly, setPoly] = React.useState<Pt[]>([])
  const [cal, setCal] = React.useState<Pt[]>([])
  const [hover, setHover] = React.useState<Pt | null>(null)
  const [snap, setSnap] = React.useState(true)
  const [showDrawing, setShowDrawing] = React.useState(true)
  const [saving, setSaving] = React.useState(false)
  const drag = React.useRef<Drag | null>(null)
  const [rectPreview, setRectPreview] = React.useState<{ a: Pt; b: Pt } | null>(null)
  const [panning, setPanning] = React.useState(false)
  const spaceDown = React.useRef(false)
  const fileRef = React.useRef<HTMLInputElement>(null)
  const { svgRef, view, toPlan, panBy, fit, mpp } = usePanZoom({ width: plan.width, height: plan.height }, 3)

  // New items on this floor (a zone added elsewhere) join the draft unplaced.
  const ids = `${zones.map((z) => z.id).join()}|${doors.map((a) => a.id).join()}|${cams.map((c) => c.id).join()}`
  const [prevIds, setPrevIds] = React.useState(ids)
  if (ids !== prevIds) {
    setPrevIds(ids)
    const add = (d: LayoutDraft): LayoutDraft => ({
      ...d,
      zones: { ...Object.fromEntries(zones.map((z) => [z.id, z.shape ?? null])), ...pick(d.zones, zones.map((z) => z.id)) },
      accessPoints: { ...Object.fromEntries(doors.map((a) => [a.id, a.pos ?? null])), ...pick(d.accessPoints, doors.map((a) => a.id)) },
      cameras: { ...Object.fromEntries(cams.map((c) => [c.id, c.pos ? { pos: c.pos, heading: c.heading ?? 0 } : null])), ...pick(d.cameras, cams.map((c) => c.id)) },
    })
    setDraft(add); setSaved(add)
  }

  const dirty = React.useMemo(() => !same(draft, saved), [draft, saved])
  React.useEffect(() => {
    if (!dirty) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [dirty])

  const commit = React.useCallback((next: LayoutDraft | ((d: LayoutDraft) => LayoutDraft), from?: LayoutDraft) => {
    setDraft((cur) => {
      const n = typeof next === 'function' ? next(cur) : next
      setPast((p) => [...p.slice(-60), from ?? cur])
      setFuture([])
      return n
    })
  }, [])
  const undo = () => { if (!past.length) return; setFuture((f) => [draft, ...f]); setDraft(past[past.length - 1]); setPast((p) => p.slice(0, -1)) }
  const redo = () => { if (!future.length) return; setPast((p) => [...p, draft]); setDraft(future[0]); setFuture((f) => f.slice(1)) }

  // ---------- snapping ----------
  const vertices = React.useMemo(() => {
    const out: Pt[] = [...draft.outline]
    for (const s of Object.values(draft.zones)) if (s) out.push(...s)
    for (const f of draft.features) out.push(...f.points)
    return out
  }, [draft])
  const snapPt = React.useCallback((p: Pt, skip?: Pt[]): Pt => {
    if (!snap) return [round(p[0]), round(p[1])]
    const reach = 9 * mpp
    let best: Pt | null = null, bd = reach
    for (const v of vertices) { if (skip?.includes(v)) continue; const d = dist(p, v); if (d < bd) { bd = d; best = v } }
    if (best) return [best[0], best[1]]
    return [round(p[0], 0.5), round(p[1], 0.5)]
  }, [snap, vertices, mpp])

  // ---------- shape access ----------
  const shapeOf = (s: Sel, d = draft): Pt[] | null => {
    if (!s) return null
    if (s.t === 'zone') return d.zones[s.id] ?? null
    if (s.t === 'feature') return d.features.find((f) => f.id === s.id)?.points ?? null
    if (s.t === 'outline') return d.outline
    return null
  }
  const withShape = (d: LayoutDraft, s: Sel, pts: Pt[]): LayoutDraft => {
    if (!s) return d
    if (s.t === 'zone') return { ...d, zones: { ...d.zones, [s.id]: pts } }
    if (s.t === 'feature') return { ...d, features: d.features.map((f) => (f.id === s.id ? { ...f, points: pts } : f)) }
    if (s.t === 'outline') return { ...d, outline: pts }
    return d
  }

  const finishShape = (pts: Pt[]) => {
    if (pts.length < 3 || area(pts) < 0.5) { toast.error('That shape is too small'); return }
    const t = target ?? { t: 'feature', kind: 'room' as const }
    if (t.t === 'zone') { commit((d) => ({ ...d, zones: { ...d.zones, [t.id]: pts } })); setSel({ t: 'zone', id: t.id }) }
    else if (t.t === 'outline') { commit((d) => ({ ...d, outline: pts })); setSel({ t: 'outline' }) }
    else {
      const taken = new Set(draft.features.map((f) => f.id))
      let n = draft.features.length + 1
      while (taken.has(`ft-u${n}`)) n++
      const id = `ft-u${n}`
      commit((d) => ({ ...d, features: [...d.features, { id, kind: t.kind, points: pts, label: KIND_LABEL[t.kind].replace(/ \(.*\)$/, '') }] }))
      setSel({ t: 'feature', id })
    }
    setTarget(null); setPoly([]); setTool('select')
  }

  const placeAt = (p: Pt) => {
    if (!place) return
    if (place.t === 'ap') {
      commit((d) => ({ ...d, accessPoints: { ...d.accessPoints, [place.id]: p } }))
      setSel({ t: 'ap', id: place.id })
    } else {
      const cam = cams.find((c) => c.id === place.id)
      const zs = cam?.zoneId ? draft.zones[cam.zoneId] : null
      commit((d) => ({ ...d, cameras: { ...d.cameras, [place.id]: { pos: p, heading: zs ? headingTo(p, centroid(zs)) : 0 } } }))
      setSel({ t: 'cam', id: place.id })
    }
    setPlace(null)
  }

  const finishCalibration = (a: Pt, b: Pt) => {
    const bd = draft.backdrop
    setCal([])
    if (!bd) return
    const measured = dist(a, b)
    openForm({
      title: 'Set the drawing’s scale',
      description: `You marked two points ${measured.toFixed(2)} m apart at the current scale. Enter the real distance between them (from the drawing’s dimensions).`,
      fields: [{ name: 'm', label: 'Real distance (metres)', type: 'number', required: true, min: 0.1, step: 0.01 }],
      initial: { m: Number(measured.toFixed(2)) },
      submitText: 'Rescale drawing',
      onSubmit: (v) => {
        const k = Number(v.m) / measured
        if (!(k > 0) || !Number.isFinite(k)) return
        commit((d) => ({ ...d, backdrop: d.backdrop ? { ...d.backdrop, x: round(a[0] + (d.backdrop.x - a[0]) * k, 0.01), y: round(a[1] + (d.backdrop.y - a[1]) * k, 0.01), w: round(d.backdrop.w * k, 0.01), h: round(d.backdrop.h * k, 0.01) } : null }))
        toast.success('Drawing rescaled', { description: `1 m on the plan now matches the drawing (×${k.toFixed(3)})` })
        setTool('select')
      },
    })
  }

  // ---------- pointer handling ----------
  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const p = toPlan(e.clientX, e.clientY)
    if (e.button === 1 || tool === 'pan' || spaceDown.current) { drag.current = { k: 'pan', x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); return }
    if (e.button !== 0) return
    if (place) { placeAt(snapPt(p)); return }
    if (tool === 'rect') { const s = snapPt(p); drag.current = { k: 'rect', a: s, b: s }; setRectPreview({ a: s, b: s }); e.currentTarget.setPointerCapture(e.pointerId); return }
    if (tool === 'poly') {
      const s = snapPt(p)
      if (poly.length >= 3 && dist(s, poly[0]) < 10 * mpp) { finishShape(poly); return }
      setPoly((q) => [...q, s]); return
    }
    if (tool === 'calibrate') {
      const next = [...cal, p]
      if (next.length === 2) finishCalibration(next[0], next[1]); else setCal(next)
      return
    }
    if (tool === 'drawing' && draft.backdrop) { drag.current = { k: 'drawing', from: p, orig: draft }; e.currentTarget.setPointerCapture(e.pointerId); return }
    // select tool on empty space: deselect and pan
    setSel(null)
    drag.current = { k: 'pan', x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const p = toPlan(e.clientX, e.clientY)
    setHover(tool === 'poly' || tool === 'rect' || place || tool === 'calibrate' ? snapPt(p) : null)
    const g = drag.current
    if (!g) return
    if (g.k === 'pan') { panBy(e.clientX - g.x, e.clientY - g.y); g.x = e.clientX; g.y = e.clientY; if (!panning) setPanning(true); return }
    if (g.k === 'rect') { g.b = snapPt(p); setRectPreview({ a: g.a, b: g.b }); return }
    if (g.k === 'vertex') {
      const pts = shapeOf(g.sel)
      if (!pts) return
      const np = [...pts]; np[g.i] = snapPt(p, [pts[g.i]])
      g.changed = true
      setDraft((d) => withShape(d, g.sel, np)); return
    }
    if (g.k === 'move') {
      const dx = round(p[0] - g.from[0], snap ? 0.5 : 0.1), dy = round(p[1] - g.from[1], snap ? 0.5 : 0.1)
      const o = g.orig
      const s = g.sel
      if (!s) return
      g.changed = true
      if (s.t === 'ap') { const q = o.accessPoints[s.id]; if (q) setDraft({ ...o, accessPoints: { ...o.accessPoints, [s.id]: snapPt(p) } }); return }
      if (s.t === 'cam') { const q = o.cameras[s.id]; if (q) setDraft({ ...o, cameras: { ...o.cameras, [s.id]: { ...q, pos: [round(p[0]), round(p[1])] } } }); return }
      const pts = shapeOf(s, o)
      if (pts) setDraft(withShape(o, s, pts.map(([x, y]) => [round(x + dx), round(y + dy)] as Pt)))
      return
    }
    if (g.k === 'drawing') { g.changed = true; const b = g.orig.backdrop!; setDraft({ ...g.orig, backdrop: { ...b, x: round(b.x + p[0] - g.from[0], 0.01), y: round(b.y + p[1] - g.from[1], 0.01) } }); return }
  }
  const onUp = () => {
    const g = drag.current
    drag.current = null
    setPanning(false)
    if (!g) return
    if (g.k === 'rect') {
      setRectPreview(null)
      const b = bbox([g.a, g.b])
      if (b.w >= 0.5 && b.h >= 0.5) finishShape(rect(b.x, b.y, b.w, b.h))
    }
    // One undo step per drag, and none for a click that moved nothing.
    if ((g.k === 'move' || g.k === 'vertex' || g.k === 'drawing') && g.changed) {
      setPast((p) => [...p.slice(-60), g.orig]); setFuture([])
    }
  }
  const startMove = (s: Sel) => (e: React.PointerEvent) => {
    if (tool !== 'select' || place || spaceDown.current || e.button !== 0) return
    e.stopPropagation()
    setSel(s)
    drag.current = { k: 'move', sel: s, from: toPlan(e.clientX, e.clientY), orig: draft }
    svgRef.current?.setPointerCapture?.(e.pointerId)
  }
  const startVertex = (s: Sel, i: number) => (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.stopPropagation()
    drag.current = { k: 'vertex', sel: s, i, orig: draft }
    svgRef.current?.setPointerCapture?.(e.pointerId)
  }

  const removeSelected = React.useCallback(() => {
    const s = sel
    if (!s) return
    if (s.t === 'zone') commit((d) => ({ ...d, zones: { ...d.zones, [s.id]: null } }))
    if (s.t === 'feature') commit((d) => ({ ...d, features: d.features.filter((f) => f.id !== s.id) }))
    if (s.t === 'ap') commit((d) => ({ ...d, accessPoints: { ...d.accessPoints, [s.id]: null } }))
    if (s.t === 'cam') commit((d) => ({ ...d, cameras: { ...d.cameras, [s.id]: null } }))
    setSel(null)
  }, [sel, commit])

  // ---------- keyboard ----------
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      if (e.key === ' ') { spaceDown.current = e.type === 'keydown'; if (e.type === 'keydown') e.preventDefault(); return }
      if (e.type !== 'keydown') return
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return }
      if (mod) return
      if (e.key === 'Escape') { setPoly([]); setCal([]); setPlace(null); setTarget(null); setTool('select'); drag.current = null; setRectPreview(null); return }
      if (e.key === 'Enter' && tool === 'poly' && poly.length >= 3) { finishShape(poly); return }
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); removeSelected(); return }
      const k = e.key.toLowerCase()
      if (k === 'v') setTool('select')
      if (k === 'h') setTool('pan')
      if (k === 'r') setTool('rect')
      if (k === 'p') setTool('poly')
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey) }
  })

  // ---------- actions ----------
  const upload = async (file: File | undefined) => {
    if (!file) return
    try {
      const img = await readDrawing(file)
      const w = plan.width, h = (plan.width * img.h) / img.w
      commit((d) => ({ ...d, backdrop: { src: img.src, name: file.name, x: 0, y: 0, w: round(w, 0.01), h: round(h, 0.01), opacity: 0.6 } }))
      setShowDrawing(true)
      toast.success('Drawing added', { description: 'Now set its scale: choose Calibrate and click two points whose real distance you know.' })
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      if (fileRef.current) fileRef.current.value = ''
    }
  }
  const save = async () => {
    setSaving(true)
    const r = await run(() => saveFloorLayout(plan.id, draft), { success: () => `${plan.label} saved`, description: (x) => `${x.changed} item${x.changed === 1 ? '' : 's'} placed or moved · each change recorded in the audit trail` })
    setSaving(false)
    if (r) { setSaved(draft); setPast([]); setFuture([]) }
  }
  const discard = () => { setDraft(saved); setPast([]); setFuture([]); setSel(null) }
  const autoPlace = () => {
    commit((d) => {
      const planLike = { ...plan, features: d.features }
      const ap = { ...d.accessPoints }
      const count = new Map<string, number>(), seen = new Map<string, number>()
      for (const a of doors) count.set(a.zoneId, (count.get(a.zoneId) ?? 0) + 1)
      for (const a of doors) {
        const k = seen.get(a.zoneId) ?? 0; seen.set(a.zoneId, k + 1)
        const shape = d.zones[a.zoneId]
        if (!ap[a.id] && shape) ap[a.id] = defaultDoor({ shape }, planLike, k, count.get(a.zoneId) ?? 1)
      }
      const cm = { ...d.cameras }
      const nth = new Map<string, number>()
      for (const c of cams) {
        if (cm[c.id] || !c.zoneId || !d.zones[c.zoneId]) continue
        const n = nth.get(c.zoneId) ?? 0; nth.set(c.zoneId, n + 1)
        const door = (c.accessPointId && ap[c.accessPointId]) || null
        const placed = defaultCamera({ shape: d.zones[c.zoneId] }, door, n)
        if (placed) cm[c.id] = placed
      }
      return { ...d, accessPoints: ap, cameras: cm }
    })
    toast('Doors and cameras placed on the walls of their rooms', { description: 'Drag any of them to its real position, then save.' })
  }

  // ---------- derived ----------
  const zoneList = zones.map((z) => ({ z, placed: !!draft.zones[z.id]?.length }))
  const doorList = doors.map((a) => ({ a, placed: !!draft.accessPoints[a.id], zonePlaced: !!draft.zones[a.zoneId]?.length }))
  const camList = cams.map((c) => ({ c, placed: !!draft.cameras[c.id], zonePlaced: !!(c.zoneId && draft.zones[c.zoneId]?.length) }))
  const viewDoors: AccessPoint[] = doors.map((a) => ({ ...a, pos: draft.accessPoints[a.id] ?? null }))
  const viewCams: Camera[] = cams.map((c) => ({ ...c, pos: draft.cameras[c.id]?.pos ?? null, heading: draft.cameras[c.id]?.heading ?? null }))
  const viewZones: Zone[] = zones.map((z) => ({ ...z, shape: draft.zones[z.id] ?? null }))
  const selShape = shapeOf(sel)
  const prompt =
    place ? `Click where ${place.t === 'ap' ? doors.find((a) => a.id === place.id)?.name : cams.find((c) => c.id === place.id)?.name} is.`
    : tool === 'rect' ? `Drag a rectangle for ${targetName(target, zones)}.`
    : tool === 'poly' ? `Click each corner of ${targetName(target, zones)}. Click the first corner or press Enter to finish.`
    : tool === 'calibrate' ? (cal.length ? 'Now click the second point.' : 'Click the first of two points whose real distance you know (e.g. the ends of a dimension line).')
    : tool === 'drawing' ? 'Drag to line the drawing up with the plan.'
    : null
  const startDraw = (t: Target, kind: 'rect' | 'poly') => { setTarget(t); setTool(kind); setPoly([]); setPlace(null) }

  return (
    <div className="grid gap-3 xl:grid-cols-[280px_1fr_280px]">
      {/* ---------- items on this floor ---------- */}
      <div className="space-y-3 xl:max-h-[calc(100vh-220px)] xl:overflow-y-auto xl:pr-1 scrollbar-thin">
        <Section title="Zones on this floor" count={`${zoneList.filter((x) => x.placed).length}/${zoneList.length}`}>
          {zoneList.map(({ z, placed }) => (
            <Row key={z.id} active={sel?.t === 'zone' && sel.id === z.id} onClick={() => placed && setSel({ t: 'zone', id: z.id })}
              swatch={`var(${ZONE_TONE[z.classification]})`} title={z.name} sub={placed ? `${Math.round(area(draft.zones[z.id]!))} m²` : 'Not drawn yet'} warn={!placed}
              actions={<><IconBtn label={`Draw ${z.name} as a rectangle`} onClick={() => startDraw({ t: 'zone', id: z.id }, 'rect')}><Square className="size-3.5" /></IconBtn><IconBtn label={`Trace ${z.name} corner by corner`} onClick={() => startDraw({ t: 'zone', id: z.id }, 'poly')}><Pentagon className="size-3.5" /></IconBtn></>} />
          ))}
          {!zoneList.length && <p className="px-2 py-1 text-xs text-muted-foreground">No zones on {plan.label} yet. Add them under Zones & Access.</p>}
        </Section>
        <Section title="Doors & gates" count={`${doorList.filter((x) => x.placed).length}/${doorList.length}`}>
          {doorList.map(({ a, placed, zonePlaced }) => (
            <Row key={a.id} active={sel?.t === 'ap' && sel.id === a.id} onClick={() => placed && setSel({ t: 'ap', id: a.id })} icon={<DoorOpen className="size-3.5" />} title={a.name} sub={placed ? a.kind : zonePlaced ? 'Not placed' : 'Draw its zone first'} warn={!placed}
              actions={<IconBtn label={`Place ${a.name}`} disabled={!zonePlaced} onClick={() => { setPlace({ t: 'ap', id: a.id }); setTool('select') }}><Plus className="size-3.5" /></IconBtn>} />
          ))}
        </Section>
        <Section title="Cameras" count={`${camList.filter((x) => x.placed).length}/${camList.length}`}>
          {camList.map(({ c, placed, zonePlaced }) => (
            <Row key={c.id} active={sel?.t === 'cam' && sel.id === c.id} onClick={() => placed && setSel({ t: 'cam', id: c.id })} icon={<Video className="size-3.5" />} title={c.name} sub={placed ? `${c.kind.toUpperCase()} · facing ${((draft.cameras[c.id]!.heading % 360) + 360) % 360}°` : zonePlaced ? 'Not placed' : 'Draw its zone first'} warn={!placed}
              actions={<IconBtn label={`Place ${c.name}`} disabled={!zonePlaced} onClick={() => { setPlace({ t: 'cam', id: c.id }); setTool('select') }}><Plus className="size-3.5" /></IconBtn>} />
          ))}
        </Section>
        <Section title="Other shapes" count={String(draft.features.length)} action={
          <Select onValueChange={(k) => startDraw({ t: 'feature', kind: k as PlanFeature['kind'] }, 'rect')}>
            <SelectTrigger className="h-7 w-auto gap-1 px-2 text-xs"><Plus className="size-3" /><SelectValue placeholder="Add" /></SelectTrigger>
            <SelectContent>{FEATURE_KINDS.map((k) => <SelectItem key={k.kind} value={k.kind}>{k.label}</SelectItem>)}</SelectContent>
          </Select>
        }>
          <Row active={sel?.t === 'outline'} onClick={() => setSel({ t: 'outline' })} icon={<Building className="size-3.5" />} title="Building outline" sub={`${draft.outline.length} corners`}
            actions={<><IconBtn label="Redraw the outline as a rectangle" onClick={() => startDraw({ t: 'outline' }, 'rect')}><Square className="size-3.5" /></IconBtn><IconBtn label="Trace the outline corner by corner" onClick={() => startDraw({ t: 'outline' }, 'poly')}><Pentagon className="size-3.5" /></IconBtn></>} />
          {draft.features.map((f) => <Row key={f.id} active={sel?.t === 'feature' && sel.id === f.id} onClick={() => setSel({ t: 'feature', id: f.id })} icon={<CircleDashed className="size-3.5" />} title={f.label || KIND_LABEL[f.kind]} sub={KIND_LABEL[f.kind]} />)}
        </Section>
      </div>

      {/* ---------- canvas ---------- */}
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center gap-1 rounded-xl border bg-card p-1">
          <ToolBtn on={tool === 'select' && !place} label="Select & move (V)" onClick={() => { setTool('select'); setPlace(null) }}><MousePointer2 className="size-4" /></ToolBtn>
          <ToolBtn on={tool === 'pan'} label="Pan (H, or hold Space)" onClick={() => setTool('pan')}><Hand className="size-4" /></ToolBtn>
          <ToolBtn on={tool === 'rect'} label="Draw rectangle (R)" onClick={() => setTool('rect')}><Square className="size-4" /></ToolBtn>
          <ToolBtn on={tool === 'poly'} label="Trace outline (P)" onClick={() => { setTool('poly'); setPoly([]) }}><Pentagon className="size-4" /></ToolBtn>
          <span className="mx-1 h-5 w-px bg-border" />
          <ToolBtn on={tool === 'calibrate'} disabled={!draft.backdrop} label="Calibrate the drawing's scale" onClick={() => { setTool('calibrate'); setCal([]) }}><Ruler className="size-4" /></ToolBtn>
          <ToolBtn on={tool === 'drawing'} disabled={!draft.backdrop} label="Move the drawing" onClick={() => setTool('drawing')}><Move className="size-4" /></ToolBtn>
          <ToolBtn on={snap} label="Snap to corners and a 0.5 m grid" onClick={() => setSnap((s) => !s)}><Magnet className="size-4" /></ToolBtn>
          <span className="mx-1 h-5 w-px bg-border" />
          <ToolBtn label="Undo (⌘Z)" disabled={!past.length} onClick={undo}><Undo2 className="size-4" /></ToolBtn>
          <ToolBtn label="Redo (⇧⌘Z)" disabled={!future.length} onClick={redo}><Redo2 className="size-4" /></ToolBtn>
          <ToolBtn label="Fit" onClick={fit}><Maximize2 className="size-4" /></ToolBtn>
          <div className="ml-auto flex items-center gap-2 pr-1">
            {dirty ? <Pill tone="warn" dot>Unsaved changes</Pill> : <Pill tone="ok">Saved</Pill>}
            <Button size="sm" variant="ghost" disabled={!dirty || saving} onClick={discard}>Discard</Button>
            <Button size="sm" disabled={!dirty || saving} onClick={save}><Check className="size-4" />Save layout</Button>
          </div>
        </div>
        <div className="relative overflow-hidden rounded-xl border bg-background/40" style={{ height: 'min(72vh, 700px)' }}>
          <svg
            ref={svgRef}
            viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
            className={cn('size-full touch-none select-none', place || tool === 'rect' || tool === 'poly' || tool === 'calibrate' ? 'cursor-crosshair' : tool === 'pan' || panning ? 'cursor-grab' : tool === 'drawing' ? 'cursor-move' : 'cursor-default')}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerLeave={() => setHover(null)}
            onDoubleClick={() => { if (tool === 'poly' && poly.length >= 3) finishShape(poly) }}
          >
            <PlanDefs />
            <PlanBase plan={plan} outline={draft.outline} features={draft.features} backdrop={draft.backdrop} showBackdrop={showDrawing} />
            {/* clickable non-zone shapes */}
            {tool === 'select' && !place && draft.features.map((f) => <polygon key={f.id} points={pointsAttr(f.points)} fill="transparent" className="cursor-move" onPointerDown={startMove({ t: 'feature', id: f.id })} />)}
            {viewZones.filter((z) => z.shape?.length).map((z) => {
              const tone = ZONE_TONE[z.classification]
              const on = sel?.t === 'zone' && sel.id === z.id
              return (
                <g key={z.id}>
                  <polygon points={pointsAttr(z.shape!)} style={{ fill: mix(tone, on ? 30 : 16), stroke: `var(${tone})` }} strokeWidth={on ? 2.5 : 1.4} vectorEffect="non-scaling-stroke" className={tool === 'select' && !place ? 'cursor-move' : undefined} onPointerDown={startMove({ t: 'zone', id: z.id })} />
                  <text x={centroid(z.shape!)[0]} y={centroid(z.shape!)[1]} fontSize={Math.min(12 * mpp, bbox(z.shape!).h / 3)} textAnchor="middle" dominantBaseline="middle" fill="var(--foreground)" fontWeight={600} pointerEvents="none">{z.name}</text>
                </g>
              )
            })}
            <FeatureLabels features={draft.features} mpp={mpp} />
            <CameraMarks cameras={viewCams} zones={viewZones} mpp={mpp} selectedId={sel?.t === 'cam' ? sel.id : null} />
            <DoorMarks doors={viewDoors} mpp={mpp} selectedId={sel?.t === 'ap' ? sel.id : null} />
            {/* grab areas for doors and cameras */}
            {tool === 'select' && !place && viewCams.filter((c) => c.pos).map((c) => <circle key={c.id} cx={c.pos![0]} cy={c.pos![1]} r={8 * mpp} fill="transparent" className="cursor-move" onPointerDown={startMove({ t: 'cam', id: c.id })} />)}
            {tool === 'select' && !place && viewDoors.filter((a) => a.pos).map((a) => <circle key={a.id} cx={a.pos![0]} cy={a.pos![1]} r={8 * mpp} fill="transparent" className="cursor-move" onPointerDown={startMove({ t: 'ap', id: a.id })} />)}
            {/* selected shape: outline + corner handles */}
            {selShape && (
              <g>
                <polygon points={pointsAttr(selShape)} fill="none" stroke="var(--primary)" strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" pointerEvents="none" />
                {tool === 'select' && selShape.map((p, i) => <rect key={i} x={p[0] - 4.5 * mpp} y={p[1] - 4.5 * mpp} width={9 * mpp} height={9 * mpp} fill="var(--background)" stroke="var(--primary)" strokeWidth={1.6} vectorEffect="non-scaling-stroke" className="cursor-pointer" onPointerDown={startVertex(sel, i)} />)}
              </g>
            )}
            {/* in-progress drawing */}
            {rectPreview && (() => { const b = bbox([rectPreview.a, rectPreview.b]); return <><rect x={b.x} y={b.y} width={b.w} height={b.h} fill={mix('--primary', 15)} stroke="var(--primary)" strokeWidth={1.6} strokeDasharray="5 3" vectorEffect="non-scaling-stroke" /><text x={b.x + b.w / 2} y={b.y - 6 * mpp} fontSize={11 * mpp} textAnchor="middle" fill="var(--primary)" fontWeight={600}>{b.w.toFixed(1)} × {b.h.toFixed(1)} m</text></> })()}
            {tool === 'poly' && poly.length > 0 && (
              <g pointerEvents="none">
                <polyline points={pointsAttr(hover ? [...poly, hover] : poly)} fill={mix('--primary', 12)} stroke="var(--primary)" strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
                {poly.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={(i === 0 ? 5 : 3.5) * mpp} fill={i === 0 ? 'var(--primary)' : 'var(--background)'} stroke="var(--primary)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />)}
                {hover && <text x={hover[0] + 8 * mpp} y={hover[1] - 8 * mpp} fontSize={10.5 * mpp} fill="var(--primary)" fontWeight={600}>{dist(poly[poly.length - 1], hover).toFixed(1)} m</text>}
              </g>
            )}
            {tool === 'calibrate' && cal.length === 1 && hover && <g pointerEvents="none"><line x1={cal[0][0]} y1={cal[0][1]} x2={hover[0]} y2={hover[1]} stroke="var(--warn)" strokeWidth={2} vectorEffect="non-scaling-stroke" /><circle cx={cal[0][0]} cy={cal[0][1]} r={4 * mpp} fill="var(--warn)" /></g>}
            {hover && (tool === 'rect' || tool === 'poly' || place || tool === 'calibrate') && <g pointerEvents="none"><line x1={hover[0] - 8 * mpp} y1={hover[1]} x2={hover[0] + 8 * mpp} y2={hover[1]} stroke="var(--primary)" strokeWidth={1.2} vectorEffect="non-scaling-stroke" /><line x1={hover[0]} y1={hover[1] - 8 * mpp} x2={hover[0]} y2={hover[1] + 8 * mpp} stroke="var(--primary)" strokeWidth={1.2} vectorEffect="non-scaling-stroke" /></g>}
          </svg>
          {prompt && <div className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground shadow">{prompt} <span className="opacity-70">Esc to cancel</span></div>}
          {hover && <div className="pointer-events-none absolute right-2 bottom-2 rounded-md bg-popover/90 px-2 py-1 font-mono text-[10.5px] text-muted-foreground">{hover[0].toFixed(1)}, {hover[1].toFixed(1)} m</div>}
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">Scroll to zoom · drag empty space to pan · drag a shape, door or camera to move it · drag a corner to reshape · Delete removes the selection from the plan · ⌘Z undo.</p>
      </div>

      {/* ---------- inspector ---------- */}
      <div className="space-y-3">
        <Inspector sel={sel} draft={draft} zones={zones} doors={doors} cams={cams} commit={commit} onRemove={removeSelected} onRedraw={(t, k) => startDraw(t, k)} />
        <Section title="Client drawing">
          {draft.backdrop ? (
            <div className="space-y-2.5 px-1 text-xs">
              <div className="truncate font-medium" title={draft.backdrop.name}>{draft.backdrop.name}</div>
              <div className="text-muted-foreground">{draft.backdrop.w.toFixed(1)} × {draft.backdrop.h.toFixed(1)} m at ({draft.backdrop.x.toFixed(1)}, {draft.backdrop.y.toFixed(1)})</div>
              <label className="block">Opacity<Slider className="mt-1.5" min={5} max={100} step={5} value={[Math.round(draft.backdrop.opacity * 100)]} onValueChange={([v]) => setDraft((d) => ({ ...d, backdrop: d.backdrop ? { ...d.backdrop, opacity: v / 100 } : null }))} /></label>
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="outline" onClick={() => { setTool('calibrate'); setCal([]) }}><Ruler className="size-3.5" />Calibrate</Button>
                <Button size="sm" variant="outline" onClick={() => setTool('drawing')}><Move className="size-3.5" />Move</Button>
                <Button size="sm" variant="outline" onClick={() => setShowDrawing((s) => !s)}>{showDrawing ? 'Hide' : 'Show'}</Button>
                <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}><Upload className="size-3.5" />Replace</Button>
                <Button size="sm" variant="ghost" className="text-danger" onClick={() => commit((d) => ({ ...d, backdrop: null }))}><ImageOff className="size-3.5" />Remove</Button>
              </div>
              {(draft.backdrop.x + draft.backdrop.w > plan.width + 0.5 || draft.backdrop.y + draft.backdrop.h > plan.height + 0.5) && (
                <div className="rounded-lg border border-warn/40 bg-warn-bg p-2 text-warn">
                  The drawing is larger than the plan ({plan.width} × {plan.height} m).
                  <Button size="sm" variant="outline" className="mt-1.5 w-full" onClick={() => run(() => updateFloorPlan(plan.id, { width: Math.ceil(Math.max(plan.width, draft.backdrop!.x + draft.backdrop!.w)), height: Math.ceil(Math.max(plan.height, draft.backdrop!.y + draft.backdrop!.h)) }), { success: 'Plan enlarged to fit the drawing' })}>Enlarge plan to fit</Button>
                </div>
              )}
            </div>
          ) : (
            <div className="px-1 text-xs text-muted-foreground">
              <p>Upload the client’s floor drawing (PNG, JPG, WebP or SVG; export PDFs or CAD sheets as an image first). Then calibrate its scale and trace the rooms over it.</p>
              <Button size="sm" className="mt-2" onClick={() => fileRef.current?.click()}><Upload className="size-3.5" />Upload drawing</Button>
            </div>
          )}
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
        </Section>
        <Section title="Quick fill">
          <div className="px-1 text-xs text-muted-foreground">
            <p>Put every unplaced door and camera on the wall of its room facing the corridor. You can drag each to its exact spot afterwards.</p>
            <Button size="sm" variant="outline" className="mt-2" onClick={autoPlace} disabled={!doorList.some((x) => !x.placed && x.zonePlaced) && !camList.some((x) => !x.placed && x.zonePlaced)}>Place remaining doors & cameras</Button>
          </div>
        </Section>
      </div>
    </div>
  )
}

function pick<T>(o: Record<string, T>, keys: string[]) {
  return Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]])) as Record<string, T>
}
function targetName(t: Target | null, zones: Zone[]) {
  if (!t) return 'a new room'
  if (t.t === 'zone') return zones.find((z) => z.id === t.id)?.name ?? 'the zone'
  if (t.t === 'outline') return 'the building outline'
  return `a new ${KIND_LABEL[t.kind].toLowerCase()}`
}

function Inspector({ sel, draft, zones, doors, cams, commit, onRemove, onRedraw }: { sel: Sel; draft: LayoutDraft; zones: Zone[]; doors: AccessPoint[]; cams: Camera[]; commit: (n: (d: LayoutDraft) => LayoutDraft) => void; onRemove: () => void; onRedraw: (t: Target, k: 'rect' | 'poly') => void }) {
  if (!sel) return <Section title="Selection"><p className="px-1 text-xs text-muted-foreground">Click a room, shape, door or camera on the plan to edit it.</p></Section>
  if (sel.t === 'zone') {
    const z = zones.find((x) => x.id === sel.id)
    const s = draft.zones[sel.id]
    if (!z || !s) return null
    return (
      <Section title="Zone">
        <div className="space-y-2 px-1 text-xs">
          <div className="text-sm font-semibold">{z.name}</div>
          <div className="flex flex-wrap gap-1"><Pill tone={z.classification === 'high_security' ? 'danger' : z.classification === 'restricted' ? 'warn' : z.classification === 'private' ? 'violet' : 'info'}>{z.classification.replace('_', ' ')}</Pill><Pill>{Math.round(area(s))} m²</Pill><Pill>{s.length} corners</Pill></div>
          {z.classification === 'private' && <p className="text-muted-foreground">Private: the live map shows a count here, never positions.</p>}
          <div className="flex flex-wrap gap-1.5 pt-1">
            <Button size="sm" variant="outline" onClick={() => onRedraw({ t: 'zone', id: z.id }, 'rect')}><Square className="size-3.5" />Redraw</Button>
            <Button size="sm" variant="outline" onClick={() => onRedraw({ t: 'zone', id: z.id }, 'poly')}><Pentagon className="size-3.5" />Trace</Button>
            <Button size="sm" variant="ghost" className="text-danger" onClick={onRemove}><Trash2 className="size-3.5" />Remove</Button>
          </div>
        </div>
      </Section>
    )
  }
  if (sel.t === 'feature') {
    const f = draft.features.find((x) => x.id === sel.id)
    if (!f) return null
    const set = (v: Partial<PlanFeature>) => commit((d) => ({ ...d, features: d.features.map((x) => (x.id === f.id ? { ...x, ...v } : x)) }))
    return (
      <Section title="Shape">
        <div className="space-y-2 px-1 text-xs">
          <label className="block">Label<Input key={f.id} className="mt-1 h-8" defaultValue={f.label ?? ''} onBlur={(e) => e.target.value !== (f.label ?? '') && set({ label: e.target.value })} /></label>
          <label className="block">Kind
            <Select value={f.kind} onValueChange={(k) => set({ kind: k as PlanFeature['kind'] })}><SelectTrigger className="mt-1 h-8 text-xs"><SelectValue /></SelectTrigger><SelectContent>{FEATURE_KINDS.map((k) => <SelectItem key={k.kind} value={k.kind}>{k.label}</SelectItem>)}</SelectContent></Select>
          </label>
          <div className="text-muted-foreground">{Math.round(area(f.points))} m² · {f.points.length} corners</div>
          <Button size="sm" variant="ghost" className="text-danger" onClick={onRemove}><Trash2 className="size-3.5" />Delete shape</Button>
        </div>
      </Section>
    )
  }
  if (sel.t === 'outline') {
    return (
      <Section title="Building outline">
        <div className="space-y-2 px-1 text-xs">
          <div className="text-muted-foreground">{Math.round(area(draft.outline))} m² · {draft.outline.length} corners. Drag corners to reshape.</div>
          <div className="flex gap-1.5"><Button size="sm" variant="outline" onClick={() => onRedraw({ t: 'outline' }, 'rect')}><Square className="size-3.5" />Redraw</Button><Button size="sm" variant="outline" onClick={() => onRedraw({ t: 'outline' }, 'poly')}><Pentagon className="size-3.5" />Trace</Button></div>
        </div>
      </Section>
    )
  }
  if (sel.t === 'ap') {
    const a = doors.find((x) => x.id === sel.id)
    const p = draft.accessPoints[sel.id]
    if (!a || !p) return null
    return (
      <Section title="Door">
        <div className="space-y-2 px-1 text-xs">
          <div className="text-sm font-semibold">{a.name}</div>
          <div className="text-muted-foreground">{a.kind} · {a.controller} · at {p[0].toFixed(1)}, {p[1].toFixed(1)} m</div>
          <p className="text-muted-foreground">A badge tap here puts the person just inside this door on the live map (±0.8 m).</p>
          <Button size="sm" variant="ghost" className="text-danger" onClick={onRemove}><Trash2 className="size-3.5" />Remove from plan</Button>
        </div>
      </Section>
    )
  }
  const c = cams.find((x) => x.id === sel.id)
  const v = draft.cameras[sel.id]
  if (!c || !v) return null
  return (
    <Section title="Camera">
      <div className="space-y-2 px-1 text-xs">
        <div className="text-sm font-semibold">{c.name}</div>
        <div className="text-muted-foreground">{c.kind.toUpperCase()} · {c.vendor} · at {v.pos[0].toFixed(1)}, {v.pos[1].toFixed(1)} m</div>
        <label className="block">Facing {((v.heading % 360) + 360) % 360}°<Slider className="mt-1.5" min={0} max={359} step={5} value={[((v.heading % 360) + 360) % 360]} onValueChange={([h]) => commit((d) => ({ ...d, cameras: { ...d.cameras, [c.id]: { ...v, heading: h } } }))} /></label>
        <Button size="sm" variant="ghost" className="text-danger" onClick={onRemove}><Trash2 className="size-3.5" />Remove from plan</Button>
      </div>
    </Section>
  )
}

function Section({ title, count, action, children }: { title: string; count?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border bg-card p-2">
      <div className="mb-1 flex items-center gap-2 px-1 pt-0.5"><span className="flex-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{title}</span>{count && <span className="font-mono text-[11px] text-muted-foreground">{count}</span>}{action}</div>
      <div className="space-y-0.5">{children}</div>
    </div>
  )
}
function Row({ title, sub, active, onClick, swatch, icon, warn, actions }: { title: string; sub?: string; active?: boolean; onClick?: () => void; swatch?: string; icon?: React.ReactNode; warn?: boolean; actions?: React.ReactNode }) {
  return (
    <div className={cn('group flex items-center gap-2 rounded-lg px-1.5 py-1', active ? 'bg-primary/10' : 'hover:bg-muted')}>
      <button onClick={onClick} className="flex min-w-0 flex-1 items-center gap-2 text-left">
        {swatch ? <i className="size-2.5 shrink-0 rounded-[3px]" style={{ background: swatch }} /> : <span className="shrink-0 text-muted-foreground">{icon}</span>}
        <span className="min-w-0"><span className="block truncate text-xs font-medium">{title}</span>{sub && <span className={cn('block truncate text-[10.5px]', warn ? 'text-warn' : 'text-muted-foreground')}>{sub}</span>}</span>
      </button>
      {actions && <span className="flex shrink-0 gap-0.5">{actions}</span>}
    </div>
  )
}
function IconBtn({ label, onClick, children, disabled }: { label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return <button title={label} aria-label={label} disabled={disabled} onClick={onClick} className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-30">{children}</button>
}
function ToolBtn({ on, label, onClick, children, disabled }: { on?: boolean; label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return <button title={label} aria-label={label} aria-pressed={on} disabled={disabled} onClick={onClick} className={cn('grid size-8 place-items-center rounded-lg transition disabled:opacity-30', on ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>{children}</button>
}
