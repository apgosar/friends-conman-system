/**
 * Single source of truth for every status shown in the app: labels, badge classes and chart colours.
 * Client-safe (no server imports). If you add or rename a status, change it here only.
 *
 * Unit and sale share ONE lifecycle once a sale exists:
 *   BOOKED → AGREEMENT_DONE → IN_PROGRESS → ALL_PAID → HANDOVER_COMPLETED
 * The sale status is derived (see lib/sale-lifecycle.ts) and mirrored onto the unit.
 */

import { PHONE_ERROR, normalizePhone } from '@/lib/phone'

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
}

/** Possession documents (handover letter, NOCs) are made only for a sale that is fully paid. */
export const possessionReady = (status: string) => status === 'ALL_PAID' || status === 'HANDOVER_COMPLETED'
export const POSSESSION_NOT_READY = 'Possession documents can be made once every payment of the sale is received'

// ── Unit status = Available / Inquiry Received, or the sale lifecycle ──────────

export const UNIT_STATUS_ORDER = ['AVAILABLE', 'INQUIRY_RECEIVED', ...SALE_LIFECYCLE, 'NOT_FOR_SALE'] as const

/**
 * Building-view colours (fill/stroke/top) + a distinct hex per status for charts.
 * Unsold stock is bright so it draws the eye; sold stock is deliberately muted and shares
 * one colour per stage group: Booked, Agreement/In Progress, Completed.
 */
const BOOKED_TONE = { fill: '#3a2c14', stroke: '#9a6f1d', top: '#b9893a' }
const SIGNED_TONE = { fill: '#1f2a44', stroke: '#3f5b94', top: '#5f7fb8' }
const DONE_TONE = { fill: '#202326', stroke: '#51565b', top: '#7b8187' }

export const UNIT_COLORS: Record<string, { fill: string; stroke: string; top: string; hex: string }> = {
  AVAILABLE:          { fill: '#052e16', stroke: '#16a34a', top: '#22c55e', hex: '#22c55e' },
  INQUIRY_RECEIVED:   { fill: '#134e4a', stroke: '#0d9488', top: '#14b8a6', hex: '#14b8a6' },
  BOOKED:             { ...BOOKED_TONE, hex: '#f59e0b' },
  AGREEMENT_DONE:     { ...SIGNED_TONE, hex: '#3b82f6' },
  IN_PROGRESS:        { ...SIGNED_TONE, hex: '#6366f1' },
  ALL_PAID:           { ...DONE_TONE, hex: '#06b6d4' },
  HANDOVER_COMPLETED: { ...DONE_TONE, hex: '#78716c' },
  // Common areas (refuge area, society office...). Also drawn with a hatched, low shape so it never relies on colour alone.
  NOT_FOR_SALE:       { fill: '#1e293b', stroke: '#64748b', top: '#94a3b8', hex: '#94a3b8' },
}

/** Legend for the building view: statuses that share a colour are listed together. */
export const UNIT_COLOR_LEGEND: { label: string; statuses: string[] }[] = [
  { label: 'Available', statuses: ['AVAILABLE'] },
  { label: 'Inquiry Received', statuses: ['INQUIRY_RECEIVED'] },
  { label: 'Booked', statuses: ['BOOKED'] },
  { label: 'Agreement Done / In Progress', statuses: ['AGREEMENT_DONE', 'IN_PROGRESS'] },
  { label: 'All Paid / Handover Completed', statuses: ['ALL_PAID', 'HANDOVER_COMPLETED'] },
]

export const UNIT_STATUS: Record<string, StatusStyle> = {
  AVAILABLE:        { label: 'Available',        badge: 'badge-success' },
  INQUIRY_RECEIVED: { label: 'Inquiry Received', badge: 'badge-orange' },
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

/** Where a parking space stands: free to sell, sold in the app, or allotted outside it. */
export const PARKING_STATUS: Record<string, StatusStyle> = {
  AVAILABLE: { label: 'Available', badge: 'badge-success' },
  SOLD:      { label: 'Sold',      badge: 'badge-info' },
  ALLOTTED:  { label: 'Allotted',  badge: 'badge-warning' },
}

/** Parking 3D view colours (same tones as the badges): the bay floor, its lines, and the car on a taken space. */
export const PARKING_COLORS: Record<string, { fill: string; stroke: string; top: string }> = {
  AVAILABLE: { fill: '#0f3d24', stroke: '#22c55e', top: '#4ade80' },
  SOLD:      { fill: '#1e3a5f', stroke: '#3b82f6', top: '#60a5fa' },
  ALLOTTED:  { fill: '#4a3410', stroke: '#d97706', top: '#f59e0b' },
}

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
