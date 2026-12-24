/**
 * The numbers on the Customer Portal's landing page: what the buyer has to pay now and by when, and how the price of the
 * home splits into paid, due now and later. Pure and client-safe.
 *
 * It is worked out stage by stage, not from the account balance, so money paid in advance for a later stage never hides
 * an amount that is due today:
 *   pay now = what is unpaid on the stages already asked for + the late interest owed on them
 *   the statement's closing balance = pay now - what was paid in advance
 * The price is the agreed one: a part of it that no stage carries yet (a booking without a full payment plan, a deleted
 * milestone) counts as still to pay later, so the page never shows a lower price or "All paid" too early.
 * Principal (with its late interest) and GST are paid into different accounts, so what is to be paid now is also given in
 * those two parts, which always add up to it.
 * Late interest is not part of the price. Stamp duty and registration are paid outside the app and have a line of their own.
 */

import { dayOf } from '@/lib/interest'
import { fromPaise, toPaise } from '@/lib/money'
import { isOfflineCharge } from '@/lib/payment-plans'
import { daysOverdue, outstandingOf } from '@/lib/receivables'
import { partOfSchedule } from '@/lib/sale-summary'
import type { PaymentKind } from '@/lib/status'

export interface HomeScheduleInput {
  id: string
  description: string
  status: string
  principalAmount: number
  gstAmount: number
  /** Late interest still owed on it today (standingOfSchedule) */
  interestAmount: number
  dueDate: Date | null
  demandGeneratedDate: Date | null
  autoRaise: boolean
  raiseOn: Date | null
  payments: { amount: number; gstPaid: number; deletedAt?: unknown }[]
}

/** One stage, in rupees and paise: its price with GST, what is paid of it, and what is to be paid today (toPay = principal + gst + interest). */
export interface StageAmounts { price: number; paid: number; unpaid: number; toPay: number; principal: number; gst: number; interest: number }

function stagePaise(s: HomeScheduleInput) {
  const owed = outstandingOf({ ...s, payments: s.payments.filter((p) => !p.deletedAt) })
  const price = toPaise(s.principalAmount) + toPaise(s.gstAmount)
  const unpaid = owed.principal + owed.gst
  const raised = s.status !== 'UPCOMING'
  const interest = raised ? owed.interest : 0
  return { price, paid: price - unpaid, unpaid, interest, toPay: raised ? unpaid + interest : 0, principal: raised ? owed.principal : 0, gst: raised ? owed.gst : 0 }
}

/** The amounts of one stage. Not for stamp duty and registration, which are paid outside the app. */
export function stageAmounts(s: HomeScheduleInput): StageAmounts {
  const p = stagePaise(s)
  return { price: fromPaise(p.price), paid: fromPaise(p.paid), unpaid: fromPaise(p.unpaid), toPay: fromPaise(p.toPay), principal: fromPaise(p.principal), gst: fromPaise(p.gst), interest: fromPaise(p.interest) }
}

/** A stage to pay now. `amount` is in whole rupees; the amounts of all the stages add up to `payNow.rupees`. */
export interface DueStage {
  id: string
  description: string
  amount: number
  /** The stage itself is paid: only late interest is left on it */
  interestOnly: boolean
  dueDate: string | null
  daysLate: number
  /** Calendar days to the due date; null without one, or when it has passed */
  daysLeft: number | null
}

/** OVERDUE: something is late. DUE: something to pay, nothing late. CLEAR: nothing now, more to come. NONE: this booking has no price (a redevelopment tenant). */
export type HomeSituation = 'OVERDUE' | 'DUE' | 'CLEAR' | 'ALL_PAID' | 'NONE'

export interface PortalHomeSummary {
  situation: HomeSituation
  payNow: {
    /** To the paisa: what to transfer */
    exact: number
    /** In whole rupees: rupees = stages + interest */
    rupees: number
    stages: number
    interest: number
    /** The two transfers it takes, to the paisa and in whole rupees (they add up to exact and rupees). Late interest goes with the principal. */
    byKind: Record<PaymentKind, { exact: number; rupees: number }>
  }
  /** Most urgent first; a stage with only late interest left comes last */
  due: DueStage[]
  /** In whole rupees: total = paid + dueNow + later, and the percentages add up to 100 */
  price: { total: number; paid: number; dueNow: number; later: number; paidPercent: number; dueNowPercent: number; laterPercent: number }
  /** Paid for stages not asked for yet (included in price.paid), in whole rupees */
  paidInAdvance: number
  /** The part of the agreed price that is not in any stage yet (included in price.later), in whole rupees */
  notInStages: number
  /** The next stage to come, with what is left to pay of it; `on` is the day it will be asked for, when it has one */
  next: { description: string; amount: number; on: string | null } | null
  /** Stamp duty and registration, when the sale has them */
  offline: { amount: number; paid: boolean } | null
}

const rupees = (paise: number) => Math.round(paise / 100)

/** Stage amounts and their GST are rounded one by one, so they may miss the agreed price by a few rupees: not a gap. */
const ROUNDING_SLACK_PAISE = 100_00

