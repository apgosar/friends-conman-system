/**
 * Single source of truth for every status shown in the app: labels, badge classes and chart colours.
 * Client-safe (no server imports). If you add or rename a status, change it here only.
 *
 * Unit and sale share ONE lifecycle once a sale exists:
 *   BOOKED → AGREEMENT_DONE → IN_PROGRESS → ALL_PAID → HANDOVER_COMPLETED
 * The sale status is derived (see lib/sale-lifecycle.ts) and mirrored onto the unit.
 */

import { PHONE_ERROR, normalizePhone } from '@/lib/phone'
import type { Theme } from '@/lib/theme'

export interface StatusStyle {
  label: string
  badge: string
}

// ── Sale lifecycle (also the unit's status while it has an active sale) ────────

export const SALE_LIFECYCLE = ['BOOKED', 'AGREEMENT_DONE', 'IN_PROGRESS', 'ALL_PAID', 'HANDOVER_COMPLETED'] as const
export type SaleLifecycleStatus = (typeof SALE_LIFECYCLE)[number]

export const SALE_STATUS: Record<string, StatusStyle & { description: string }> = {
  BOOKED:             { label: 'Booked',             badge: 'badge-warning', description: 'Sale created; booking amount stage. Agreement not yet signed.' },
  AGREEMENT_DONE:     { label: 'Agreement Done',     badge: 'badge-info',    description: 'Sale agreement / PAAA signed (agreement date recorded).' },
  IN_PROGRESS:        { label: 'In Progress',        badge: 'badge-primary', description: 'Agreement signed and construction-linked demands are being raised and collected.' },
  ALL_PAID:           { label: 'All Paid',           badge: 'badge-success', description: 'Every demand in the payment schedule is fully paid.' },
  HANDOVER_COMPLETED: { label: 'Handover Completed', badge: 'badge-muted',   description: 'Possession handed over to the buyer (handover date recorded).' },
  CANCELLED:          { label: 'Cancelled',          badge: 'badge-danger',  description: 'Sale cancelled; the unit was released.' },
  SWITCHED:           { label: 'Switched',           badge: 'badge-orange',  description: 'The buyer moved to another unit; this one was released.' }, // stored as CANCELLED: see shownSaleStatus in lib/sales/closing.ts
}

/** The same stages in a buyer's words (Customer Portal). */
export const BUYER_SALE_STATUS: Record<string, StatusStyle> = {
  BOOKED:             { label: 'Booked',           badge: SALE_STATUS.BOOKED.badge },
  AGREEMENT_DONE:     { label: 'Agreement signed', badge: SALE_STATUS.AGREEMENT_DONE.badge },
  IN_PROGRESS:        { label: 'Paying in stages', badge: SALE_STATUS.IN_PROGRESS.badge },
  ALL_PAID:           { label: 'Fully paid',       badge: SALE_STATUS.ALL_PAID.badge },
  HANDOVER_COMPLETED: { label: 'Keys handed over', badge: SALE_STATUS.HANDOVER_COMPLETED.badge },
}

/** Possession documents (handover letter, NOCs) are made only for a sale that is fully paid. */
export const possessionReady = (status: string) => status === 'ALL_PAID' || status === 'HANDOVER_COMPLETED'
export const POSSESSION_NOT_READY = 'Possession documents can be made once every payment of the sale is received'

/** A new sale in a project that asks for approval (Settings), from being entered to being decided. */
export const SALE_REQUEST_STATUS: Record<string, StatusStyle> = {
  WAITING:   { label: 'Waiting for approval', badge: 'badge-warning' },
  SENT_BACK: { label: 'Sent back',            badge: 'badge-orange' },
  APPROVED:  { label: 'Approved',             badge: 'badge-success' },
  REJECTED:  { label: 'Rejected',             badge: 'badge-danger' },
  WITHDRAWN: { label: 'Withdrawn',            badge: 'badge-muted' },
}

// ── Unit status = Available / Inquiry Received, or the sale lifecycle ──────────

export const UNIT_STATUS_ORDER = ['AVAILABLE', 'INQUIRY_RECEIVED', ...SALE_LIFECYCLE, 'NOT_FOR_SALE'] as const

/**
 * Building-view colours + a distinct hex per status for charts, for each theme. fill, stroke and top are the block that is drawn;
 * soft and ink are a tag in the same colour: its background and the text on it (also a status written on the page).
 * Unsold stock is bright so it draws the eye; sold stock is deliberately muted and shares
 * one colour per stage group: Booked, Agreement/In Progress, Completed.
 */
