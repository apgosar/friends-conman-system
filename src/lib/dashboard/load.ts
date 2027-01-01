/**
 * What the main dashboard shows, read for one person: only the project asked for, and only what the person's role may see
 * (`dashboardAccess`). A figure someone may not see is not read at all, so it cannot reach the browser. The arithmetic is
 * in ./summary.ts.
 */

import { can } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { listEscalations } from '@/lib/escalations'
import { sumRupees } from '@/lib/money'
import { byReceipt, moneyReceivedIn, RECEIVED_PARTS, refundsPaidIn } from '@/lib/payments/received'
import { refundsToPay } from '@/lib/payments/refund'
import { OUTSTANDING_PAYMENTS } from '@/lib/receivables'
import { activeSale } from '@/lib/soft-delete'
import { OUTSTANDING_SCHEDULE_STATUSES, paymentKindLabel } from '@/lib/status'
import { inProject } from './links'
import {
  buildingOf, comingUp, countUnits, lateSales, moneySummary, monthOf, needsFollowUp, nextStageMoney, queryFrom, quoteDaysLeft,
  type Building, type UnitCount,
} from './summary'

const LIST = 5
const MONTHS = 6
const RECENT_FAILURE_DAYS = 7

export interface DashboardAccess { money: boolean; staff: boolean; admin: boolean }
/** Who sees what. Sales work with customers and units, not with the money of the business. */
export const dashboardAccess = (role: unknown): DashboardAccess => ({ money: can(role, 'finance'), staff: can(role, 'staff'), admin: can(role, 'admin') })

export interface SaleLabel { saleId: string; unit: string; buyer: string; project: string }
export interface ProjectLine { id: string; name: string; units: UnitCount; building: Building }
export interface Action { count: number; one: string; many: string; href: string; urgent?: boolean }

const DEMAND = {
  id: true, saleId: true, description: true, status: true, principalAmount: true, gstAmount: true, interestAmount: true, dueDate: true, demandGeneratedDate: true,
  payments: OUTSTANDING_PAYMENTS, sale: { select: { projectId: true } },
} as const
const SALE_LABEL = {
  id: true, unit: { select: { unitNumber: true } }, project: { select: { name: true } }, buyers: { where: { isPrimary: true }, take: 1, select: { fullName: true } },
} as const

type LabelRow = { id: string; unit: { unitNumber: string }; project: { name: string }; buyers: { fullName: string }[] }
const labelOf = (s: LabelRow): SaleLabel => ({ saleId: s.id, unit: s.unit.unitNumber, buyer: s.buyers[0]?.fullName ?? '-', project: s.project.name })

