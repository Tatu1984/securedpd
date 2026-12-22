'use client'

import * as React from 'react'
import type { Pt } from '../../data/types'

export interface View { x: number; y: number; w: number; h: number }

/**
 * Pan and zoom for a floor-plan SVG. The view is a viewBox in plan metres.
 * Wheel zooms about the cursor; dragging pans (the caller decides when a drag is a pan).
 */
export function usePanZoom(size: { width: number; height: number }, pad = 2) {
  const svgRef = React.useRef<SVGSVGElement | null>(null)
  const fitView = React.useCallback((): View => ({ x: -pad, y: -pad, w: size.width + pad * 2, h: size.height + pad * 2 }), [size.width, size.height, pad])
  const [view, setView] = React.useState<View>(fitView)
  const [px, setPx] = React.useState(800) // rendered width in CSS pixels
  const anim = React.useRef<number | null>(null)

  // Refit when the plan itself changes size (another floor was chosen).
  const key = `${size.width}x${size.height}`
  const lastKey = React.useRef(key)
  React.useEffect(() => {
    if (lastKey.current !== key) { lastKey.current = key; setView(fitView()) }
  }, [key, fitView])

  React.useEffect(() => {
    const el = svgRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setPx(el.clientWidth || 800))
    ro.observe(el)
    setPx(el.clientWidth || 800)
    return () => ro.disconnect()
  }, [])

  /** Client (screen) coordinates to plan metres. */
  const toPlan = React.useCallback((clientX: number, clientY: number): Pt => {
    const el = svgRef.current
    if (!el) return [0, 0]
    const m = el.getScreenCTM()
    if (!m) return [0, 0]
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse())
    return [p.x, p.y]
  }, [])

  const stopAnim = () => { if (anim.current) cancelAnimationFrame(anim.current); anim.current = null }

  const zoomAt = React.useCallback((at: Pt, factor: number) => {
    stopAnim()
    setView((v) => {
      const minW = 4, maxW = (size.width + pad * 2) * 3
      const w = Math.min(maxW, Math.max(minW, v.w * factor))
      const f = w / v.w
      const h = v.h * f
      return { x: at[0] - (at[0] - v.x) * f, y: at[1] - (at[1] - v.y) * f, w, h }
    })
  }, [size.width, pad])

  const zoomBy = React.useCallback((factor: number) => {
    setView((v) => {
      const c: Pt = [v.x + v.w / 2, v.y + v.h / 2]
      const w = Math.min((size.width + pad * 2) * 3, Math.max(4, v.w * factor))
      const h = v.h * (w / v.w)
      return { x: c[0] - w / 2, y: c[1] - h / 2, w, h }
    })
  }, [size.width, pad])

  const panBy = React.useCallback((dxPx: number, dyPx: number) => {
    stopAnim()
    setView((v) => {
      const s = v.w / (svgRef.current?.clientWidth || px)
      return { ...v, x: v.x - dxPx * s, y: v.y - dyPx * s }
    })
  }, [px])

  const fit = React.useCallback(() => { stopAnim(); setView(fitView()) }, [fitView])

  /** Glides to centre a point at the given visible width (metres). */
  const focusOn = React.useCallback((p: Pt, width = 18) => {
    stopAnim()
    const el = svgRef.current
    const aspect = el && el.clientWidth ? el.clientHeight / el.clientWidth : 0.6
    const target: View = { x: p[0] - width / 2, y: p[1] - (width * aspect) / 2, w: width, h: width * aspect }
    let from: View | null = null
    const t0 = performance.now()
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 650)
      const e = 1 - Math.pow(1 - k, 3)
      setView((v) => {
        from ??= v
        return { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, w: from.w + (target.w - from.w) * e, h: from.h + (target.h - from.h) * e }
      })
      if (k < 1) anim.current = requestAnimationFrame(step)
      else anim.current = null
    }
    anim.current = requestAnimationFrame(step)
  }, [])

  // Wheel zoom needs a non-passive listener so the page does not scroll.
  React.useEffect(() => {
    const el = svgRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const at = toPlan(e.clientX, e.clientY)
      zoomAt(at, Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [toPlan, zoomAt])

  React.useEffect(() => () => stopAnim(), [])

  /** Plan metres per screen pixel at the current zoom. */
  const mpp = view.w / Math.max(1, px)
  return { svgRef, view, setView, toPlan, zoomAt, zoomBy, panBy, fit, focusOn, mpp }
}

/** Drag-to-pan handlers for a view-only map: a drag that moves less than 4 px stays a click. */
export function usePanDrag(panBy: (dx: number, dy: number) => void) {
  const drag = React.useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const lastMoved = React.useRef(false)
  const [dragging, setDragging] = React.useState(false)
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return
    lastMoved.current = false
    drag.current = { x: e.clientX, y: e.clientY, moved: false }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x, dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    if (!d.moved) { d.moved = true; setDragging(true); (e.currentTarget as Element).setPointerCapture?.(e.pointerId) }
    panBy(dx, dy)
    d.x = e.clientX; d.y = e.clientY
  }
  const end = () => { if (drag.current?.moved) lastMoved.current = true; drag.current = null; setDragging(false) }
  /** True right after a pan, so the click that ends it does not select a shape. */
  const wasDrag = () => lastMoved.current
  return { onPointerDown, onPointerMove, onPointerUp: end, onPointerLeave: end, dragging, wasDrag }
}
