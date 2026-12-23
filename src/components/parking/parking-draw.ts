import { parkingColor } from '@/lib/status'
import type { Theme } from '@/lib/theme'
import { scenePalette } from '@/components/projects/scene-palette'
import type { StageOverlay } from '@/components/projects/IsoStage'

/**
 * The car park in 3D: each level is a deck slab seen from the front and a little above, the decks stacked one over the other with
 * pillars between them. A deck holds its spaces in rows of bays, two rows facing each other across a driveway. A taken space (sold or
 * allotted) has a car on it in the status colour, so the status reads by shape as well as colour; a free space is an empty green bay.
 *
 * A point on a deck is (x across, z into the deck). On screen it is drawn at (x + z·k, −z·s) from the deck's front-left corner.
 * On a narrow screen (compact) the rows are shorter and the decks are seen more from above, so the car park is narrower.
 */

export const BW = 40 // bay width (across)
export const BL = 58 // bay length (into the deck)
export const DW = 40 // driveway width
const M = 12 // deck margin around the bays
const VIEW = { k: 0.6, s: 0.42, labelW: 128 } // k: how far a step into the deck moves right on screen; s: ... and up
const COMPACT = { k: 0.3, s: 0.5, labelW: 84 }
const T = 9 // slab thickness
const GAP = 46 // clear height between one deck and the next
const CAR_H = 12 // height of a car (body and cabin)
const PAD = 24
const MAX_PER_ROW = 12

export type SlotState = 'AVAILABLE' | 'SOLD' | 'ALLOTTED'
export interface BaySlot { id: string; number: string; status: SlotState }
export interface LevelInput { label: string; slots: BaySlot[] }

type Pt = [number, number]

export interface Bay {
  slot: BaySlot
  deck: number
  row: number // row of bays on its deck, 0 = the front row
  col: number
  matched: boolean
  floor: Pt[] // the bay's outline on the deck (what you click on a free space)
  car: Pt[] | null // the car's roof (a taken space can also be clicked on its car)
  label: Pt // where the number is written
}

export interface Deck {
  label: string
  k: number // the view (see VIEW)
  s: number
  free: number
  total: number
  ox: number // screen position of the deck's front-left corner
  oy: number
  width: number // across
  depth: number // into the deck
  rows: number
}

export interface ParkingLayout {
  empty: boolean
  logicalW: number
  logicalH: number
  decks: Deck[] // lowest first
  bays: Bay[] // in draw order: lowest deck first, back row first, left to right
  bayById: Map<string, Bay>
  nav: string[][] // matched bays per row, from the front row of the lowest deck up, for the keyboard
  navPos: Map<string, [number, number]>
  filtered: boolean // a filter leaves some spaces out: the ones it keeps are outlined so they stand out
}

/**
 * How many bays a row holds: two rows across a driveway for a small level, never more than 12 in a row. Compact: about as many
 * rows as bays in a row, which keeps a big level narrow.
 */
export const baysPerRow = (n: number, compact = false) =>
  Math.max(1, Math.min(compact ? 8 : MAX_PER_ROW, Math.ceil(n / 2), compact ? Math.round(Math.sqrt(1.2 * n)) : MAX_PER_ROW))

/** Where a bay row starts, into the deck: rows come in pairs (row, driveway, row). */
const rowZ = (row: number) => M + Math.floor(row / 2) * (2 * BL + DW) + (row % 2) * (BL + DW)

/**
 * The car park laid out: a level with no space that matches the filters is left out; the spaces that do not match are kept on
 * their level but dimmed (as the floors and units of the building view are).
 */
