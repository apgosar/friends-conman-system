/**
 * The figures of the main dashboard, worked out from plain rows. Pure and client-safe; the rows come from ./load.ts.
 *
 *   to collect = what is still unpaid on every demand already raised, with GST and late interest
 *              = the five "how late" groups together = the projects' own amounts together
 *   received   = principal + GST + interest, on the day it was paid (lib/payments/received.ts); TDS is not money received
 *   fell due   = the price (with GST) of the demands whose due date has come, in the month it came
 *
 * "Paid" in "of what fell due this month" looks only at those same demands, so money for an older demand never raises it.
 * Stamp duty and registration are paid outside the app and count nowhere. Days and months are Indian ones.
 */

import { dateOfDay, dayOf } from '@/lib/interest'
import { lastCompletedMilestone } from '@/lib/milestones'
import { fromPaise, toPaise } from '@/lib/money'
import { receivedPaise, type ReceivedParts } from '@/lib/payments/received'
import { isOfflineCharge, orderMilestones } from '@/lib/payment-plans'
import { agingBucket, AGING_BUCKETS, daysOverdue, outstandingOf, type AgingBucket } from '@/lib/receivables'
import { isSaleable, isUnsold } from '@/lib/status'

// ── Months ─────────────────────────────────────────────────────────────────────

/** A month as one whole number, so months can be compared and counted back from. */
const monthOfDay = (day: number): number => { const d = dateOfDay(day); return d.getUTCFullYear() * 12 + d.getUTCMonth() }
export const monthOf = (date: Date): number => monthOfDay(dayOf(date))
/** A date well inside the month, to format its name from */
export const dateInMonth = (month: number): Date => new Date(Date.UTC(Math.floor(month / 12), month % 12, 15))
/** The first moment that can belong to the month, for a database query. A day early on purpose: `monthOf` decides. */
export const queryFrom = (month: number): Date => new Date(Date.UTC(Math.floor(month / 12), month % 12, 0))

// ── Rows ───────────────────────────────────────────────────────────────────────

export interface DemandRow {
  id: string
  saleId: string
  projectId: string
  description: string
  status: string
  principalAmount: number
  gstAmount: number
  interestAmount: number
  dueDate: Date | null
  demandGeneratedDate: Date | null
  payments: { amount: number; gstPaid: number }[]
}

/** A demand not raised yet: it waits for its stage, or for the day it goes out by itself */
export interface ComingRow extends DemandRow { milestoneId: string | null; autoRaise: boolean; raiseOn: Date | null }

export interface UnitRow { projectId: string; status: string; statusManual: boolean; /** Given to a tenant of the old building */ forTenant: boolean }

export interface ProjectRow {
  id: string
  name: string
  expectedCompletion: Date | null
  milestoneOrderManual: boolean
  milestones: { id: string; name: string; status: string; sequence: number }[]
  paymentPlans: { items: { milestoneId: string; sequence: number }[] }[]
}

// ── Units and buildings ────────────────────────────────────────────────────────

export interface UnitCount { total: number; sold: number; left: number; /** Of the sold ones: marked sold by hand, with no sale in the app */ byHand: number; /** Of the sold ones: given to tenants */ forTenants: number }

export function countUnits(units: UnitRow[]): UnitCount {
  const saleable = units.filter((u) => isSaleable(u.status)) // common areas are neither sold nor for sale
  const sold = saleable.filter((u) => !isUnsold(u.status))
  return { total: saleable.length, sold: sold.length, left: saleable.length - sold.length, byHand: sold.filter((u) => u.statusManual).length, forTenants: sold.filter((u) => u.forTenant).length }
}

const stagesOf = (p: ProjectRow) =>
  p.milestoneOrderManual ? [...p.milestones].sort((a, b) => a.sequence - b.sequence) : orderMilestones(p.milestones, p.paymentPlans)

export interface Building { last: string | null; next: string | null; done: number; stages: number; expectedCompletion: Date | null }

export function buildingOf(p: ProjectRow): Building {
  const stages = stagesOf(p)
  return {
    last: lastCompletedMilestone(p.milestones)?.name ?? null,
    next: stages.find((m) => m.status !== 'COMPLETED')?.name ?? null,
    done: stages.filter((m) => m.status === 'COMPLETED').length,
    stages: stages.length,
    expectedCompletion: p.expectedCompletion,
  }
}

// ── Money ──────────────────────────────────────────────────────────────────────