async function loadMoney(projects: Parameters<typeof nextStageMoney>[0], projectId: string | undefined, asOf: Date) {
  const from = queryFrom(monthOf(asOf) - MONTHS + 1)
  const sale = { ...activeSale, projectId }
  const [raised, waiting, received, latest, refunds] = await Promise.all([
    // Every demand with money owed, and the paid ones that fell due in the months of the chart
    prisma.paymentSchedule.findMany({
      where: {
        sale,
        OR: [
          { status: { in: OUTSTANDING_SCHEDULE_STATUSES } },
          { status: { not: 'UPCOMING' }, OR: [{ dueDate: { gte: from } }, { dueDate: null, demandGeneratedDate: { gte: from } }] },
        ],
      },
      select: DEMAND,
    }),
    prisma.paymentSchedule.findMany({ where: { sale, status: 'UPCOMING' }, select: { ...DEMAND, milestoneId: true, autoRaise: true, raiseOn: true } }),
    prisma.payment.findMany({ where: { ...moneyReceivedIn(projectId), paymentDate: { gte: from } }, select: { ...RECEIVED_PARTS, paymentDate: true, sale: { select: { projectId: true } } } }),
    // More than are listed, because one receipt can be several payments
    prisma.payment.findMany({
      where: moneyReceivedIn(projectId),
      orderBy: { createdAt: 'desc' },
      take: LIST * 10,
      select: { ...RECEIVED_PARTS, id: true, saleId: true, receiptNumber: true, paymentDate: true, mode: true, sale: { select: SALE_LABEL } },
    }),
    prisma.refund.findMany({ where: { ...refundsPaidIn(projectId), refundDate: { gte: queryFrom(monthOf(asOf)) } }, select: { amount: true, refundDate: true } }),
  ])
  const ofProject = <T extends { sale: { projectId: string } }>({ sale: s, ...row }: T) => ({ ...row, projectId: s.projectId })
  const demands = raised.map(ofProject)
  const coming = waiting.map(ofProject)

  const late = lateSales(demands, asOf)
  const soon = comingUp(demands, coming, asOf)
  const lateShown = late.slice(0, LIST)
  const soonShown = soon.slice(0, LIST)
  const sales = await prisma.sale.findMany({ where: { id: { in: [...lateShown, ...soonShown].map((r) => r.saleId) } }, select: SALE_LABEL })
  const labels = new Map(sales.map((s) => [s.id, labelOf(s)]))
  const names = new Map(projects.map((p) => [p.id, p.name]))

  return {
    ...moneySummary(demands, received.map(ofProject), asOf, MONTHS),
    refundedThisMonth: sumRupees(refunds.filter((r) => monthOf(r.refundDate) === monthOf(asOf)).map((r) => Number(r.amount))), // beside what was received, never taken off it
    lateSales: { total: late.length, rows: lateShown.map((r) => ({ ...r, ...labels.get(r.saleId)! })) },
    comingUp: { total: soon.length, amount: sumRupees(soon.map((r) => r.amount)), rows: soonShown.map((r) => ({ ...r, ...labels.get(r.saleId)! })) },
    nextStages: nextStageMoney(projects, coming, asOf).map((n) => ({ ...n, project: names.get(n.projectId)! })),
    recentPayments: byReceipt(latest).slice(0, LIST).map(({ key, first, parts, total }) => ({
      ...labelOf(first.sale),
      key,
      receiptNumber: first.receiptNumber,
      paidOn: first.paymentDate,
      amount: total,
      kind: paymentKindLabel({ mode: first.mode, amount: sumRupees(parts.map((p) => p.amount)), gstPaid: sumRupees(parts.map((p) => p.gstPaid)), interestPaid: sumRupees(parts.map((p) => p.interestPaid)) }),
    })),
  }
}

/** New sales by booking date; the flats given to tenants of the old building are not bookings. Their value only for those who may see money. */
async function loadBookings(projectId: string | undefined, withValue: boolean, asOf: Date) {
  const where = { ...activeSale, projectId, saleType: { not: 'REDEVELOPMENT' } }
  const thisMonth = monthOf(asOf)
  const [recent, latest] = await Promise.all([
    prisma.sale.findMany({ where: { ...where, bookingDate: { gte: queryFrom(thisMonth - 1) } }, select: { id: true, bookingDate: true } }),
    prisma.sale.findMany({ where, orderBy: [{ bookingDate: 'desc' }, { createdAt: 'desc' }], take: LIST, select: { ...SALE_LABEL, bookingDate: true } }),
  ])
  const values = new Map(withValue
    ? (await prisma.sale.findMany({ where: { id: { in: [...recent, ...latest].map((s) => s.id) } }, select: { id: true, agreementValue: true } })).map((s) => [s.id, s.agreementValue])
    : [])
  const inMonth = (month: number) => {
    const sales = recent.filter((s) => monthOf(s.bookingDate) === month)
    return { count: sales.length, value: withValue ? sumRupees(sales.map((s) => values.get(s.id)!)) : null }
  }
  return {
    thisMonth: inMonth(thisMonth),
    lastMonth: inMonth(thisMonth - 1),
    latest: latest.map((s) => ({ ...labelOf(s), bookedOn: s.bookingDate, value: values.get(s.id) ?? null })),
  }
}

async function loadInquiries(projectId: string | undefined, asOf: Date) {
  const open = await prisma.inquiry.findMany({
    where: { status: 'OPEN', unit: { floor: { wing: { projectId } } } },
    orderBy: { validUntil: 'desc' }, // about to run out first, then the ones that ran out most recently
    select: { id: true, unitId: true, customerName: true, validUntil: true, unit: { select: { unitNumber: true, floor: { select: { wing: { select: { project: { select: { id: true, name: true } } } } } } } } },
  })
  const due = open.filter((q) => needsFollowUp(q.validUntil, asOf))
  return {
    open: open.length,
    toFollowUp: due.length,
    rows: due.slice(0, LIST).map((q) => {
      const { project } = q.unit.floor.wing
      return { id: q.id, unitId: q.unitId, customer: q.customerName, unit: q.unit.unitNumber, project: project.name, projectId: project.id, daysLeft: quoteDaysLeft(q.validUntil, asOf)! }
    }),
  }
}