export interface BlockColor { fill: string; stroke: string; top: string; soft: string; ink: string }
export type UnitColor = BlockColor & { hex: string }

/** On dark a tag is the block's own colours: its dark face behind, its bright top as the text. */
const onDark = <T extends { fill: string; top: string }>(c: T) => ({ ...c, soft: c.fill, ink: c.top })

const BOOKED_TONE = { fill: '#3a2c14', stroke: '#9a6f1d', top: '#b9893a' }
const SIGNED_TONE = { fill: '#1f2a44', stroke: '#3f5b94', top: '#5f7fb8' }
const DONE_TONE = { fill: '#202326', stroke: '#51565b', top: '#7b8187' }

const DARK_UNITS: Record<string, { fill: string; stroke: string; top: string; hex: string }> = {
  AVAILABLE:          { fill: '#052e16', stroke: '#16a34a', top: '#22c55e', hex: '#22c55e' },
  INQUIRY_RECEIVED:   { fill: '#134e4a', stroke: '#0d9488', top: '#14b8a6', hex: '#14b8a6' },
  ON_HOLD:            { fill: '#4a2512', stroke: '#ea580c', top: '#fb923c', hex: '#f97316' },
  BOOKED:             { ...BOOKED_TONE, hex: '#f59e0b' },
  AGREEMENT_DONE:     { ...SIGNED_TONE, hex: '#3b82f6' },
  IN_PROGRESS:        { ...SIGNED_TONE, hex: '#6366f1' },
  ALL_PAID:           { ...DONE_TONE, hex: '#06b6d4' },
  HANDOVER_COMPLETED: { ...DONE_TONE, hex: '#78716c' },
  // Common areas (refuge area, society office...). Also drawn with a hatched, low shape so it never relies on colour alone.
  NOT_FOR_SALE:       { fill: '#1e293b', stroke: '#64748b', top: '#94a3b8', hex: '#94a3b8' },
}

// On light the white unit numbers need a deeper top than on dark, and the faces are lighter so the building does not turn black
const BOOKED_LIGHT = { fill: '#a98a4e', stroke: '#6f521a', top: '#8a6420', soft: '#f6ecd6', ink: '#6b4a10' }
const SIGNED_LIGHT = { fill: '#7f97c4', stroke: '#33496f', top: '#4a659b', soft: '#e3e9f5', ink: '#2f4672' }
const DONE_LIGHT = { fill: '#9aa0a6', stroke: '#4b5055', top: '#686e74', soft: '#e9eaec', ink: '#43484d' }

const LIGHT_UNITS: Record<string, UnitColor> = {
  AVAILABLE:          { fill: '#4cae6e', stroke: '#14532d', top: '#15803d', soft: '#dcfce7', ink: '#166534', hex: '#15803d' },
  INQUIRY_RECEIVED:   { fill: '#4aa79f', stroke: '#134e4a', top: '#0f766e', soft: '#ccfbf1', ink: '#115e59', hex: '#0f766e' },
  ON_HOLD:            { fill: '#dd8a5c', stroke: '#7c2d12', top: '#c2410c', soft: '#ffedd5', ink: '#9a3412', hex: '#c2410c' },
  BOOKED:             { ...BOOKED_LIGHT, hex: '#b45309' },
  AGREEMENT_DONE:     { ...SIGNED_LIGHT, hex: '#2563eb' },
  IN_PROGRESS:        { ...SIGNED_LIGHT, hex: '#4f46e5' },
  ALL_PAID:           { ...DONE_LIGHT, hex: '#0e7490' },
  HANDOVER_COMPLETED: { ...DONE_LIGHT, hex: '#6b645f' },
  NOT_FOR_SALE:       { fill: '#a9b5c6', stroke: '#475569', top: '#64748b', soft: '#e2e8f0', ink: '#475569', hex: '#64748b' },
}

const UNIT_COLORS: Record<Theme, Record<string, UnitColor>> = {
  dark: Object.fromEntries(Object.entries(DARK_UNITS).map(([status, c]) => [status, onDark(c)])),
  light: LIGHT_UNITS,
}
/** The colour of each unit status in a theme (screens get the theme from useTheme()). */
export const unitColors = (theme: Theme) => UNIT_COLORS[theme]