const DAYS_AHEAD = 30
const inApp = <T extends { description: string }>(rows: T[]) => rows.filter((r) => !isOfflineCharge(r.description))
const dueDayOf = (d: Pick<DemandRow, 'dueDate' | 'demandGeneratedDate'>): number | null => { const on = d.dueDate ?? d.demandGeneratedDate; return on ? dayOf(on) : null }
/** Without interest: what a demand was for, and what of that is still unpaid */
const priceOf = (d: DemandRow) => toPaise(d.principalAmount) + toPaise(d.gstAmount)
const unpaidOf = (d: DemandRow) => { const o = outstandingOf(d); return o.principal + o.gst }

export interface MoneySummary {
  toCollect: number
  late: number
  /** Late interest, included in toCollect */
  interest: number
  aging: { bucket: AgingBucket; amount: number; percent: number; /** How many demands */ count: number }[]
  /** This month so far. `paidPercent` is null when nothing fell due */
  receivedThisMonth: number
  fellDueThisMonth: number
  paidPercent: number | null
  /** Oldest first, this month last */
  months: { month: number; fellDue: number; received: number }[]
  byProject: Record<string, { toCollect: number; late: number; received: number }>
}

/** `demands`: raised ones, unpaid or fallen due in the months shown (each once). `payments`: money received in those months. */
export function moneySummary(demands: DemandRow[], payments: (ReceivedParts & { projectId: string; paymentDate: Date })[], asOf: Date, monthsShown = 6): MoneySummary {
  const today = dayOf(asOf)
  const thisMonth = monthOf(asOf)
  const aging = Object.fromEntries(AGING_BUCKETS.map((b) => [b, 0])) as Record<AgingBucket, number>
  const counts = Object.fromEntries(AGING_BUCKETS.map((b) => [b, 0])) as Record<AgingBucket, number>
  const months = Array.from({ length: monthsShown }, (_, i) => ({ month: thisMonth - monthsShown + 1 + i, fellDue: 0, received: 0 }))
  const monthAt = (month: number) => months[month - months[0].month]
  const projects: Record<string, { toCollect: number; late: number; received: number }> = {}
  const projectAt = (id: string) => (projects[id] ??= { toCollect: 0, late: 0, received: 0 })
  let interest = 0, unpaidThisMonth = 0

  for (const d of inApp(demands)) {
    if (d.status === 'UPCOMING') continue
    // The interest of a paid demand is settled: what is left in its column counts for nothing
    const owed = d.status === 'PAID' ? { total: 0, interest: 0 } : outstandingOf(d)
    const daysLate = daysOverdue(d, asOf)
    aging[agingBucket(daysLate)] += owed.total
    if (owed.total > 0) counts[agingBucket(daysLate)]++
    interest += owed.interest
    const project = projectAt(d.projectId)
    project.toCollect += owed.total
    if (daysLate > 0) project.late += owed.total

    const dueDay = dueDayOf(d)
    if (dueDay === null || dueDay > today) continue
    const month = monthAt(monthOfDay(dueDay))
    if (month) month.fellDue += priceOf(d)
    if (month?.month === thisMonth && d.status !== 'PAID') unpaidThisMonth += unpaidOf(d)
  }
  for (const p of payments) {
    const month = monthAt(monthOf(p.paymentDate))
    if (!month) continue
    month.received += receivedPaise(p)
    if (month.month === thisMonth) projectAt(p.projectId).received += receivedPaise(p)
  }

  const toCollect = Object.values(aging).reduce((a, v) => a + v, 0)
  const now = months[months.length - 1]
  // Whole percentages that add up to 100: each is the difference between two rounded running totals
  let running = 0
  const rounded = (paise: number) => (toCollect > 0 ? Math.round((paise / toCollect) * 100) : 0)
  return {
    toCollect: fromPaise(toCollect),
    late: fromPaise(toCollect - aging.current),
    interest: fromPaise(interest),
    aging: AGING_BUCKETS.map((bucket) => {
      const before = rounded(running)
      running += aging[bucket]
      return { bucket, amount: fromPaise(aging[bucket]), percent: rounded(running) - before, count: counts[bucket] }
    }),
    receivedThisMonth: fromPaise(now.received),
    fellDueThisMonth: fromPaise(now.fellDue),
    paidPercent: now.fellDue > 0 ? Math.floor(((now.fellDue - unpaidThisMonth) / now.fellDue) * 100) : null, // never 100% while something is unpaid
    months: months.map((m) => ({ month: m.month, fellDue: fromPaise(m.fellDue), received: fromPaise(m.received) })),
    byProject: Object.fromEntries(Object.entries(projects).map(([id, p]) => [id, { toCollect: fromPaise(p.toCollect), late: fromPaise(p.late), received: fromPaise(p.received) }])),
  }
}

export interface LateSale { saleId: string; amount: number; days: number; demands: number }