/** `project`: the id in the address; one that does not exist (or is left out) means all projects. `userId`: for what waits for this person alone. */
export async function loadDashboard(role: unknown, project: string | undefined, asOf: Date = new Date(), userId?: string) {
  const access = dashboardAccess(role)
  const projects = await prisma.project.findMany({
    orderBy: { name: 'asc' },
    select: {
      id: true, name: true, expectedCompletion: true, milestoneOrderManual: true,
      milestones: { select: { id: true, name: true, status: true, sequence: true } },
      paymentPlans: { select: { items: { select: { milestoneId: true, sequence: true } } } },
    },
  })
  const chosen = projects.find((p) => p.id === project)
  const projectId = chosen?.id
  const shown = chosen ? [chosen] : projects

  const [unitRows, bookings, money, inquiries, proofs, escalations, failed, toApprove, sentBack, refundsLeft] = await Promise.all([
    prisma.unit.findMany({
      where: { floor: { wing: { projectId } } },
      select: {
        status: true, statusManual: true, floor: { select: { wing: { select: { projectId: true } } } },
        sales: { where: { ...activeSale, saleType: 'REDEVELOPMENT' }, take: 1, select: { id: true } },
      },
    }),
    loadBookings(projectId, access.money, asOf),
    access.money ? loadMoney(shown, projectId, asOf) : null,
    access.staff ? loadInquiries(projectId, asOf) : null,
    access.staff ? prisma.paymentProof.count({ where: { status: 'SENT', sale: { ...activeSale, projectId } } }) : 0,
    access.admin ? listEscalations(asOf, projectId) : [],
    access.admin ? prisma.communicationLog.count({ where: { status: 'FAILED', createdAt: { gte: new Date(asOf.getTime() - RECENT_FAILURE_DAYS * 86_400_000) }, sale: { ...activeSale, projectId } } }) : 0,
    access.admin ? prisma.saleRequest.count({ where: { status: 'WAITING', projectId } }) : 0,
    access.staff && userId ? prisma.saleRequest.count({ where: { status: 'SENT_BACK', createdById: userId, projectId } }) : 0,
    access.admin ? refundsToPay(projectId) : [],
  ])

  const units = unitRows.map((u) => ({ projectId: u.floor.wing.projectId, status: u.status, statusManual: u.statusManual, forTenant: u.sales.length > 0 }))
  // Payments over 30 days late: for management the ones still waiting for its stern reminder, for someone who only reads all of them
  const veryLate: Action = access.admin
    ? { count: escalations.filter((e) => !e.sternSent).length, one: 'stern reminder to approve', many: 'stern reminders to approve', href: inProject('/escalations', projectId), urgent: true }
    : { count: money?.aging.find((a) => a.bucket === '30plus')?.count ?? 0, one: 'payment over 30 days late', many: 'payments over 30 days late', href: inProject('/receivables?bucket=30plus', projectId), urgent: true }
  const actions: Action[] = [
    { count: toApprove, one: 'sale to approve', many: 'sales to approve', href: '/sales/approvals' },
    { count: sentBack, one: 'sale sent back to you', many: 'sales sent back to you', href: '/sales/approvals?tab=sent-back', urgent: true },
    { count: proofs, ...(access.admin ? { one: 'payment proof to check', many: 'payment proofs to check' } : { one: 'payment proof waiting for an administrator', many: 'payment proofs waiting for an administrator' }), href: inProject('/payments', projectId) },
    { count: refundsLeft.length, one: 'refund to pay', many: 'refunds to pay', href: inProject('/payments', projectId) },
    veryLate,
    { count: inquiries?.toFollowUp ?? 0, one: 'inquiry to follow up', many: 'inquiries to follow up', href: '#inquiries' },
    { count: failed, one: 'message failed this week', many: 'messages failed this week', href: inProject('/communications?status=FAILED', projectId), urgent: true },
  ]

  return {
    access,
    projectId: projectId ?? null,
    projects: projects.map((p) => ({ id: p.id, name: p.name })),
    units: countUnits(units),
    lines: shown.map((p): ProjectLine => ({ id: p.id, name: p.name, units: countUnits(units.filter((u) => u.projectId === p.id)), building: buildingOf(p) })),
    bookings,
    money,
    inquiries,
    actions: actions.filter((a) => a.count > 0),
  }
}

export type DashboardData = Awaited<ReturnType<typeof loadDashboard>>
export type DashboardMoney = NonNullable<DashboardData['money']>
