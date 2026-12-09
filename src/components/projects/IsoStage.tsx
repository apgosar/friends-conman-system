'use client'

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react'
import { prefersReducedMotion } from './building-model'
import { Button } from '@/components/ui'

/**
 * The interactive isometric picture shared by the Building View and the parking view: it fits the width, zooms (buttons, keys,
 * Ctrl + scroll) around the pointer, pans by dragging, lifts what the pointer is over, rings the selected and the keyboard-focused
 * item, and moves between items with the arrow keys. What is drawn, and where each item is, comes from the `scene`.
 */

const MIN_SCALE = 0.3
const MAX_SCALE = 2.5
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

export interface StageOverlay {
  hoverId: string | null
  lift: number // 0..1, eased hover animation
  selectedId: string | null
  focusId: string | null
}

export interface IsoScene {
  empty: boolean
  logicalW: number
  logicalH: number
  drawBase: (ctx: CanvasRenderingContext2D) => void
  drawOverlay: (ctx: CanvasRenderingContext2D, s: StageOverlay) => void
  hitTest: (x: number, y: number) => string | null
  /** The items in keyboard order: rows from the bottom up, each row left to right. */
  nav: string[][]
  navPos: Map<string, [number, number]>
  /** The area an item takes, in the picture's own units (kept in view while moving with the keyboard). */
  box: (id: string) => { left: number; right: number; top: number; bottom: number } | null
}

interface Props {
  scene: IsoScene
  /** Changes when what is shown changes (not on zoom): the picture fades in again. */
  sceneKey: string
  selectedId: string | null
  onSelect: (id: string) => void
  title: ReactNode
  meta: ReactNode
  ariaLabel: string
  /** What a screen reader hears for the focused item. */
  announce: (id: string) => string
  /** The hover tooltip of an item. */
  tooltip: (id: string) => { style?: CSSProperties; body: ReactNode } | null
  /** Shown instead of the picture when the scene is empty. */
  empty: ReactNode
  legend?: ReactNode
  outerRef?: Ref<HTMLDivElement>
}