/** One entry per sale with something late, the most money first: a buyer is called once, whatever the number of demands. */
export function lateSales(demands: DemandRow[], asOf: Date): LateSale[] {
  const sales = new Map<string, { paise: number; days: number; demands: number }>()
  for (const d of inApp(demands)) {
    const days = daysOverdue(d, asOf)
    const owed = d.status === 'PAID' || d.status === 'UPCOMING' ? 0 : outstandingOf(d).total
    if (days <= 0 || owed <= 0) continue
    const s = sales.get(d.saleId) ?? { paise: 0, days: 0, demands: 0 }
    sales.set(d.saleId, { paise: s.paise + owed, days: Math.max(s.days, days), demands: s.demands + 1 })
  }
  return [...sales].map(([saleId, s]) => ({ saleId, amount: fromPaise(s.paise), days: s.days, demands: s.demands })).sort((a, b) => b.amount - a.amount || b.days - a.days)
}

export interface ComingUp { id: string; saleId: string; description: string; amount: number; on: Date; /** Already asked for (then `on` is its due date); otherwise it goes out by itself on that day */ raised: boolean }

/** What the next 30 days bring: demands raised and not late, and instalments that go out by date. Soonest first. */
export function comingUp(raised: DemandRow[], coming: ComingRow[], asOf: Date): ComingUp[] {
  const today = dayOf(asOf)
  const soon = (d: Date | null): d is Date => !!d && dayOf(d) >= today && dayOf(d) <= today + DAYS_AHEAD
  return [
    ...inApp(raised).filter((d) => d.status !== 'PAID' && d.status !== 'UPCOMING' && soon(d.dueDate)).map((d) => ({ id: d.id, saleId: d.saleId, description: d.description, amount: outstandingOf(d).total, on: d.dueDate!, raised: true })),
    ...inApp(coming).filter((d) => d.autoRaise && soon(d.raiseOn)).map((d) => ({ id: d.id, saleId: d.saleId, description: d.description, amount: unpaidOf(d), on: d.raiseOn!, raised: false })),
  ].filter((d) => d.amount > 0).map((d) => ({ ...d, amount: fromPaise(d.amount) })).sort((a, b) => a.on.getTime() - b.on.getTime() || b.amount - a.amount)
}

export interface NextStageMoney { projectId: string; stage: string | null; amount: number; buyers: number; /** Instalments that go out by date within 30 days, whatever the building does */ dated: number }

/** What each building's next stage lets the office ask for: the unpaid part of the demands waiting for it. */
export function nextStageMoney(projects: ProjectRow[], coming: ComingRow[], asOf: Date): NextStageMoney[] {
  const today = dayOf(asOf)
  const waiting = inApp(coming).map((d) => ({ ...d, unpaid: unpaidOf(d) })).filter((d) => d.unpaid > 0)
  return projects.map((p) => {
    const own = waiting.filter((d) => d.projectId === p.id)
    // The next stage that has money waiting for it; a stage no plan uses brings nothing
    const open = stagesOf(p).filter((m) => m.status !== 'COMPLETED')
    const next = open.find((m) => own.some((d) => d.milestoneId === m.id && !d.autoRaise)) ?? open[0]
    const rows = next ? own.filter((d) => d.milestoneId === next.id && !d.autoRaise) : []
    const dated = own.filter((d) => d.autoRaise && d.raiseOn && dayOf(d.raiseOn) >= today && dayOf(d.raiseOn) <= today + DAYS_AHEAD)
    const sum = (list: typeof own) => fromPaise(list.reduce((a, d) => a + d.unpaid, 0))
    return { projectId: p.id, stage: next?.name ?? null, amount: sum(rows), buyers: new Set(rows.map((d) => d.saleId)).size, dated: sum(dated) }
  }).filter((n) => n.stage || n.dated > 0).sort((a, b) => b.amount + b.dated - a.amount - a.dated)
}

// ── Inquiries ──────────────────────────────────────────────────────────────────

const EXPIRING_WITHIN_DAYS = 3

/** Days until a quote runs out (below zero: days since). Null for a quote with no end. */
export const quoteDaysLeft = (validUntil: Date | null, asOf: Date): number | null => (validUntil ? dayOf(validUntil) - dayOf(asOf) : null)

/** An open inquiry whose quote has run out, or is about to. */
export const needsFollowUp = (validUntil: Date | null, asOf: Date): boolean => {
  const left = quoteDaysLeft(validUntil, asOf)
  return left !== null && left <= EXPIRING_WITHIN_DAYS
}

/** "Quote expired 3 days ago", "Quote expires today", "Quote expires in 2 days" */
export function quoteInWords(daysLeft: number): string {
  if (daysLeft === 0) return 'Quote expires today'
  const n = Math.abs(daysLeft)
  const days = `${n} ${n === 1 ? 'day' : 'days'}`
  return daysLeft < 0 ? `Quote expired ${days} ago` : `Quote expires in ${days}`
}
