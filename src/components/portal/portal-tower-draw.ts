import { drawTile, FLOOR_GAP, GAP, TH, TD, TW, tileDepth } from '@/components/projects/building-draw'
import { scenePalette, type ScenePalette } from '@/components/projects/scene-palette'
import type { Theme } from '@/lib/theme'

export interface PortalFloorUnit {
  id: string
  unitNumber: string
  configuration: string
  category: string
  carpetAreaSqft: number
}

export interface PortalTowerFloor {
  floorNumber: number
  units: PortalFloorUnit[]
}

export interface PortalTowerSceneInput {
  floors: PortalTowerFloor[]
  buyerUnitId: string
  constructedFloors: number
  plinthCompleted: boolean
}

const HW = TW / 2
const QH = TH / 2

function drawBlueprintTile(
  ctx: CanvasRenderingContext2D,
  pal: ScenePalette['tower'],
  x: number,
  y: number,
  category: string,
  isBuyerHome: boolean,
) {
  const depth = tileDepth(category)
  ctx.save()
  ctx.setLineDash(isBuyerHome ? [] : [5, 4])
  const stroke = isBuyerHome ? pal.homeLine : pal.pendingLine
  const fillTop = isBuyerHome ? pal.homeTop : pal.pendingTop
  const fillSide = isBuyerHome ? pal.homeSide : pal.pendingSide

  // Top diamond
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + HW, y - QH)
  ctx.lineTo(x + TW, y)
  ctx.lineTo(x + HW, y + QH)
  ctx.closePath()
  ctx.fillStyle = fillTop
  ctx.fill()
  ctx.strokeStyle = stroke
  ctx.lineWidth = isBuyerHome ? 2 : 1
  ctx.stroke()

  // Left face
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + HW, y + QH)
  ctx.lineTo(x + HW, y + QH + depth)
  ctx.lineTo(x, y + depth)
  ctx.closePath()
  ctx.fillStyle = fillSide
  ctx.fill()
  ctx.stroke()

  // Right face
  ctx.beginPath()
  ctx.moveTo(x + HW, y + QH)
  ctx.lineTo(x + TW, y)
  ctx.lineTo(x + TW, y + depth)
  ctx.lineTo(x + HW, y + QH + depth)
  ctx.closePath()
  ctx.fillStyle = fillSide
  ctx.fill()
  ctx.stroke()

  ctx.restore()
}

export function computePortalTowerDimensions(floors: PortalTowerFloor[]) {
  const visible = floors.filter((f) => f.units.length > 0).sort((a, b) => a.floorNumber - b.floorNumber)
  const rowStep = QH + TD + FLOOR_GAP
  const widest = Math.max(...visible.map((f) => f.units.length), 3)
  const logicalW = Math.max(640, widest * (TW + GAP) + 220)
  const logicalH = Math.max(360, visible.length * rowStep + 180)
  return { visible, rowStep, widest, logicalW, logicalH }
}

/**
 * Draw the customer-facing 3D isometric tower:
 *   - Completed floors (`<= constructedFloors`): solid lit architectural blocks
 *   - Active slab (`constructedFloors + 1` when plinth is done): amber construction deck
 *   - Pending upper floors: translucent cyan blueprint wireframe blocks
 *   - Buyer's own flat: highlighted with an emerald badge ("YOUR HOME · <unitNumber>")
 * Zero information about other buyers or other units' booking statuses is rendered.
 */