export function computeParkingLayout(levels: LevelInput[], matches: (s: BaySlot) => boolean, compact = false): ParkingLayout {
  const { k: K, s: S, labelW: LABEL_W } = compact ? COMPACT : VIEW
  const visible = levels.filter((l) => l.slots.some(matches))
  const shapes = visible.map((l) => {
    const per = baysPerRow(l.slots.length, compact)
    const rows = Math.ceil(l.slots.length / per)
    const pairs = Math.ceil(rows / 2)
    return { per, rows, width: per * BW + 2 * M, depth: pairs * (2 * BL + DW) - (rows % 2 === 1 ? BL : 0) + 2 * M }
  })
  const maxRight = Math.max(0, ...shapes.map((s) => s.width + s.depth * K))
  const logicalW = Math.max(compact ? 320 : 560, Math.ceil(LABEL_W + maxRight + 2 * PAD))
  // Heights from the bottom: each deck's front edge, and the clear space above it up to the next deck
  const stack = shapes.reduce((h, s, i) => h + s.depth * S + T + (i < shapes.length - 1 ? GAP : CAR_H + 8), 0)
  const logicalH = Math.max(320, Math.ceil(stack + 2 * PAD + 40))

  const decks: Deck[] = []
  const bays: Bay[] = []
  const bayById = new Map<string, Bay>()
  const nav: string[][] = []
  const navPos = new Map<string, [number, number]>()

  let frontY = logicalH - PAD - 26 // the lowest deck's top front edge (room below for its slab and shadow)
  visible.forEach((level, d) => {
    const shape = shapes[d]
    const ox = PAD + LABEL_W
    const oy = frontY
    const at = (x: number, z: number): Pt => [ox + x + z * K, oy - z * S]
    decks.push({ label: level.label, k: K, s: S, free: level.slots.filter((s) => s.status === 'AVAILABLE').length, total: level.slots.length, ox, oy, width: shape.width, depth: shape.depth, rows: shape.rows })

    const byRow: Bay[][] = Array.from({ length: shape.rows }, () => [])
    level.slots.forEach((slot, i) => {
      const row = Math.floor(i / shape.per)
      const col = i % shape.per
      const x = M + col * BW
      const z = rowZ(row)
      const floor = [at(x, z), at(x + BW, z), at(x + BW, z + BL), at(x, z + BL)]
      const taken = slot.status !== 'AVAILABLE'
      const lift = (p: Pt): Pt => [p[0], p[1] - CAR_H]
      const car = taken ? [at(x + 6, z + 8), at(x + BW - 6, z + 8), at(x + BW - 6, z + BL - 8), at(x + 6, z + BL - 8)].map(lift) : null
      const c = at(x + BW / 2, z + BL / 2)
      byRow[row].push({ slot, deck: d, row, col, matched: matches(slot), floor, car, label: taken ? [c[0], c[1] - CAR_H] : c })
    })
    // Draw order: the back row first, so the cars in front are drawn over the ones behind
    for (let r = byRow.length - 1; r >= 0; r--) for (const b of byRow[r]) { bays.push(b); bayById.set(b.slot.id, b) }
    for (const row of byRow) {
      const ids = row.filter((b) => b.matched).map((b) => b.slot.id)
      if (ids.length === 0) continue
      ids.forEach((id, c) => navPos.set(id, [nav.length, c]))
      nav.push(ids)
    }
    frontY = oy - shape.depth * S - T - GAP
  })

  return { empty: decks.length === 0, logicalW, logicalH, decks, bays, bayById, nav, navPos, filtered: bays.some((b) => !b.matched) }
}

// ─── Hit testing ─────────────────────────────────────────────────────────────

function inside(px: number, py: number, pts: Pt[]) {
  let hit = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j]
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

/** The bay under a point: the front-most one, as that is the one drawn on top. A car can be clicked on its roof as well. */
export function hitTestParking(layout: ParkingLayout, px: number, py: number): Bay | null {
  for (let i = layout.bays.length - 1; i >= 0; i--) {
    const b = layout.bays[i]
    if ((b.car && inside(px, py, b.car)) || inside(px, py, b.floor)) return b
  }
  return null
}

/** The area a bay and its car take on screen. */
export function bayBox(b: Bay) {
  const pts = [...b.floor, ...(b.car ?? [])]
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1])
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys) - 6, bottom: Math.max(...ys) + 6 }
}

// ─── Drawing ─────────────────────────────────────────────────────────────────

function path(ctx: CanvasRenderingContext2D, pts: Pt[]) {
  ctx.beginPath()
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
  ctx.closePath()
}

