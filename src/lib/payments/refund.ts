/**
 * Money paid back to a buyer after a sale was closed (cancelled, or switched to a cheaper unit). Principal and GST go out of different
 * accounts, so each is a refund of its own, with a number. They can be paid in parts, and never come to more than was agreed.
 */

import { prisma, transaction, type DbTransaction } from '@/lib/db'
import { fail } from '@/lib/errors'
import { z } from '@/lib/validate'
import { dayOf } from '@/lib/interest'
import { toPaise } from '@/lib/money'
import { formatCurrency } from '@/lib/format'
import { nextRefundNumber } from '@/lib/numbering'
import { refundStanding } from '@/lib/sales/closing'
import { PAYMENT_KINDS, PAYMENT_KIND_LABEL, PAYMENT_MODE_VALUES } from '@/lib/status'

export const RefundSchema = z.object({
  kind: z.enum(PAYMENT_KINDS, { message: 'Choose principal or GST' }),
  amount: z.number().finite().positive('Enter the amount paid back').max(100_000_000_000),
  date: z.string().refine((v) => !isNaN(Date.parse(v)), 'Enter the date of the refund'),
  mode: z.enum(PAYMENT_MODE_VALUES, { message: 'Choose a payment mode' }),
  bankName: z.string().trim().min(1, 'Enter the bank name').max(100),
  referenceNumber: z.string().trim().min(1, 'Enter the reference number').max(100),
  remark: z.string().trim().max(500).optional(),
})
export type RefundInput = z.infer<typeof RefundSchema>

/** The closed sale with what was agreed and paid, locked so that two people cannot both pay the last part. */
async function lockClosure(tx: DbTransaction, saleId: string) {
  await tx.$queryRaw`SELECT id FROM sale_closures WHERE "saleId" = ${saleId} FOR UPDATE`
  const sale = await tx.sale.findFirst({ where: { id: saleId, deletedAt: null }, include: { closure: true, refunds: true, project: { select: { name: true } } } })
  if (!sale) throw fail('notFound', 'Sale not found')
  if (!sale.closure) throw fail('conflict', 'A refund is recorded once the sale is cancelled')
  return { sale, standing: refundStanding(sale.closure, sale.refunds) }
}

export async function recordRefund(saleId: string, input: RefundInput, actorId: string) {
  return transaction(async (tx) => {
    const { sale, standing } = await lockClosure(tx, saleId)
    const refundDate = new Date(input.date)
    if (dayOf(refundDate) > dayOf(new Date())) throw fail('invalid', 'The date of the refund cannot be in the future')
    const line = standing.lines.find((l) => l.kind === input.kind)!
    if (toPaise(input.amount) > toPaise(line.left)) {
      const what = PAYMENT_KIND_LABEL[input.kind]
      throw fail('invalid', line.left > 0 ? `The refund is more than the ${formatCurrency(line.left)} of ${what === 'GST' ? what : what.toLowerCase()} still to be paid back` : `Nothing of the ${what === 'GST' ? what : what.toLowerCase()} is left to be paid back`)
    }
    const refund = await tx.refund.create({
      data: {
        saleId, refundNumber: await nextRefundNumber(tx, sale.project.name), kind: input.kind, amount: input.amount, refundDate,
        mode: input.mode, bankName: input.bankName, referenceNumber: input.referenceNumber, remark: input.remark || null, recordedById: actorId,
      },
    })
    await tx.auditLog.create({
      data: {
        userId: actorId, projectId: sale.projectId, entityType: 'refund', entityId: refund.id, action: 'recorded',
        newValues: { refundNumber: refund.refundNumber, saleNumber: sale.saleNumber, kind: input.kind, amount: input.amount, mode: input.mode },
      },
    })
    return refund
  }, { timeout: 30_000, maxWait: 10_000 })
}

/** The closed sales of a project (all of them without an id) whose buyer still gets money back, the one that waits longest first. */
export async function refundsToPay(projectId: string | undefined) {
  const closures = await prisma.saleClosure.findMany({
    where: { sale: { deletedAt: null, projectId }, OR: [{ refundPrincipal: { gt: 0 } }, { refundGst: { gt: 0 } }] },
    orderBy: { closedOn: 'asc' },
    select: {
      saleId: true, closedOn: true, refundPrincipal: true, refundGst: true,
      sale: { select: { refunds: { select: { kind: true, amount: true, deletedAt: true } }, project: { select: { name: true } }, unit: { select: { unitNumber: true } }, buyers: { where: { isPrimary: true }, take: 1, select: { fullName: true } } } },
    },
  })
  return closures.map((c) => ({ saleId: c.saleId, closedOn: c.closedOn, sale: c.sale, standing: refundStanding(c, c.sale.refunds) })).filter((c) => c.standing.left > 0)
}

/** Take back a refund that was entered wrongly (Super Admin). It is kept, marked as reversed, and the amount is to be paid again. */
export async function reverseRefund(refundId: string, reason: string, actorId: string) {
  return transaction(async (tx) => {
    const { count } = await tx.refund.updateMany({ where: { id: refundId, deletedAt: null }, data: { deletedAt: new Date() } })
    const refund = await tx.refund.findUnique({ where: { id: refundId }, include: { sale: { select: { projectId: true, saleNumber: true } } } })
    if (!refund) throw fail('notFound', 'Refund not found')
    if (count === 0) throw fail('conflict', 'This refund has already been reversed')
    await tx.auditLog.create({
      data: {
        userId: actorId, projectId: refund.sale.projectId, entityType: 'refund', entityId: refund.id, action: 'reversed',
        oldValues: { refundNumber: refund.refundNumber, kind: refund.kind, amount: refund.amount }, newValues: { reason, saleNumber: refund.sale.saleNumber },
      },
    })
    return { refundNumber: refund.refundNumber }
  })
}