export default function IsoStage({ scene, sceneKey, selectedId, onSelect, title, meta, ariaLabel, announce, tooltip, empty, legend, outerRef }: Props) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const baseRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const [tipPos, setTipPos] = useState({ x: 0, y: 0 })
  const hoverIdRef = useRef<string | null>(null)
  const drag = useRef({ active: false, startX: 0, startY: 0, left: 0, top: 0, moved: false })
  const anchor = useRef<{ lx: number; ly: number; vx: number; vy: number } | null>(null)
  const prevSceneKey = useRef('')

  const [zoom, setZoom] = useState(1)
  const [containerW, setContainerW] = useState(0)
  const [dpr] = useState(() => (typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1))
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [focusId, setFocusId] = useState<string | null>(null)

  // Fit the picture to the width that is available. Zoom multiplies on top of that. The width is the stage's, not the scrolling view's:
  // a scroll bar appearing or going away changed the view's width, which changed the fit, which flipped the scroll bar again (the page shook).
  useEffect(() => {
    const el = viewportRef.current?.parentElement
    if (!el) return
    const ro = new ResizeObserver(() => setContainerW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [scene.empty])

  const fit = containerW > 0 ? Math.min(1, containerW / scene.logicalW) : 1
  const scale = clamp(fit * zoom, MIN_SCALE, MAX_SCALE)
  const live = useRef({ zoom, scale, fit })
  useEffect(() => { live.current = { zoom, scale, fit } })

  // Resolution of the drawing buffer: crisp on high-DPI screens and when zoomed in, but bounded in memory
  let bs = Math.min(3, Math.max(1, scale) * dpr)
  while (scene.logicalW * scene.logicalH * bs * bs > 16_000_000 && bs > 1) bs *= 0.9
  bs = Math.round(bs * 100) / 100

  // ── The picture: drawn once per data / filter / zoom change, never on mouse move ──
  useEffect(() => {
    const base = baseRef.current
    const overlay = overlayRef.current
    if (!base || !overlay || scene.empty) return
    const w = Math.ceil(scene.logicalW * bs)
    const h = Math.ceil(scene.logicalH * bs)
    base.width = overlay.width = w
    base.height = overlay.height = h
    const ctx = base.getContext('2d')
    if (!ctx) return
    ctx.setTransform(bs, 0, 0, bs, 0, 0)
    scene.drawBase(ctx)

    // Gentle fade when what is shown changes (wing or filter), not on zoom
    if (prevSceneKey.current && prevSceneKey.current !== sceneKey && !prefersReducedMotion()) {
      base.animate?.([{ opacity: 0.3 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' })
    }
    prevSceneKey.current = sceneKey
  }, [scene, bs, sceneKey])

  // ── Hover lift, selection ring, keyboard focus: a thin overlay, repainted on its own ──
  useEffect(() => {
    const overlay = overlayRef.current
    if (!overlay || scene.empty) return
    const ctx = overlay.getContext('2d')
    if (!ctx) return
    const paint = (lift: number) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, overlay.width, overlay.height)
      ctx.setTransform(bs, 0, 0, bs, 0, 0)
      scene.drawOverlay(ctx, { hoverId, lift, selectedId, focusId })
    }
    if (!hoverId || prefersReducedMotion()) { paint(1); return }
    let raf = 0
    const start = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 140)
      paint(1 - Math.pow(1 - t, 3))
      if (t < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [scene, bs, hoverId, selectedId, focusId])

  // ── Zoom (keeps the point under the cursor in place) ──
  const zoomAt = (nextZoom: number, cx?: number, cy?: number) => {
    const vp = viewportRef.current
    const overlay = overlayRef.current
    if (!vp || !overlay) return
    const { zoom: z0, scale: s0, fit: f0 } = live.current
    const z = clamp(f0 * nextZoom, MIN_SCALE, MAX_SCALE) / f0
    if (Math.abs(z - z0) < 1e-6) return
    const vr = vp.getBoundingClientRect()
    const or = overlay.getBoundingClientRect()
    const ax = cx ?? vr.left + vr.width / 2
    const ay = cy ?? vr.top + vr.height / 2
    anchor.current = { lx: (ax - or.left) / s0, ly: (ay - or.top) / s0, vx: ax - vr.left, vy: ay - vr.top }
    setZoom(z)
  }
  useLayoutEffect(() => {
    const a = anchor.current
    const vp = viewportRef.current
    if (!a || !vp) return
    vp.scrollLeft = a.lx * scale - a.vx
    vp.scrollTop = a.ly * scale - a.vy
    anchor.current = null
  }, [scale])

  // Ctrl / ⌘ + wheel zooms; a plain wheel still scrolls the page or the view as usual
  useEffect(() => {
    const vp = viewportRef.current
    if (!vp) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      zoomAt(live.current.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX, e.clientY)
    }
    vp.addEventListener('wheel', onWheel, { passive: false })
    return () => vp.removeEventListener('wheel', onWheel)
  }, [scene.empty])

  // ── Pointer ──
  const toLogical = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = overlayRef.current!.getBoundingClientRect()
    return [((e.clientX - r.left) * scene.logicalW) / r.width, ((e.clientY - r.top) * scene.logicalH) / r.height]
  }

  const onMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const tip = tooltipRef.current
    if (tip) { tip.style.left = `${e.clientX + 14}px`; tip.style.top = `${e.clientY - 10}px` } // moved directly: no re-render
    if (drag.current.moved) return
    const id = scene.hitTest(...toLogical(e))
    if (id !== hoverIdRef.current) { hoverIdRef.current = id; setHoverId(id); setTipPos({ x: e.clientX, y: e.clientY }) }
    e.currentTarget.style.cursor = id ? 'pointer' : 'default'
  }
  const onMouseLeave = () => { hoverIdRef.current = null; setHoverId(null) }
  const onClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (drag.current.moved) return
    const id = scene.hitTest(...toLogical(e))
    if (id) { setFocusId(id); onSelect(id) }
  }

  // Drag to pan when the picture is larger than the view
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const vp = viewportRef.current
    if (!vp || e.pointerType !== 'mouse' || e.button !== 0) return
    if (vp.scrollWidth <= vp.clientWidth && vp.scrollHeight <= vp.clientHeight) return
    drag.current = { active: true, startX: e.clientX, startY: e.clientY, left: vp.scrollLeft, top: vp.scrollTop, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current
    const vp = viewportRef.current
    if (!d.active || !vp) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (!d.moved && Math.abs(dx) + Math.abs(dy) > 4) {
      d.moved = true
      hoverIdRef.current = null
      setHoverId(null)
      e.currentTarget.style.cursor = 'grabbing'
    }
    if (d.moved) { vp.scrollLeft = d.left - dx; vp.scrollTop = d.top - dy }
  }
  const endDrag = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drag.current.active) return
    drag.current.active = false
    e.currentTarget.style.cursor = 'default'
    setTimeout(() => { drag.current.moved = false }, 0) // after the click event that follows a drag
  }

  // ── Keyboard ──
  const ensureVisible = (id: string) => {
    const vp = viewportRef.current
    const b = scene.box(id)
    if (!vp || !b) return
    const m = 28
    const left = b.left * scale, right = b.right * scale, top = b.top * scale, bottom = b.bottom * scale
    if (left < vp.scrollLeft + m) vp.scrollLeft = left - m
    else if (right > vp.scrollLeft + vp.clientWidth - m) vp.scrollLeft = right - vp.clientWidth + m
    if (top < vp.scrollTop + m) vp.scrollTop = top - m
    else if (bottom > vp.scrollTop + vp.clientHeight - m) vp.scrollTop = bottom - vp.clientHeight + m
  }
  const moveFocus = (dr: number, dc: number) => {
    const nav = scene.nav
    if (nav.length === 0) return
    const cur = scene.navPos.get(focusId ?? selectedId ?? '')
    let r: number, c: number
    if (!cur) { r = nav.length - 1; c = 0 } // start at the top-left item
    else { r = clamp(cur[0] + dr, 0, nav.length - 1); c = clamp(cur[1] + dc, 0, nav[r].length - 1) }
    const id = nav[r][c]
    setFocusId(id)
    ensureVisible(id)
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    const keys: Record<string, () => void> = {
      ArrowRight: () => moveFocus(0, 1),
      ArrowLeft: () => moveFocus(0, -1),
      ArrowUp: () => moveFocus(1, 0),
      ArrowDown: () => moveFocus(-1, 0),
      Home: () => moveFocus(0, -999),
      End: () => moveFocus(0, 999),
      Enter: () => { if (focusId && scene.navPos.has(focusId)) onSelect(focusId) },
      ' ': () => { if (focusId && scene.navPos.has(focusId)) onSelect(focusId) },
      Escape: () => setFocusId(null),
      '+': () => zoomAt(live.current.zoom * 1.2),
      '=': () => zoomAt(live.current.zoom * 1.2),
      '-': () => zoomAt(live.current.zoom / 1.2),
      '0': () => { setZoom(1); viewportRef.current?.scrollTo(0, 0) },
    }
    const handler = keys[e.key]
    if (handler) { e.preventDefault(); handler() }
  }

  const tip = hoverId && hoverId !== selectedId ? tooltip(hoverId) : null

  return (
    <div ref={outerRef} className="bv-stage">
      <div className="bv-stage-bar">
        <div>
          <span className="bv-stage-title">{title}</span>
          <span className="bv-stage-meta">{meta}</span>
        </div>
        {!scene.empty && (
          <div className="bv-zoom" role="group" aria-label="Zoom">
            <button type="button" className="bv-zoom-btn" aria-label="Zoom out" title="Zoom out (−)" onClick={() => zoomAt(live.current.zoom / 1.25)}>−</button>
            <span className="bv-zoom-level">{Math.round(scale * 100)}%</span>
            <button type="button" className="bv-zoom-btn" aria-label="Zoom in" title="Zoom in (+). Ctrl + scroll also zooms" onClick={() => zoomAt(live.current.zoom * 1.25)}>+</button>
            <Button size="sm" title="Fit to width (0)" onClick={() => { setZoom(1); viewportRef.current?.scrollTo(0, 0) }}>Fit</Button>
          </div>
        )}
      </div>

      {scene.empty ? (
        <div className="bv-empty">{empty}</div>
      ) : (
        <div
          ref={viewportRef}
          tabIndex={0}
          role="application"
          aria-label={ariaLabel}
          onKeyDown={onKeyDown}
          onBlur={() => setFocusId(null)}
          className="bv-viewport"
          // rounded up: a view a fraction of a pixel shorter than the picture showed a scroll bar, which took width, which showed a second one
          style={{ height: `min(${Math.ceil(scene.logicalH * scale)}px, 78svh)` }}
        >
          <div className="bv-scene" style={{ width: scene.logicalW * scale, height: scene.logicalH * scale }}>
            <canvas ref={baseRef} aria-hidden="true" className="bv-layer" />
            <canvas
              ref={overlayRef}
              aria-hidden="true"
              className="bv-layer bv-layer-hit"
              onMouseMove={onMouseMove}
              onMouseLeave={onMouseLeave}
              onClick={onClick}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            />
          </div>
        </div>
      )}
      <div aria-live="polite" className="sr-only">{focusId && scene.navPos.has(focusId) ? announce(focusId) : ''}</div>

      {legend}

      {/* Hover tooltip (positioned directly on mouse move, so moving the mouse never re-renders the page). Touch users tap an item to open it. */}
      {tip && (
        <div ref={tooltipRef} className="bv-tooltip" style={{ ...tip.style, left: tipPos.x + 14, top: tipPos.y - 10 }}>
          {tip.body}
        </div>
      )}
    </div>
  )
}
