'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui'
import { useTheme } from '@/lib/client/theme'
import { computePortalTowerDimensions, drawPortalTower, type PortalTowerFloor } from './portal-tower-draw'

interface PortalTowerCanvasProps {
  wingTitle: string
  floors: PortalTowerFloor[]
  buyerUnitId: string
  constructedFloors: number
  plinthCompleted: boolean
}

export default function PortalTowerCanvas({
  wingTitle,
  floors,
  buyerUnitId,
  constructedFloors,
  plinthCompleted,
}: PortalTowerCanvasProps) {
  const theme = useTheme()
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [containerW, setContainerW] = useState(0)
  const [zoom, setZoom] = useState(1)

  const dims = useMemo(() => computePortalTowerDimensions(floors), [floors])

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setContainerW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const fit = containerW > 0 ? Math.min(1, containerW / dims.logicalW) : 1
  const scale = Math.min(2, Math.max(0.35, fit * zoom))

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || dims.visible.length === 0) return
    const dpr = typeof window === 'undefined' ? 1 : Math.min(2.5, window.devicePixelRatio || 1)
    const bs = Math.max(1, scale) * dpr
    canvas.width = Math.ceil(dims.logicalW * bs)
    canvas.height = Math.ceil(dims.logicalH * bs)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(bs, 0, 0, bs, 0, 0)
    ctx.clearRect(0, 0, dims.logicalW, dims.logicalH)
    drawPortalTower(ctx, {
      floors,
      buyerUnitId,
      constructedFloors,
      plinthCompleted,
    }, theme)
  }, [dims, floors, buyerUnitId, constructedFloors, plinthCompleted, scale, theme])

  return (
    <div ref={wrapRef} className="portal-tower-wrap">
      <div className="portal-tower-bar">
        <div>
          <span className="font-semibold">{wingTitle}</span>
          <span className="text-sm text-muted ml-2">
            {constructedFloors} of {dims.visible.filter((f) => f.floorNumber > 0).length || dims.visible.length} floors built
          </span>
        </div>
        <div className="row">
          <Button size="xs" onClick={() => setZoom((z) => Math.max(0.6, z / 1.2))}>−</Button>
          <span className="text-xs text-muted">{Math.round(scale * 100)}%</span>
          <Button size="xs" onClick={() => setZoom((z) => Math.min(2, z * 1.2))}>+</Button>
          <Button size="xs" onClick={() => setZoom(1)}>Fit</Button>
        </div>
      </div>

      <div className="portal-tower-viewport">
        <div className="portal-tower-scene" style={{ width: Math.round(dims.logicalW * scale), height: Math.round(dims.logicalH * scale) }}>
          <canvas
            ref={canvasRef}
            className="portal-tower-canvas"
            aria-label={`3D construction view of ${wingTitle}`}
          />
        </div>
      </div>

      <div className="portal-tower-legend">
        <span><span className="portal-swatch portal-swatch-done" />Constructed floors</span>
        <span><span className="portal-swatch portal-swatch-active" />Current active slab</span>
        <span><span className="portal-swatch portal-swatch-pending" />Pending (blueprint)</span>
        <span><span className="portal-swatch portal-swatch-home" />Your flat</span>
      </div>
    </div>
  )
}