export function drawPortalTower(ctx: CanvasRenderingContext2D, input: PortalTowerSceneInput, theme: Theme) {
  const pal = scenePalette(theme)
  const { visible, rowStep, widest, logicalW } = computePortalTowerDimensions(input.floors)
  if (visible.length === 0) return

  const rowWidth = widest * (TW + GAP) - GAP
  const originX = 100 + (logicalW - 100 - widest * (TW + GAP)) / 2
  const originY = 70 + visible.length * rowStep
  const baseY = originY + QH + TD

  // Ground shadow
  const radius = (rowWidth + 140) / 2
  ctx.save()
  ctx.translate(originX + rowWidth / 2, baseY + 16)
  ctx.scale(1, 0.14)
  const shadow = ctx.createRadialGradient(0, 0, radius * 0.2, 0, 0, radius)
  shadow.addColorStop(0, pal.groundShadow)
  shadow.addColorStop(1, pal.shadowEnd)
  ctx.fillStyle = shadow
  ctx.beginPath()
  ctx.arc(0, 0, radius, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  // Plinth base
  ctx.save()
  ctx.fillStyle = input.plinthCompleted ? pal.tower.plinth : pal.tower.plinthPending
  ctx.strokeStyle = input.plinthCompleted ? pal.tower.plinthEdge : pal.tower.plinthPendingEdge
  if (!input.plinthCompleted) ctx.setLineDash([6, 4])
  ctx.beginPath()
  ctx.roundRect(originX - 16, baseY + 2, rowWidth + 32, 10, 4)
  ctx.fill()
  ctx.stroke()
  ctx.restore()

  const activeFloor = input.plinthCompleted ? input.constructedFloors + 1 : 0
  let homeCallout: { x: number; y: number; unitNumber: string } | null = null

  visible.forEach((floor, rowIdx) => {
    const y = originY - rowIdx * rowStep
    const isConstructed = floor.floorNumber === 0
      ? input.plinthCompleted
      : floor.floorNumber <= input.constructedFloors
    const isActiveDeck = !isConstructed && floor.floorNumber === activeFloor

    // Floor label on the left
    const lx = originX - 16
    const ly = y + TH / 4 + TD / 2
    ctx.save()
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    ctx.font = '700 11px Inter, sans-serif'
    ctx.fillStyle = isConstructed ? pal.tower.floorDone : isActiveDeck ? pal.tower.floorActive : pal.tower.floorPending
    ctx.fillText(floor.floorNumber === 0 ? 'G' : `F${floor.floorNumber}`, lx, ly - 4)
    ctx.font = '600 9px Inter, sans-serif'
    ctx.fillStyle = isConstructed ? pal.tower.noteDone : isActiveDeck ? pal.tower.noteActive : pal.tower.notePending
    ctx.fillText(isConstructed ? 'built' : isActiveDeck ? 'in progress' : 'pending', lx, ly + 7)
    ctx.restore()

    floor.units.forEach((unit, colIdx) => {
      const x = originX + colIdx * (TW + GAP)
      const isHome = unit.id === input.buyerUnitId

      if (isConstructed) {
        drawTile(
          ctx,
          pal,
          x,
          y,
          isHome ? pal.tower.homeDone : pal.tower.done,
          isHome,
          unit.category,
          { windows: 3, lit: isHome },
        )
      } else if (isActiveDeck) {
        drawTile(
          ctx,
          pal,
          x,
          y,
          isHome ? pal.tower.homePending : pal.tower.active,
          isHome,
          unit.category,
          { windows: 3, lit: false },
        )
      } else {
        drawBlueprintTile(ctx, pal.tower, x, y, unit.category, isHome)
      }

      // Unit number label only on the buyer's own flat (privacy-safe)
      if (isHome) {
        homeCallout = { x: x + HW, y: y - QH - 12, unitNumber: unit.unitNumber }
        ctx.save()
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.font = 'bold 12px Inter, sans-serif'
        ctx.fillStyle = '#ffffff'
        ctx.fillText(unit.unitNumber, x + HW, y - 3)
        ctx.font = '10px Inter, sans-serif'
        ctx.fillStyle = '#d1fae5'
        ctx.fillText('Your Flat', x + HW, y + 9)
        ctx.restore()
      }
    })
  })

  // Draw floating callout pill above the buyer's flat last so higher floors never cover it
  if (homeCallout) {
    const { x, y, unitNumber } = homeCallout as { x: number; y: number; unitNumber: string }
    const text = `YOUR HOME · ${unitNumber}`
    ctx.save()
    ctx.font = 'bold 11px Inter, sans-serif'
    const padX = 10
    const w = ctx.measureText(text).width + padX * 2
    const h = 22
    const bx = x - w / 2
    const by = y - h
    ctx.fillStyle = '#065f46'
    ctx.strokeStyle = '#34d399'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.roundRect(bx, by, w, h, 6)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#ecfdf5'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, x, by + h / 2 + 0.5)
    ctx.restore()
  }
}
