import type { DbTransaction } from '@/lib/db'
import { syncAccruals } from '@/lib/interest-ledger'
import { fromPaise, toPaise } from '@/lib/money'
import { SCHEDULE_ORDER, settlementOrder } from '@/lib/payment-plans'
import { paidOnSale } from '@/lib/sales/closing'
import { isTdsPayment, statusAfterPayment } from '@/lib/status'
import { spread, type DemandPart } from './spread'

/** For a query of payments: the sale and unit that one carried over by a switch came from. */
export const MOVED_FROM = { select: { sale: { select: { saleNumber: true, unit: { select: { unitNumber: true } } } } } } as const

/** What was carried over, and what the new unit's price had no room for (in rupees): that goes back to the buyer. */
export interface MovedMoney { moved: number; tds: number; leftPrincipal: number; leftGst: number }

/**
 * The buyer switched to another unit: every payment of the old sale is put against the demands of the new one, in their order,
 * principal to principal and GST to GST. Each keeps its date, bank, reference and receipt number, and points at the payment it came
 * from, which stays on the old sale as it was. Late interest that was paid counts towards the new price. The caller's transaction.
 */
export async function movePayments(tx: DbTransaction, args: { fromSaleId: string; toSaleId: string }): Promise<MovedMoney> {
  const payments = await tx.payment.findMany({ where: { saleId: args.fromSaleId, deletedAt: null }, orderBy: [{ paymentDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] })
  const schedules = await tx.paymentSchedule.findMany({ where: { saleId: args.toSaleId }, orderBy: SCHEDULE_ORDER })
  const owed: DemandPart[] = (schedules.length > 0 ? settlementOrder(schedules, schedules[0].id) : [])
    .map((s) => ({ scheduleId: s.id, principal: toPaise(s.principalAmount), gst: toPaise(s.gstAmount), interest: 0 })) // new demands: no interest yet
  const demandOf = new Map(owed.map((d) => [d.scheduleId, d]))

  // More than the new unit costs: the tax credits go first, because only money that came to us can go back to the buyer
  const room = owed.reduce((t, d) => t + d.principal, 0)
  const paid = paidOnSale(payments)
  if (toPaise(paid.principal) + toPaise(paid.tds) > room) payments.sort((a, b) => Number(isTdsPayment(b)) - Number(isTdsPayment(a)))

  const left = { PRINCIPAL: 0, GST: 0 }
  const rows = payments.flatMap((p) => (['PRINCIPAL', 'GST'] as const).flatMap((kind) => {
    const amount = kind === 'GST' ? toPaise(p.gstPaid) : toPaise(p.amount) + toPaise(p.interestPaid)
    const result = spread(owed, kind, amount, 'PRINCIPAL_FIRST')
    if (!isTdsPayment(p)) left[kind] += result.left
    return result.parts.map((part) => {
      const demand = demandOf.get(part.scheduleId)!
      demand.principal -= part.principal
      demand.gst -= part.gst
      return {
        scheduleId: part.scheduleId, saleId: args.toSaleId, amount: fromPaise(part.principal), gstPaid: fromPaise(part.gst), interestPaid: 0,
        mode: p.mode, referenceNumber: p.referenceNumber, bankName: p.bankName, remark: p.remark, paymentDate: p.paymentDate, clearedDate: p.clearedDate,
        receiptNumber: p.receiptNumber, receiptSent: p.receiptSent, movedFromId: p.id,
      }
    })
  }))
  if (rows.length > 0) await tx.payment.createMany({ data: rows })

  for (const id of new Set(rows.map((r) => r.scheduleId))) {
    const demand = demandOf.get(id)!
    const schedule = schedules.find((s) => s.id === id)!
    await tx.paymentSchedule.update({ where: { id }, data: { status: statusAfterPayment(schedule.status, demand.principal === 0 && demand.gst === 0) } })
    await syncAccruals(tx, id, new Date())
  }
  return { moved: fromPaise(toPaise(paid.total) - left.PRINCIPAL - left.GST), tds: paid.tds, leftPrincipal: fromPaise(left.PRINCIPAL), leftGst: fromPaise(left.GST) }
}