/** A slab: its top, its front edge and its right edge. */
function drawSlab(ctx: CanvasRenderingContext2D, deck: Deck, theme: Theme) {
  const pal = scenePalette(theme).parking
  const at = (x: number, z: number): Pt => [deck.ox + x + z * deck.k, deck.oy - z * deck.s]
  const [a, b, c, d] = [at(0, 0), at(deck.width, 0), at(deck.width, deck.depth), at(0, deck.depth)]
  const down = (p: Pt): Pt => [p[0], p[1] + T]
  ctx.fillStyle = pal.slabFront
  path(ctx, [a, b, down(b), down(a)]); ctx.fill()
  ctx.fillStyle = pal.slabSide
  path(ctx, [b, c, down(c), down(b)]); ctx.fill()
  const top = ctx.createLinearGradient(0, d[1], 0, a[1])
  top.addColorStop(0, pal.deck[0])
  top.addColorStop(1, pal.deck[1])
  ctx.fillStyle = top
  path(ctx, [a, b, c, d]); ctx.fill()
  ctx.strokeStyle = pal.deckEdge
  ctx.lineWidth = 1
  ctx.stroke()

  // Driveways: darker lanes with a dashed centre line
  for (let pair = 0; pair * 2 < deck.rows; pair++) {
    const z0 = rowZ(pair * 2) + BL
    const lane = [at(M, z0), at(deck.width - M, z0), at(deck.width - M, z0 + DW), at(M, z0 + DW)]
    ctx.fillStyle = pal.lane
    path(ctx, lane); ctx.fill()
    const [m0, m1] = [at(M + 6, z0 + DW / 2), at(deck.width - M - 6, z0 + DW / 2)]
    ctx.save()
    ctx.setLineDash([7, 6])
    ctx.strokeStyle = pal.laneLine
    ctx.lineWidth = 1.2
    ctx.beginPath(); ctx.moveTo(m0[0], m0[1]); ctx.lineTo(m1[0], m1[1]); ctx.stroke()
    ctx.restore()
  }
}

/** A box standing on the deck: its front, its right side and its top, from deck point (x0, z0) to (x1, z1), between heights h0 and h1. */
function drawBox(ctx: CanvasRenderingContext2D, at: (x: number, z: number) => Pt, x0: number, z0: number, x1: number, z1: number, h0: number, h1: number, top: string, front: string, side: string) {
  const up = (p: Pt, h: number): Pt => [p[0], p[1] - h]
  const fl = at(x0, z0), fr = at(x1, z0), br = at(x1, z1), bl = at(x0, z1)
  ctx.fillStyle = front
  path(ctx, [up(fl, h0), up(fr, h0), up(fr, h1), up(fl, h1)]); ctx.fill()
  ctx.fillStyle = side
  path(ctx, [up(fr, h0), up(br, h0), up(br, h1), up(fr, h1)]); ctx.fill()
  ctx.fillStyle = top
  path(ctx, [up(fl, h1), up(fr, h1), up(br, h1), up(bl, h1)]); ctx.fill()
}

/** A car parked in a bay, nose towards the driveway. */
export function drawCar(ctx: CanvasRenderingContext2D, bay: Bay, deck: Deck, theme: Theme, lift = 0) {
  const c = parkingColor(theme, bay.slot.status)
  const at = (x: number, z: number): Pt => [deck.ox + x + z * deck.k, deck.oy - z * deck.s - lift]
  const x = M + bay.col * BW
  const z = rowZ(bay.row)
  const facesBack = bay.row % 2 === 0 // front rows face the driveway behind them
  // body
  drawBox(ctx, at, x + 6, z + 8, x + BW - 6, z + BL - 8, 0, 7, c.top, c.stroke, c.fill)
  // cabin, set back from the nose, with dark glass
  const [c0, c1] = facesBack ? [z + 14, z + BL - 22] : [z + 22, z + BL - 14]
  drawBox(ctx, at, x + 9, c0, x + BW - 9, c1, 7, CAR_H, c.top, ...scenePalette(theme).parking.glass)
}

function drawBayFloor(ctx: CanvasRenderingContext2D, bay: Bay, theme: Theme) {
  const pal = scenePalette(theme).parking
  if (bay.slot.status === 'AVAILABLE') {
    // a free space is painted green, edge and all, so it reads as clearly as a car does
    ctx.fillStyle = pal.freeBay
    path(ctx, bay.floor); ctx.fill()
    ctx.save()
    ctx.lineJoin = 'round'
    ctx.strokeStyle = parkingColor(theme, 'AVAILABLE').stroke
    ctx.lineWidth = 1.4
    path(ctx, insetQuad(bay.floor, 3)); ctx.stroke()
    ctx.restore()
  }
  // White lines on three sides; the side on the driveway is open
  const [fl, fr, br, bl] = bay.floor
  const open = bay.row % 2 === 0 ? 'back' : 'front'
  ctx.strokeStyle = pal.bayLine
  ctx.lineWidth = 1.2
  ctx.beginPath()
  if (open === 'back') { ctx.moveTo(bl[0], bl[1]); ctx.lineTo(fl[0], fl[1]); ctx.lineTo(fr[0], fr[1]); ctx.lineTo(br[0], br[1]) }
  else { ctx.moveTo(fl[0], fl[1]); ctx.lineTo(bl[0], bl[1]); ctx.lineTo(br[0], br[1]); ctx.lineTo(fr[0], fr[1]) }
  ctx.stroke()
}

