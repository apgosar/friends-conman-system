/**
 * The figures of a sale that is being closed, or was: cancelled, or closed because the buyer switched to another unit. Used by the
 * screens and by the server (lib/sales/close-sale.ts, lib/payments/refund.ts), so both show and allow the same.
 */

import { formatNumber } from '@/lib/format'
import { fromPaise, round2, toPaise } from '@/lib/money'
import { isTdsPayment, type PaymentKind } from '@/lib/status'

export type ClosureKind = 'CANCELLED' | 'SWITCHED'

export const CANCEL_REASONS = ['CANNOT_PAY', 'CHANGED_MIND', 'LOAN_REFUSED', 'BOUGHT_ELSEWHERE', 'CANCELLED_BY_US', 'OTHER'] as const
export type CancelReason = (typeof CANCEL_REASONS)[number]
/** Why a sale was closed. A switch has a reason of its own, which nobody chooses. */
export const SWITCHED_UNIT = 'SWITCHED_UNIT'
const REASON_LABEL: Record<string, string> = {
  CANNOT_PAY: 'Buyer cannot pay',
  CHANGED_MIND: 'Buyer changed their mind',
  LOAN_REFUSED: 'Loan was refused',
  BOUGHT_ELSEWHERE: 'Buyer bought elsewhere',
  CANCELLED_BY_US: 'Cancelled by us',
  OTHER: 'Other',
  [SWITCHED_UNIT]: 'Switched to another unit',
}
export const closureReasonLabel = (reason: string): string => REASON_LABEL[reason] ?? reason

/** What the badge of a sale says. One that the buyer switched away from is stored as cancelled; its closure knows better. */
export const shownSaleStatus = (sale: { status: string; closure?: { kind: string } | null }): string => (sale.closure?.kind === 'SWITCHED' ? 'SWITCHED' : sale.status)

/** The demands of a closed sale as its screens show them: nothing is asked for any more, so what was not paid is neither due nor late. */
export const demandsOfClosedSale = <T extends { status: string }>(demands: T[]): T[] => demands.map((d) => (d.status === 'PAID' ? d : { ...d, status: 'CLOSED' }))

/** "0.8% of the price": what is kept of a sale that was cancelled, next to its price. */
export const shareOfPrice = (amount: number, price: number): string => (price > 0 ? `${formatNumber(round2((amount / price) * 100))}% of the price` : '')

export interface PaidRow { amount: unknown; gstPaid?: unknown; interestPaid?: unknown; mode: string; deletedAt?: unknown }

/** What a buyer paid on a sale, in rupees. Late interest goes into the same account as the principal, so it counts with it. TDS went to the government, not to us. */
export interface PaidOnSale { principal: number; gst: number; tds: number; total: number }

export function paidOnSale(payments: PaidRow[]): PaidOnSale {
  let [principal, gst, tds] = [0, 0, 0]
  for (const p of payments) {
    if (p.deletedAt) continue
    if (isTdsPayment(p)) { tds += toPaise(Number(p.amount)); continue }
    principal += toPaise(Number(p.amount)) + toPaise(Number(p.interestPaid ?? 0))
    gst += toPaise(Number(p.gstPaid ?? 0))
  }
  return { principal: fromPaise(principal), gst: fromPaise(gst), tds: fromPaise(tds), total: fromPaise(principal + gst) }
}

export interface RefundLine { kind: PaymentKind; agreed: number; paid: number; left: number }
export interface RefundStanding { lines: RefundLine[]; agreed: number; paid: number; left: number }

/** What was agreed to go back to the buyer, what has been paid of it, and what is left: for principal and GST, and together. In rupees. */
export function refundStanding(closure: { refundPrincipal: unknown; refundGst: unknown }, refunds: { kind: string; amount: unknown; deletedAt?: unknown }[]): RefundStanding {
  const line = (kind: PaymentKind, agreedRupees: unknown): RefundLine => {
    const agreed = toPaise(Number(agreedRupees))
    const paid = refunds.filter((r) => r.kind === kind && !r.deletedAt).reduce((t, r) => t + toPaise(Number(r.amount)), 0)
    return { kind, agreed: fromPaise(agreed), paid: fromPaise(paid), left: fromPaise(Math.max(0, agreed - paid)) }
  }
  const lines = [line('PRINCIPAL', closure.refundPrincipal), line('GST', closure.refundGst)]
  const sum = (key: 'agreed' | 'paid' | 'left') => fromPaise(lines.reduce((t, l) => t + toPaise(l[key]), 0))
  return { lines, agreed: sum('agreed'), paid: sum('paid'), left: sum('left') }
}