/** `agreedPrice`: agreement value + GST in rupees; 0 for a booking that is not paid for (a redevelopment tenant). */
export function portalHomeSummary(schedules: HomeScheduleInput[], asOf: Date = new Date(), agreedPrice = 0): PortalHomeSummary {
  const stages = schedules.filter((s) => !isOfflineCharge(s.description)).map((s) => ({ s, ...stagePaise(s) }))
  const offlineRows = schedules.filter((s) => isOfflineCharge(s.description) && toPaise(s.principalAmount) + toPaise(s.gstAmount) > 0)

  let paid = 0, dueNow = 0, gst = 0, interest = 0, later = 0, advance = 0
  for (const { s, ...p } of stages) {
    paid += p.paid
    if (s.status === 'UPCOMING') { later += p.unpaid; advance += p.paid }
    else { dueNow += p.unpaid; gst += p.gst; interest += p.interest }
  }
  // Parking and other charges come on top of the agreement value, so they do not fill a gap in it
  const inStages = stages.reduce((a, x) => a + (partOfSchedule(x.s.description) === 'PRICE' ? x.price : 0), 0)
  const gap = toPaise(agreedPrice) - inStages
  const notInStages = gap > ROUNDING_SLACK_PAISE ? gap : 0
  later += notInStages
  const total = paid + dueNow + later
  const payNow = dueNow + interest

  const today = dayOf(asOf)
  const urgent = stages.filter((x) => x.toPay > 0)
    .map((x) => ({ ...x, daysLate: daysOverdue(x.s, asOf), dueDay: x.s.dueDate ? dayOf(x.s.dueDate) : null }))
    .sort((a, b) => Number(a.unpaid === 0) - Number(b.unpaid === 0) || b.daysLate - a.daysLate || (a.dueDay ?? today) - (b.dueDay ?? today))
  // Whole rupees that still add up: each amount is the difference between two rounded running totals
  let running = 0
  const due: DueStage[] = urgent.map(({ s, toPay, unpaid, daysLate, dueDay }) => {
    const before = rupees(running)
    running += toPay
    return {
      id: s.id, description: s.description, amount: rupees(running) - before, interestOnly: unpaid === 0,
      dueDate: s.dueDate ? s.dueDate.toISOString() : null, daysLate, daysLeft: dueDay !== null && dueDay >= today ? dueDay - today : null,
    }
  })

  const nextStage = stages.find((x) => x.s.status === 'UPCOMING' && x.unpaid > 0)
  const nextOn = nextStage?.s.autoRaise ? nextStage.s.raiseOn : null

  const percent = (paise: number) => (total > 0 ? Math.round((paise / total) * 100) : 0)
  const situation: HomeSituation = payNow > 0
    ? (due.some((d) => d.daysLate > 0) ? 'OVERDUE' : 'DUE')
    : total === 0 ? 'NONE' : later > 0 ? 'CLEAR' : 'ALL_PAID'

  return {
    situation,
    payNow: {
      exact: fromPaise(payNow), rupees: rupees(payNow), stages: rupees(dueNow), interest: rupees(payNow) - rupees(dueNow),
      byKind: { PRINCIPAL: { exact: fromPaise(payNow - gst), rupees: rupees(payNow - gst) }, GST: { exact: fromPaise(gst), rupees: rupees(payNow) - rupees(payNow - gst) } },
    },
    due,
    price: {
      total: rupees(total),
      paid: rupees(paid + dueNow) - rupees(dueNow),
      dueNow: rupees(dueNow),
      later: rupees(total) - rupees(paid + dueNow),
      paidPercent: percent(paid + dueNow) - percent(dueNow),
      dueNowPercent: percent(dueNow),
      laterPercent: total > 0 ? 100 - percent(paid + dueNow) : 0,
    },
    paidInAdvance: rupees(advance),
    notInStages: rupees(notInStages),
    next: nextStage ? { description: nextStage.s.description, amount: rupees(nextStage.unpaid), on: nextOn && dayOf(nextOn) >= today ? nextOn.toISOString() : null } : null,
    offline: offlineRows.length > 0
      ? { amount: rupees(offlineRows.reduce((a, s) => a + toPaise(s.principalAmount) + toPaise(s.gstAmount), 0)), paid: offlineRows.every((s) => s.status === 'PAID') }
      : null,
  }
}

/** "12 days late", "Due today", "Due in 3 days"; "Due now" for a stage without a due date, "Late interest" when only that is left. */
export function dueInWords(d: Pick<DueStage, 'daysLate' | 'daysLeft' | 'interestOnly'>): string {
  if (d.interestOnly) return 'Late interest'
  if (d.daysLate > 0) return `${d.daysLate} ${d.daysLate === 1 ? 'day' : 'days'} late`
  if (d.daysLeft === null) return 'Due now'
  if (d.daysLeft === 0) return 'Due today'
  return d.daysLeft === 1 ? 'Due tomorrow' : `Due in ${d.daysLeft} days`
}
