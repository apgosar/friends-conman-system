import { apiServerError } from '@/lib/api-error'
import { requireRole } from '@/lib/guard'
import { prisma } from '@/lib/db'
import { OUTSTANDING_SCHEDULE_STATUSES, UNIT_STATUS_ORDER, isSaleable, isUnsold } from '@/lib/status'
import { activeSale } from '@/lib/soft-delete'
import { daysOverdue, outstandingAmount, OUTSTANDING_PAYMENTS } from '@/lib/receivables'
import { formatMonthYear } from '@/lib/format'
import { fromPaise } from '@/lib/money'
import { isOfflineCharge } from '@/lib/payment-plans'
import { MONEY_RECEIVED, RECEIVED_PARTS, receivedPaise, refundsPaidIn } from '@/lib/payments/received'

export async function GET() {
  const guard = await requireRole('admin')
  if ('error' in guard) return guard.error

  try {
    const now = new Date()

    // ─── 1. Sales & Revenue ────────────────────────────────────────────────────
    const allSales = await prisma.sale.findMany({
      where: activeSale,
      select: {
        id: true,
        agreementValue: true,
        gstAmount: true,
        bookingAmount: true,
        bookingDate: true,
        projectId: true,
        unitId: true,
        project: { select: { name: true, id: true } },
        unit: { select: { configuration: true } },
      },
    })

    // Monthly sales trend (last 12 months)
    const monthlySales: Record<string, { month: string; count: number; revenue: number }> = {}
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      const label = formatMonthYear(d)
      monthlySales[key] = { month: label, count: 0, revenue: 0 }
    }
    for (const sale of allSales) {
      const d = new Date(sale.bookingDate) // the day it was booked, not the day it was typed in
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      if (monthlySales[key]) {
        monthlySales[key].count++
        monthlySales[key].revenue += (sale.agreementValue ?? 0) + (sale.gstAmount ?? 0)
      }
    }

    // Sales by project
    const salesByProject: Record<string, { project: string; count: number; revenue: number }> = {}
    for (const sale of allSales) {
      const name = sale.project.name
      if (!salesByProject[name]) salesByProject[name] = { project: name, count: 0, revenue: 0 }
      salesByProject[name].count++
      salesByProject[name].revenue += (sale.agreementValue ?? 0) + (sale.gstAmount ?? 0)
    }

    // Sales by configuration
    const salesByConfig: Record<string, { config: string; count: number }> = {}
    for (const sale of allSales) {
      const config = sale.unit?.configuration ?? 'Unknown'
      if (!salesByConfig[config]) salesByConfig[config] = { config, count: 0 }
      salesByConfig[config].count++
    }

    // ─── 2. Inventory ──────────────────────────────────────────────────────────
    const units = await prisma.unit.findMany({
      select: {
        status: true,
        configuration: true,
        carpetAreaSqft: true,
        basePricePerSqft: true,
      },
    })

    const inventoryStatus: Record<string, number> = Object.fromEntries(UNIT_STATUS_ORDER.map((s) => [s, 0]))
    let unsoldInventoryValue = 0
    for (const unit of units) {
      inventoryStatus[unit.status] = (inventoryStatus[unit.status] ?? 0) + 1
      if (isUnsold(unit.status)) {
        unsoldInventoryValue += (unit.carpetAreaSqft ?? 0) * (unit.basePricePerSqft ?? 0)
      }
    }

    // ─── 3. Collections & Finance ──────────────────────────────────────────────
    const today = new Date()
    const payments = await prisma.payment.findMany({
      where: MONEY_RECEIVED,
      select: { ...RECEIVED_PARTS, mode: true },
    })

    const totalCollected = fromPaise(payments.reduce((s, p) => s + receivedPaise(p), 0))
    const totalRefunded = Number((await prisma.refund.aggregate({ where: refundsPaidIn(undefined), _sum: { amount: true } }))._sum.amount ?? 0)

    // Payment mode breakdown, added up in paise
    const paymentByMode: Record<string, number> = {}
    for (const p of payments) {
      const mode = p.mode ?? 'Other'
      paymentByMode[mode] = (paymentByMode[mode] ?? 0) + receivedPaise(p)
    }

    // Overdue demands: what is still owed on each
    const overdueSchedules = await prisma.paymentSchedule.findMany({
      where: { status: { in: OUTSTANDING_SCHEDULE_STATUSES }, dueDate: { lt: today }, sale: activeSale },
      select: { description: true, principalAmount: true, gstAmount: true, interestAmount: true, dueDate: true, payments: OUTSTANDING_PAYMENTS },
    })

    const aging = { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 }
    for (const s of overdueSchedules) {
      if (isOfflineCharge(s.description)) continue // stamp duty and registration are paid outside this application
      const totalDue = outstandingAmount(s)
      const days = daysOverdue(s, today)
      if (days <= 0) continue // due today: not late yet
      if (days <= 30) aging['0-30'] += totalDue
      else if (days <= 60) aging['31-60'] += totalDue
      else if (days <= 90) aging['61-90'] += totalDue
      else aging['90+'] += totalDue
    }

    // Upcoming receivables (next 90 days)
    const next90 = new Date(today.getTime() + 90 * 86400000)
    const upcoming = await prisma.paymentSchedule.findMany({
      where: { status: 'UPCOMING', dueDate: { gte: today, lte: next90 }, sale: activeSale },
      select: { principalAmount: true, gstAmount: true, interestAmount: true, dueDate: true, description: true, payments: OUTSTANDING_PAYMENTS },
      orderBy: { dueDate: 'asc' },
      take: 10,
    })

    // ─── KPI Cards ─────────────────────────────────────────────────────────────
    const totalSalesCount = allSales.length
    const totalSalesValue = allSales.reduce((s, sale) => s + (sale.agreementValue ?? 0) + (sale.gstAmount ?? 0), 0)
    const totalUnits = units.filter((u) => isSaleable(u.status)).length // common areas are not inventory
    const soldUnits = Object.entries(inventoryStatus).filter(([s]) => isSaleable(s) && !isUnsold(s)).reduce((sum, [, n]) => sum + n, 0)
    const overdueAmount = Object.values(aging).reduce((s, v) => s + v, 0)

    return Response.json({
      success: true,
      kpis: {
        totalSalesCount,
        totalSalesValue,
        totalUnits,
        soldUnits,
        unsoldInventoryValue,
        totalCollected,
        totalRefunded,
        overdueAmount,
      },
      monthlySales: Object.values(monthlySales),
      salesByProject: Object.values(salesByProject),
      salesByConfig: Object.values(salesByConfig),
      inventoryStatus: Object.entries(inventoryStatus).filter(([, value]) => value > 0).map(([name, value]) => ({ name, value })),
      paymentByMode: Object.entries(paymentByMode).map(([name, value]) => ({ name, value: fromPaise(value) })),
      aging: [
        { label: '0–30 days', amount: aging['0-30'], tone: 'warn' },
        { label: '31–60 days', amount: aging['31-60'], tone: 'orange' },
        { label: '61–90 days', amount: aging['61-90'], tone: 'danger' },
        { label: '90+ days', amount: aging['90+'], tone: 'severe' },
      ],
      upcomingReceivables: upcoming.map(u => ({
        dueDate: u.dueDate,
        description: u.description,
        amount: outstandingAmount(u),
      })),
    })
  } catch (err) {
    return apiServerError(err, 'reports/analytics')
  }
}