/** A quad pulled in towards its centre by `by` units (so an edge drawn on it stays inside the bay lines). */
function insetQuad(pts: Pt[], by: number): Pt[] {
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cy = pts.reduce((s, p) => s + p[1], 0) / pts.length
  return pts.map(([x, y]) => { const dx = cx - x, dy = cy - y, len = Math.hypot(dx, dy) || 1; return [x + (dx / len) * by, y + (dy / len) * by] })
}

/** The glow round a space a filter keeps, in its status colour. */
function drawKept(ctx: CanvasRenderingContext2D, bay: Bay, theme: Theme) {
  const c = parkingColor(theme, bay.slot.status)
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.shadowColor = c.top
  ctx.shadowBlur = 10
  ctx.strokeStyle = c.top
  ctx.lineWidth = 2
  path(ctx, insetQuad(bay.floor, 1)); ctx.stroke()
  if (bay.car) { ctx.shadowBlur = 6; path(ctx, bay.car); ctx.stroke() }
  ctx.restore()
}

function drawNumber(ctx: CanvasRenderingContext2D, bay: Bay, highlighted: boolean, dy = 0) {
  ctx.save()
  ctx.font = `700 ${highlighted ? 11 : 10}px Inter, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 3
  ctx.strokeStyle = 'rgba(2,6,23,0.85)'
  const text = fitText(ctx, bay.slot.number || '·', BW + 6)
  ctx.strokeText(text, bay.label[0], bay.label[1] + dy)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(text, bay.label[0], bay.label[1] + dy)
  ctx.restore()
}

/** Text on at most two lines of a width, the second cut with an ellipsis. */
function wrapText(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  if (ctx.measureText(text).width <= width) return [text]
  const words = text.split(/\s+/)
  let first = ''
  while (words.length > 1 && ctx.measureText(first ? `${first} ${words[0]}` : words[0]).width <= width) first = first ? `${first} ${words.shift()}` : words.shift()!
  if (!first) return [fitText(ctx, text, width)]
  return [first, fitText(ctx, words.join(' '), width)]
}

/** Text cut with an ellipsis to fit a width. */
function fitText(ctx: CanvasRenderingContext2D, text: string, width: number) {
  if (ctx.measureText(text).width <= width) return text
  let t = text
  while (t.length > 1 && ctx.measureText(`${t}…`).width > width) t = t.slice(0, -1)
  return `${t}…`
}

export function drawParkingScene(ctx: CanvasRenderingContext2D, layout: ParkingLayout, theme: Theme) {
  const pal = scenePalette(theme)
  const { decks } = layout
  if (decks.length === 0) return
  const base = decks[0]

  // Soft ground shadow under the car park
  const span = Math.max(...decks.map((d) => d.width + d.depth * d.k))
  const radius = (span + 120) / 2
  ctx.save()
  ctx.translate(base.ox + span / 2, base.oy + T + 14)
  ctx.scale(1, 0.12)
  const shadow = ctx.createRadialGradient(0, 0, radius * 0.2, 0, 0, radius)
  shadow.addColorStop(0, pal.groundShadow)
  shadow.addColorStop(1, pal.shadowEnd)
  ctx.fillStyle = shadow
  ctx.beginPath(); ctx.arc(0, 0, radius, 0, Math.PI * 2); ctx.fill()
  ctx.restore()

  decks.forEach((deck, i) => {
    // Pillars up to the deck above (drawn first, so the deck above sits on them)
    const above = decks[i + 1]
    if (above) {
      const at = (x: number, z: number): Pt => [deck.ox + x + z * deck.k, deck.oy - z * deck.s]
      const w = Math.min(deck.width, above.width), dp = Math.min(deck.depth, above.depth)
      for (const [x, z] of [[6, dp - 6], [w - 6, dp - 6], [6, 6], [w - 6, 6]] as const) {
        const [px, py] = at(x, z)
        const topY = above.oy - z * above.s + T
        const g = ctx.createLinearGradient(px - 3, 0, px + 3, 0)
        g.addColorStop(0, pal.parking.pillar[0])
        g.addColorStop(1, pal.parking.pillar[1])
        ctx.fillStyle = g
        ctx.fillRect(px - 3, topY, 6, py - topY)
      }
    }
    drawSlab(ctx, deck, theme)
    const bays = layout.bays.filter((b) => b.deck === i)
    for (const b of bays) { ctx.globalAlpha = b.matched ? 1 : 0.18; drawBayFloor(ctx, b, theme) }
    for (const b of bays) if (b.car) { ctx.globalAlpha = b.matched ? 1 : 0.18; drawCar(ctx, b, deck, theme) }
    ctx.globalAlpha = 1
    if (layout.filtered) for (const b of bays) if (b.matched) drawKept(ctx, b, theme)

    // Level name, and how many of its spaces are free
    ctx.save()
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    ctx.font = '700 12px Inter, sans-serif'
    ctx.fillStyle = pal.parking.levelLabel
    // the name on up to two lines in the room left of the deck (the room is the deck's left edge, less a margin)
    const room = deck.ox - PAD - 12
    const lines = wrapText(ctx, deck.label, room)
    const ly = deck.oy - (deck.depth * deck.s) / 2 - (lines.length - 1) * 7
    lines.forEach((line, n) => ctx.fillText(line, deck.ox - 12, ly - 7 + n * 14))
    ctx.font = '600 10px Inter, sans-serif'
    ctx.fillStyle = deck.free > 0 ? parkingColor(theme, 'AVAILABLE').ink : pal.floorNote
    ctx.fillText(deck.free > 0 ? `${deck.free} of ${deck.total} free` : 'full', deck.ox - 12, ly + 8 + (lines.length - 1) * 14)
    ctx.restore()
  })

  // Numbers last, so no car covers them
  for (const b of layout.bays) {
    ctx.globalAlpha = b.matched ? 1 : 0.3
    drawNumber(ctx, b, false)
  }
  ctx.globalAlpha = 1
}

/** What changes with the pointer: the selected ring, the keyboard focus ring, and the hovered space lighting up (its car lifting). */
export function drawParkingOverlay(ctx: CanvasRenderingContext2D, layout: ParkingLayout, s: StageOverlay, theme: Theme) {
  const pal = scenePalette(theme)
  const ring = (b: Bay, style: () => void) => {
    ctx.save()
    style()
    path(ctx, b.floor); ctx.stroke()
    if (b.car) { path(ctx, b.car); ctx.stroke() }
    ctx.restore()
  }
  const sel = s.selectedId ? layout.bayById.get(s.selectedId) : undefined
  if (sel) ring(sel, () => { ctx.lineJoin = 'round'; ctx.shadowColor = pal.ring; ctx.shadowBlur = 12; ctx.strokeStyle = pal.ring; ctx.lineWidth = 2.5 })
  const foc = s.focusId && s.focusId !== s.selectedId ? layout.bayById.get(s.focusId) : undefined
  if (foc) ring(foc, () => { ctx.setLineDash([5, 4]); ctx.strokeStyle = pal.focusRing; ctx.lineWidth = 2 })

  const hov = s.hoverId ? layout.bayById.get(s.hoverId) : undefined
  if (hov) {
    const deck = layout.decks[hov.deck]
    ctx.save()
    ctx.globalAlpha = hov.matched ? 1 : 0.6
    if (hov.car) {
      const dy = -4 * s.lift
      ctx.fillStyle = pal.contactShadow
      path(ctx, hov.floor); ctx.fill()
      drawCar(ctx, hov, deck, theme, -dy)
      drawNumber(ctx, hov, true, dy)
    } else {
      ctx.fillStyle = `rgba(${pal.parking.freeBayHover},${0.2 + 0.25 * s.lift})`
      path(ctx, hov.floor); ctx.fill()
      ctx.strokeStyle = parkingColor(theme, 'AVAILABLE').top
      ctx.lineWidth = 1.5
      ctx.stroke()
      drawNumber(ctx, hov, true)
    }
    ctx.restore()
  }
}