/** Legend for the building view: statuses that share a colour are listed together. */
export const UNIT_COLOR_LEGEND: { label: string; statuses: string[] }[] = [
  { label: 'Available', statuses: ['AVAILABLE'] },
  { label: 'Inquiry Received', statuses: ['INQUIRY_RECEIVED'] },
  { label: 'On hold', statuses: ['ON_HOLD'] },
  { label: 'Booked', statuses: ['BOOKED'] },
  { label: 'Agreement Done / In Progress', statuses: ['AGREEMENT_DONE', 'IN_PROGRESS'] },
  { label: 'All Paid / Handover Completed', statuses: ['ALL_PAID', 'HANDOVER_COMPLETED'] },
]

export const UNIT_STATUS: Record<string, StatusStyle> = {
  AVAILABLE:        { label: 'Available',        badge: 'badge-success' },
  INQUIRY_RECEIVED: { label: 'Inquiry Received', badge: 'badge-orange' },
  ON_HOLD:          { label: 'On hold',          badge: 'badge-orange' },
  BOOKED:             { label: SALE_STATUS.BOOKED.label,             badge: SALE_STATUS.BOOKED.badge },
  AGREEMENT_DONE:     { label: SALE_STATUS.AGREEMENT_DONE.label,     badge: SALE_STATUS.AGREEMENT_DONE.badge },
  IN_PROGRESS:        { label: SALE_STATUS.IN_PROGRESS.label,        badge: SALE_STATUS.IN_PROGRESS.badge },
  ALL_PAID:           { label: SALE_STATUS.ALL_PAID.label,           badge: SALE_STATUS.ALL_PAID.badge },
  HANDOVER_COMPLETED: { label: SALE_STATUS.HANDOVER_COMPLETED.label, badge: SALE_STATUS.HANDOVER_COMPLETED.badge },
  NOT_FOR_SALE:       { label: 'Not for sale', badge: 'badge-muted' },
}

/**
 * Statuses that can be set by hand in Building Setup, for units sold before the system was used. Inquiry Received is
 * excluded because it is derived from open inquiries. A unit that has a sale always follows the sale instead.
 */
export const MANUAL_UNIT_STATUSES = ['AVAILABLE', ...SALE_LIFECYCLE] as const

/** Accepts BOOKED, "Booked", "agreement done", "AGREEMENT_DONE"… and returns the status code, or null. */
export function parseManualUnitStatus(text: string): (typeof MANUAL_UNIT_STATUSES)[number] | null {
  const key = text.trim().toUpperCase().replace(/[\s-]+/g, '_')
  return (MANUAL_UNIT_STATUSES as readonly string[]).includes(key) ? (key as (typeof MANUAL_UNIT_STATUSES)[number]) : null
}

/** Who booked a unit that was marked Booked by hand: the name is required, the mobile number is optional (any country).  */
export function parseBooker(name: unknown, mobile: unknown): { ok: true; name: string; mobile: string | null } | { ok: false; error: string } {
  const n = typeof name === 'string' ? name.trim() : ''
  if (!n) return { ok: false, error: 'Enter the name of the person who booked it' }
  if (n.length > 100) return { ok: false, error: 'The name is too long (maximum 100 characters)' }
  const phone = normalizePhone(typeof mobile === 'string' ? mobile : '')
  if (!phone.ok) return { ok: false, error: PHONE_ERROR }
  return { ok: true, name: n, mobile: phone.value }
}

/**
 * Only the building view shows this one, for an unsold unit that is kept for a new sale waiting for approval (lib/sales/holds.ts).
 * It is never saved on a unit, so it is in no list of statuses to choose from and in no count of units.
 */
export const ON_HOLD_STATUS = 'ON_HOLD'

/** Units still for sale (no sale record). */
export const UNSOLD_UNIT_STATUSES = ['AVAILABLE', 'INQUIRY_RECEIVED']
export const isUnsold = (status: string) => UNSOLD_UNIT_STATUSES.includes(status)

/** Common areas (refuge area, society office...) are neither for sale nor sold, so they stay out of every inventory count. */
export const NOT_FOR_SALE_STATUS = 'NOT_FOR_SALE'
export const isSaleable = (status: string) => status !== NOT_FOR_SALE_STATUS

// ── Payment schedule (demand) ──────────────────────────────────────────────────

