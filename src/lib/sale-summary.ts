import { fromPaise, sumRupees, toPaise } from '@/lib/money'
import { OTHER_CHARGES_LABEL } from '@/lib/other-charges'
import { isOfflineCharge } from '@/lib/payment-plans'
import { isTdsPayment } from '@/lib/status'

/**
 * What a sale comes to, part by part, and how much of each part has fallen due, been paid and is still outstanding: the
 * Payment Summary on the sale page. Client-safe and pure.
 *
 * Every schedule row is counted, so the summary adds up to the same total as the Sale Details and the Payment Schedule:
 * the total due so far plus what is not yet due is the whole sale. Stamp duty and registration are collected outside this
 * application; they count as due and paid together once the agreement is registered (their row is then PAID, see
 * lib/sale-lifecycle.ts), and as not yet due before that. Late-payment interest is not part of the sale's total and is
 * worked out separately (lib/interest.ts).
 */

export type SalePart = 'PRICE' | 'GST' | 'OTHER' | 'PARKING' | 'OFFLINE'

export const SALE_PART_LABEL: Record<SalePart, string> = {
  PRICE: 'Agreement value',
  GST: 'GST',
  OTHER: 'Other charges',
  PARKING: 'Car parking',
  OFFLINE: 'Stamp duty and registration',
}

/** The note shown wherever stamp duty and registration appear as paid. */
export const OFFLINE_CHARGE_NOTE = 'Collected outside Neev CMS at the registration office; counted as paid once the agreement is registered'

/** The same, short, under the row in a table (the full note is in the row's details). */
export const OFFLINE_CHARGE_SHORT_NOTE = 'Paid outside Neev CMS, at registration'

/** The same, to a buyer (Customer Portal). */
export const OFFLINE_CHARGE_BUYER_NOTE = 'Paid at the registration office, not to the developer'
export const OFFLINE_CHARGE_BUYER_STATEMENT_NOTE = 'Stamp duty and registration are paid at the registration office, not to the developer. They are shown as charged and paid on the same day, so your balance does not change'

/** The same, as a sentence under a statement of account (screen, PDF, Customer Portal). */
export const OFFLINE_CHARGE_STATEMENT_NOTE = 'Stamp duty and registration are collected outside Neev CMS at the registration office. They are shown as charged and paid on the day the agreement was registered, so the balance does not change'

/** Which part of the sale a schedule row belongs to (its GST is always the GST part). */
export function partOfSchedule(description: string): Exclude<SalePart, 'GST'> {
  if (isOfflineCharge(description)) return 'OFFLINE'
  if (description === OTHER_CHARGES_LABEL) return 'OTHER'
  if (/^car parking/i.test(description)) return 'PARKING'
  return 'PRICE'
}

/** What a sale costs, part by part, as its Sale Details show it. Stamp duty and registration come from the sale: not every plan has a row for them. */
export function salePrice(sale: { agreementValue: Money; gstAmount: Money; stampDuty?: Money; registrationCharges?: Money; paymentSchedules: { description: string; principalAmount: Money; gstAmount?: Money }[] }) {
  const scheduled = (part: SalePart) => sumRupees(sale.paymentSchedules.filter((s) => partOfSchedule(s.description) === part).flatMap((s) => [Number(s.principalAmount), Number(s.gstAmount ?? 0)]))
  const [price, gst, stampDuty, registration] = [sale.agreementValue, sale.gstAmount, sale.stampDuty, sale.registrationCharges].map((v) => Number(v ?? 0))
  const [other, parking] = [scheduled('OTHER'), scheduled('PARKING')]
  return { price, gst, other, parking, stampDuty, registration, total: sumRupees([price, gst, other, parking, stampDuty, registration]) }
}

/** True when an offline row (stamp duty, registration) counts as paid: the agreement is registered. */
export const offlinePaid = (s: { description: string; status: string }): boolean => isOfflineCharge(s.description) && s.status === 'PAID'

type Money = number | string | { toString(): string } | null | undefined

export interface SummaryScheduleInput {
  description: string
  status: string
  principalAmount: Money
  gstAmount?: Money
  payments?: { amount: Money; gstPaid?: Money; mode: string; deletedAt?: unknown }[]
}

export interface SummaryLine { part: SalePart; label: string; due: number; paid: number; outstanding: number }

export interface SalePaymentSummary {
  /** Agreement value and GST always; other charges, car parking, stamp duty and registration when the sale has them. */
  lines: SummaryLine[]
  total: { due: number; paid: number; outstanding: number }
  /** Demands not raised yet (and stamp duty and registration before the agreement is registered). */
  notYetDue: number
  /** Every schedule row: total.due + notYetDue. */
  saleTotal: number
  /** Tax the buyer deducted (TDS), credited against the principal: included in `paid`. */
  tdsAdjusted: number
  /** Stamp duty and registration counted as paid outside the application: included in `paid`. */
  offlinePaid: number
  /** Share of what is due that is paid, 0-100. */
  paidPercent: number
}

const ORDER: SalePart[] = ['PRICE', 'GST', 'OTHER', 'PARKING', 'OFFLINE']

const paise = (v: Money) => toPaise(v == null ? 0 : (typeof v === 'object' ? v.toString() : v))

export function salePaymentSummary(schedules: SummaryScheduleInput[]): SalePaymentSummary {
  const due: Record<SalePart, number> = { PRICE: 0, GST: 0, OTHER: 0, PARKING: 0, OFFLINE: 0 }
  const paid: Record<SalePart, number> = { PRICE: 0, GST: 0, OTHER: 0, PARKING: 0, OFFLINE: 0 }
  const present = new Set<SalePart>(['PRICE', 'GST'])
  let notYetDue = 0
  let tds = 0
  let offline = 0

  for (const s of schedules) {
    const part = partOfSchedule(s.description)
    present.add(part)
    const principal = paise(s.principalAmount)
    const gst = paise(s.gstAmount)
    if (s.status === 'UPCOMING') notYetDue += principal + gst
    else { due[part] += principal; due.GST += gst }

    if (offlinePaid(s)) {
      // Nothing is recorded against it here: the whole row counts as paid
      paid[part] += principal
      paid.GST += gst
      offline += principal + gst
      continue
    }
    // Payments count even when made in advance of the demand
    for (const p of (s.payments ?? []).filter((p) => !p.deletedAt)) {
      const amount = paise(p.amount)
      paid[part] += amount
      if (isTdsPayment(p)) tds += amount
      else paid.GST += paise(p.gstPaid)
    }
  }

  const lines = ORDER.filter((part) => present.has(part)).map((part) => ({
    part,
    label: SALE_PART_LABEL[part],
    due: fromPaise(due[part]),
    paid: fromPaise(paid[part]),
    outstanding: fromPaise(Math.max(0, due[part] - paid[part])),
  }))
  const totalDue = ORDER.reduce((a, part) => a + due[part], 0)
  const totalPaid = ORDER.reduce((a, part) => a + paid[part], 0)
  const totalOutstanding = ORDER.reduce((a, part) => a + Math.max(0, due[part] - paid[part]), 0)

  return {
    lines,
    total: { due: fromPaise(totalDue), paid: fromPaise(totalPaid), outstanding: fromPaise(totalOutstanding) },
    notYetDue: fromPaise(notYetDue),
    saleTotal: fromPaise(totalDue + notYetDue),
    tdsAdjusted: fromPaise(tds),
    offlinePaid: fromPaise(offline),
    paidPercent: totalDue > 0 ? Math.min(100, Math.round(((totalDue - totalOutstanding) / totalDue) * 100)) : 0,
  }
}
