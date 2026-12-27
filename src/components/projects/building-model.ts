import type { CSSProperties } from 'react'
import { ON_HOLD_STATUS, UNIT_STATUS, UNIT_STATUS_ORDER, unitColors, unitStatusLabel, isUnsold, type BlockColor } from '@/lib/status'
import type { Theme } from '@/lib/theme'

// ─── Data shapes returned by /api/projects/[id]/building-view ────────────────

export interface UnitData {
  id: string
  unitNumber: string
  configuration: string
  category: string
  carpetAreaSqft: number
  builtupAreaSqft: number | null
  floorPlanUrl: string | null
  /** The unit's status, or ON_HOLD while a new sale of it waits for approval */
  status: string
  /** That new sale, for someone who may see it */
  requestId: string | null
  saleId: string | null
  saleNumber: string | null
  saleStatus: string | null
  agreementValue: number | null
  buyerName: string | null
  /** Who booked it, for a unit marked Booked by hand (it has no sale). */
  bookedByName: string | null
  bookedByMobile: string | null
  /** Counts only: the inquiries themselves are loaded when the unit is selected. */
  inquiryCount: number
  openInquiries: number
  /** An open quote is expired or expires within a few days. */
  quoteExpiring: boolean
}

export interface FloorData {
  id: string
  floorNumber: number
  units: UnitData[]
}

export interface WingData {
  id: string
  name: string
  totalFloors: number
  floors: FloorData[]
}

// ─── Colours and filters (labels and colours come from lib/status.ts so every screen agrees) ──

/** The statuses a unit can be filtered by, in order (On hold is offered only when there is one). */
export const FILTER_STATUSES: string[] = UNIT_STATUS_ORDER.flatMap((s) => (s === 'AVAILABLE' || s === 'NOT_FOR_SALE' ? [] : s === 'INQUIRY_RECEIVED' ? [s, ON_HOLD_STATUS] : [s]))

const DEFAULT_COLOR: Record<Theme, BlockColor> = {
  dark: { fill: '#1c1917', stroke: '#71717a', top: '#9ca3af', soft: '#1c1917', ink: '#9ca3af' },
  light: { fill: '#a8a29e', stroke: '#57534e', top: '#6b645f', soft: '#e7e5e4', ink: '#44403c' },
}

export const getStatusColor = (status: string, theme: Theme): BlockColor => unitColors(theme)[status] ?? DEFAULT_COLOR[theme]
export const statusName = (status: string) => (status in UNIT_STATUS ? unitStatusLabel(status) : 'Unknown')

// 'UNSOLD' is a quick filter covering Available + Inquiry Received
export const statusMatches = (filter: string, status: string) =>
  filter === 'ALL' || (filter === 'UNSOLD' ? isUnsold(status) : status === filter)

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Custom properties that tint an element in a status colour (read by building.css). */
export const tintOf = (c: BlockColor): CSSProperties =>
  ({ '--tint-top': c.top, '--tint-stroke': c.stroke, '--tint-soft': c.soft, '--tint-ink': c.ink } as CSSProperties)
export const tint = (status: string, theme: Theme): CSSProperties => tintOf(getStatusColor(status, theme))