export const SCHEDULE_STATUS: Record<string, StatusStyle> = {
  UPCOMING:       { label: 'Upcoming',        badge: 'badge-muted' },
  DUE:            { label: 'Due',             badge: 'badge-warning' },
  PARTIALLY_PAID: { label: 'Partially Paid',  badge: 'badge-info' },
  OVERDUE_7:      { label: 'Overdue (≤7d)',   badge: 'badge-warning' },
  OVERDUE_15:     { label: 'Overdue (≤15d)',  badge: 'badge-orange' },
  OVERDUE_30:     { label: 'Overdue (≤30d)',  badge: 'badge-danger' },
  OVERDUE_30PLUS: { label: 'Overdue (30d+)',  badge: 'badge-danger' },
  PAID:           { label: 'Paid',            badge: 'badge-success' },
  CLOSED:         { label: 'Stopped',         badge: 'badge-muted' }, // only shown, never stored: a demand of a closed sale (demandsOfClosedSale in lib/sales/closing.ts)
}
/** A payment stage in a buyer's words (Customer Portal): how many days late is written beside it, so one Overdue is enough. */
export const BUYER_SCHEDULE_STATUS: Record<string, StatusStyle> = {
  UPCOMING:       { label: 'Not due yet', badge: SCHEDULE_STATUS.UPCOMING.badge },
  DUE:            { label: 'To pay',      badge: SCHEDULE_STATUS.DUE.badge },
  PARTIALLY_PAID: { label: 'Part paid',   badge: SCHEDULE_STATUS.PARTIALLY_PAID.badge },
  OVERDUE_7:      { label: 'Overdue',     badge: 'badge-danger' },
  OVERDUE_15:     { label: 'Overdue',     badge: 'badge-danger' },
  OVERDUE_30:     { label: 'Overdue',     badge: 'badge-danger' },
  OVERDUE_30PLUS: { label: 'Overdue',     badge: 'badge-danger' },
  PAID:           { label: 'Paid',        badge: SCHEDULE_STATUS.PAID.badge },
}
export const OVERDUE_SCHEDULE_STATUSES = ['OVERDUE_7', 'OVERDUE_15', 'OVERDUE_30', 'OVERDUE_30PLUS']
/** Demands that have been raised and still have money owed. */
export const OUTSTANDING_SCHEDULE_STATUSES = ['DUE', 'PARTIALLY_PAID', ...OVERDUE_SCHEDULE_STATUSES]

/**
 * A demand's status after a payment or TDS against it. Paid once everything on it is cleared. A demand not yet raised
 * (an advance against a milestone still to come) stays Upcoming: nothing on it is owed yet, and the balance is billed when
 * the milestone is completed. An overdue demand keeps its bucket, so a part-payment does not hide that it is late.
 */
export function statusAfterPayment(current: string, fullyPaid: boolean): string {
  if (fullyPaid) return 'PAID'
  if (current === 'UPCOMING' || OVERDUE_SCHEDULE_STATUSES.includes(current)) return current
  return 'PARTIALLY_PAID'
}

// ── Payment modes ──────────────────────────────────────────────────────────────

/** How a payment was made. The API validates against these values; every dialog and list shows these labels. */
export const PAYMENT_MODES = [
  { value: 'NEFT', label: 'NEFT' },
  { value: 'RTGS', label: 'RTGS' },
  { value: 'IMPS', label: 'IMPS' },
  { value: 'UPI', label: 'UPI' },
  { value: 'CHEQUE', label: 'Cheque' },
  { value: 'DD', label: 'Demand Draft' },
  { value: 'CASH', label: 'Cash' },
  { value: 'OTHER', label: 'Other' },
] as const
export type PaymentMode = (typeof PAYMENT_MODES)[number]['value']
export const PAYMENT_MODE_VALUES = PAYMENT_MODES.map((m) => m.value) as unknown as readonly [PaymentMode, ...PaymentMode[]]
/**
 * Tax the buyer deducted and deposited with the government is credited against a demand's principal as a payment of this mode.
 * It is not one of PAYMENT_MODES (nobody pays "by TDS" at the desk): the Record TDS dialog is the only place that makes one.
 */
export const TDS_MODE = 'TDS'
export const isTdsPayment = (p: { mode?: string | null }): boolean => p.mode === TDS_MODE
export const paymentModeLabel = (mode: string) => (mode === TDS_MODE ? 'TDS adjusted' : PAYMENT_MODES.find((m) => m.value === mode)?.label ?? humanize(mode))

