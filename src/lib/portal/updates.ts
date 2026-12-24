/**
 * "Latest updates" on the Customer Portal's landing page: the newest things that happened on a booking, put together from
 * records the portal already shows on its other tabs. Pure; nothing is stored.
 */

import { latestDocuments } from '@/lib/documents/file-name'
import { dayOf } from '@/lib/interest'
import { isOfflineCharge } from '@/lib/payment-plans'
import type { PortalTab } from '@/lib/portal/tabs'
import { PAYMENT_KIND_LABEL, type PaymentKind, possessionReady } from '@/lib/status'

export type PortalUpdateKind = 'PAYMENT' | 'TDS' | 'PROOF' | 'PROOF_REJECTED' | 'REQUEST' | 'STAGE' | 'DOCUMENT'

export interface PortalUpdate {
  id: string
  kind: PortalUpdateKind
  /** ISO */
  date: string
  /** What it is about: the stage, principal or GST, or the document's name */
  subject: string
  /** Rupees, for a payment */
  amount?: number
  /** Where the buyer sees it in full */
  tab: PortalTab
}

export interface PortalUpdatesInput {
  saleStatus: string
  bookingDate: Date
  receipts: { id: string; paymentDate: string; totalAmount: number; descriptions: string[]; isTds: boolean }[]
  demands: { id: string; description: string; status: string; demandGeneratedDate: Date | null }[]
  /** Proofs of payment the buyers sent */
  proofs: { id: string; kind: string; status: string; createdAt: Date; checkedAt: Date | null }[]
  milestones: { id: string; name: string; status: string; completedDate: string | null }[]
  /** Newest first */
  documents: { id: string; type: string; label: string; createdAt: Date; hasFile: boolean; template?: { name: string } | null }[]
}

export const UPDATES_SHOWN = 5

export function portalUpdates(input: PortalUpdatesInput, asOf: Date = new Date()): PortalUpdate[] {
  const out: PortalUpdate[] = []
  for (const r of input.receipts) {
    out.push({ id: `pay:${r.id}`, kind: r.isTds ? 'TDS' : 'PAYMENT', date: r.paymentDate, subject: r.descriptions.join(', '), amount: r.totalAmount, tab: 'payments' })
  }
  for (const d of input.demands) {
    if (d.status === 'UPCOMING' || !d.demandGeneratedDate || isOfflineCharge(d.description)) continue
    out.push({ id: `ask:${d.id}`, kind: 'REQUEST', date: d.demandGeneratedDate.toISOString(), subject: d.description, tab: 'payments' })
  }
  // (one the office recorded a payment from is listed as that payment)
  for (const p of input.proofs) {
    if (p.status === 'RECORDED') continue
    const rejected = p.status === 'REJECTED'
    out.push({ id: `proof:${p.id}`, kind: rejected ? 'PROOF_REJECTED' : 'PROOF', date: ((rejected && p.checkedAt) || p.createdAt).toISOString(), subject: PAYMENT_KIND_LABEL[p.kind as PaymentKind], tab: 'payments' })
  }
  for (const m of input.milestones) {
    if (m.status === 'COMPLETED' && m.completedDate) out.push({ id: `stage:${m.id}`, kind: 'STAGE', date: m.completedDate, subject: m.name, tab: 'construction' })
  }
  // Only what the Documents tab lets the buyer open, and only the newest of each kind
  const open = input.documents.filter((d) => d.hasFile && (d.type !== 'POSSESSION_LETTER' || possessionReady(input.saleStatus)))
  for (const d of latestDocuments(open)) out.push({ id: `doc:${d.id}`, kind: 'DOCUMENT', date: d.createdAt.toISOString(), subject: d.label, tab: 'documents' })

  const from = dayOf(input.bookingDate)
  const to = dayOf(asOf)
  return out
    .filter((u) => { const day = dayOf(new Date(u.date)); return day >= from && day <= to })
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, UPDATES_SHOWN)
}

/** The project's expected completion, or null when it should not be shown: none set, already past, or the building is ready. */
export function completionToShow(project: { expectedCompletion: Date | null; status: string }, possessionDate: Date | null, asOf: Date = new Date()): string | null {
  const date = project.expectedCompletion
  if (!date || possessionDate || project.status === 'READY' || project.status === 'COMPLETED' || dayOf(date) < dayOf(asOf)) return null
  return date.toISOString()
}