/** Principal (with its late interest) and GST are paid into different accounts, so a payment is one or the other. */
export const PAYMENT_KINDS = ['PRINCIPAL', 'GST'] as const
export type PaymentKind = (typeof PAYMENT_KINDS)[number]
export const PAYMENT_KIND_LABEL: Record<PaymentKind, string> = { PRINCIPAL: 'Principal', GST: 'GST' }

/** A buyer's proof of payment: for the office, and in the buyer's words. */
export const PAYMENT_PROOF_STATUS: Record<string, StatusStyle> = {
  SENT:     { label: 'To check',         badge: 'badge-warning' },
  RECORDED: { label: 'Payment recorded', badge: 'badge-success' },
  REJECTED: { label: 'Not accepted',     badge: 'badge-danger' },
}
export const BUYER_PROOF_STATUS: Record<string, StatusStyle> = {
  SENT:     { label: 'Being checked', badge: 'badge-info' },
  RECORDED: { label: 'Received',      badge: PAYMENT_PROOF_STATUS.RECORDED.badge },
  REJECTED: { label: 'Not accepted',  badge: PAYMENT_PROOF_STATUS.REJECTED.badge },
}

/** What a payment cleared: "Principal", "GST", "Principal and interest" or "Interest" (a TDS credit is "TDS on principal"). */
export function paymentKindLabel(p: { mode?: string | null; amount: unknown; gstPaid?: unknown; interestPaid?: unknown }): string {
  if (isTdsPayment(p)) return 'TDS on principal'
  const principal = Number(p.amount) > 0
  const gst = Number(p.gstPaid ?? 0) > 0
  const interest = Number(p.interestPaid ?? 0) > 0
  if (gst) return principal || interest ? 'GST and principal' : 'GST' // one payment is never both (see record-payment), but old ones may be
  if (principal) return interest ? 'Principal and interest' : 'Principal'
  return interest ? 'Interest' : 'Principal'
}

// ── Communications & documents ─────────────────────────────────────────────────

export const COMM_STATUS: Record<string, StatusStyle> = {
  QUEUED:    { label: 'Queued',    badge: 'badge-warning' },
  PENDING:   { label: 'Pending',   badge: 'badge-warning' },
  SENDING:   { label: 'Sending',   badge: 'badge-info' },
  SENT:      { label: 'Sent',      badge: 'badge-info' },
  SIMULATED: { label: 'Simulated', badge: 'badge-muted' },
  DELIVERED: { label: 'Delivered', badge: 'badge-success' },
  READ:      { label: 'Read',      badge: 'badge-success' },
  FAILED:    { label: 'Failed',    badge: 'badge-danger' },
  HELD:      { label: 'Held',      badge: 'badge-muted' }, // communication is off for the sale: kept, not sent
  SKIPPED:   { label: 'Not sent',  badge: 'badge-muted' }, // held, then replaced by fresh letters when communication was turned on
}

export const DOCUMENT_STATUS: Record<string, StatusStyle> = {
  DRAFT:     { label: 'Draft',     badge: 'badge-muted' },
  GENERATED: { label: 'Generated', badge: 'badge-info' },
  SENT:      { label: 'Sent',      badge: 'badge-success' },
}

export const LEDGER_ENTRY_KIND: Record<string, StatusStyle> = {
  DEMAND:   { label: 'Demand',   badge: 'badge-warning' },
  PAYMENT:  { label: 'Payment',  badge: 'badge-success' },
  TDS:      { label: 'TDS',      badge: 'badge-info' },
  INTEREST: { label: 'Interest', badge: 'badge-danger' },
  WAIVER:   { label: 'Waiver',   badge: 'badge-muted' },
  // After a sale was cancelled or switched
  CANCELLED: { label: 'Cancelled',    badge: 'badge-muted' },
  SWITCHED:  { label: 'Switched',     badge: 'badge-muted' },
  KEPT:      { label: 'Not refunded', badge: 'badge-muted' },
  REFUND:    { label: 'Refund',       badge: 'badge-info' },
}

// ── Construction milestones & KYC ──────────────────────────────────────────────

export const MILESTONE_STATUS: Record<string, StatusStyle> = {
  PENDING:     { label: 'Pending',     badge: 'badge-muted' },
  IN_PROGRESS: { label: 'In progress', badge: 'badge-warning' },
  COMPLETED:   { label: 'Completed',   badge: 'badge-success' },
}

export const KYC_STATUS: Record<string, StatusStyle> = {
  UPLOADED: { label: 'Uploaded', badge: 'badge-warning' },
  VERIFIED: { label: 'Verified', badge: 'badge-success' },
  REJECTED: { label: 'Rejected', badge: 'badge-danger' },
}

/** Where a parking space stands: free to sell, on hold, sold in the app, or allotted outside it. */
export const PARKING_STATUS: Record<string, StatusStyle> = {
  AVAILABLE: { label: 'Available', badge: 'badge-success' },
  HELD:      { label: 'On hold',   badge: 'badge-orange' }, // kept for a new sale that waits for approval
  SOLD:      { label: 'Sold',      badge: 'badge-info' },
  ALLOTTED:  { label: 'Allotted',  badge: 'badge-warning' },
}

/** Parking 3D view colours (same tones as the badges): the bay floor, its lines, and the car on a taken space. */
const PARKING_COLORS: Record<Theme, Record<string, BlockColor>> = {
  dark: {
    AVAILABLE: onDark({ fill: '#0f3d24', stroke: '#22c55e', top: '#4ade80' }),
    HELD:      onDark({ fill: '#4a2512', stroke: '#ea580c', top: '#fb923c' }),
    SOLD:      onDark({ fill: '#1e3a5f', stroke: '#3b82f6', top: '#60a5fa' }),
    ALLOTTED:  onDark({ fill: '#4a3410', stroke: '#d97706', top: '#f59e0b' }),
  },
  light: {
    AVAILABLE: { fill: '#14532d', stroke: '#15803d', top: '#22c55e', soft: '#dcfce7', ink: '#166534' },
    HELD:      { fill: '#7c2d12', stroke: '#c2410c', top: '#fb923c', soft: '#ffedd5', ink: '#9a3412' },
    SOLD:      { fill: '#1e40af', stroke: '#2563eb', top: '#60a5fa', soft: '#dbeafe', ink: '#1e40af' },
    ALLOTTED:  { fill: '#92400e', stroke: '#d97706', top: '#f59e0b', soft: '#fef3c7', ink: '#92400e' },
  },
}
export const parkingColor = (theme: Theme, status: string): BlockColor => PARKING_COLORS[theme][status] ?? PARKING_COLORS[theme].SOLD

// ── Projects ───────────────────────────────────────────────────────────────────

export const PROJECT_STATUS: Record<string, StatusStyle> = {
  PLANNING:           { label: 'Planning',           badge: 'badge-muted' },
  UNDER_CONSTRUCTION: { label: 'Under construction', badge: 'badge-warning' },
  READY:              { label: 'Ready',              badge: 'badge-info' },
  COMPLETED:          { label: 'Completed',          badge: 'badge-success' },
}

export const PROJECT_TYPE: Record<string, StatusStyle> = {
  FRESH:         { label: 'Fresh',         badge: 'badge-primary' },
  REDEVELOPMENT: { label: 'Redevelopment', badge: 'badge-orange' },
  MIXED:         { label: 'Mixed',         badge: 'badge-info' },
}
/** A mixed project (fresh and redevelopment sales) shows no type badge: only a single kind is worth pointing out. */
export const showsProjectType = (type: string) => type !== 'MIXED'

// ── On-prem server update ──────────────────────────────────────────────────────

export const UPDATE_STATUS: Record<string, StatusStyle> = {
  APPROVED:  { label: 'Waiting for the daily job', badge: 'badge-warning' },
  RUNNING:   { label: 'Installing',                badge: 'badge-info' },
  SUCCEEDED: { label: 'Installed',                 badge: 'badge-success' },
  FAILED:    { label: 'Failed',                    badge: 'badge-danger' },
  CANCELLED: { label: 'Cancelled',                 badge: 'badge-muted' },
}

// ── Helpers ────────────────────────────────────────────────────────────────────

const humanize = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())

export const unitStatusLabel = (s: string) => UNIT_STATUS[s]?.label ?? humanize(s)
export const commStatusBadge = (s: string) => COMM_STATUS[s]?.badge ?? 'badge-muted'
export const commStatusLabel = (s: string) => COMM_STATUS[s]?.label ?? humanize(s)
