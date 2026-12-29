/**
 * A sale that ends before handover: cancelled (the buyer backs out or cannot pay), or closed because the buyer switched to another
 * unit of the project. Unlike deleting, which is for a sale entered by mistake, everything stays on record: the buyers, the agreement,
 * the demands and every receipt as issued. Its status is CANCELLED either way, so whatever leaves out cancelled sales leaves it out;
 * the closure (SaleClosure) says which of the two it was, why, and what goes back to the buyer. Nothing is sent to the buyers.
 */

import type { Prisma } from '@prisma/client'
import { transaction, type DbTransaction } from '@/lib/db'
import { fail } from '@/lib/errors'
import { z } from '@/lib/validate'
import { dayOf } from '@/lib/interest'
import { toPaise } from '@/lib/money'
import { formatCurrency, formatDate } from '@/lib/format'
import { activeSale } from '@/lib/soft-delete'
import { syncSaleLifecycle } from '@/lib/sale-lifecycle'
import { movePayments } from '@/lib/payments/move-payments'
import { CANCEL_REASONS, SWITCHED_UNIT, paidOnSale, type ClosureKind } from '@/lib/sales/closing'
import { SALE_TRANSACTION, afterSaleCreated, createSaleIn, zMoney } from '@/lib/sales/create-sale'
import { freeUnitAndParking } from '@/lib/sales/free-unit'
import { RequestChangeSchema, applyChange } from '@/lib/sales/request-form'

const note = z.string().trim().max(500, 'The note is too long (maximum 500 characters)').optional()

export const CancelSaleSchema = z.object({
  date: z.string().refine((v) => !isNaN(Date.parse(v)), 'Enter the date of the cancellation'),
  reason: z.enum(CANCEL_REASONS, { message: 'Choose the reason' }),
  note,
  refundPrincipal: zMoney,
  refundGst: zMoney,
}).refine((v) => v.reason !== 'OTHER' || !!v.note, { path: ['note'], message: 'Say why the sale is cancelled' })
export type CancelSaleInput = z.infer<typeof CancelSaleSchema>

/** The New Sale form for the unit the buyer moves to. A buyer of the old sale keeps their saved PAN and Aadhaar when these are left blank. */
export const SwitchSaleSchema = RequestChangeSchema.omit({ version: true, tenantId: true }).extend({ note })
export type SwitchSaleInput = z.infer<typeof SwitchSaleSchema>

/** The sale, locked, once it is sure that it can be closed. */
async function lockForClosing(tx: DbTransaction, saleId: string) {
  await tx.$queryRaw`SELECT id FROM sales WHERE id = ${saleId} FOR UPDATE`
  const sale = await tx.sale.findFirst({
    where: { id: saleId, ...activeSale },
    include: { payments: { where: { deletedAt: null } }, buyers: { orderBy: { sequence: 'asc' }, include: { kycDocuments: true } }, _count: { select: { paymentProofs: { where: { status: 'SENT' } } } } },
  })
  if (!sale) throw fail('notFound', 'Sale not found, or it has already been closed')
  if (sale.possessionDate) throw fail('conflict', 'The unit has been handed over, so this sale can no longer be closed')
  if (sale._count.paymentProofs > 0) throw fail('conflict', 'The buyer sent a payment proof that is not checked yet. Check it on the Payments page first')
  return sale
}
type SaleToClose = Awaited<ReturnType<typeof lockForClosing>>

/** The sale stops here: its unit, parking and tenant are free, and what was still to be sent to the buyers is not sent any more. */
async function release(tx: DbTransaction, sale: SaleToClose) {
  await tx.sale.update({ where: { id: sale.id }, data: { status: 'CANCELLED', tenantId: null } })
  await freeUnitAndParking(tx, sale)
  await tx.communicationLog.updateMany({ where: { saleId: sale.id, status: { in: ['PENDING', 'QUEUED', 'HELD'] } }, data: { status: 'SKIPPED' } })
}

const recordClosure = async (tx: DbTransaction, sale: SaleToClose, actorId: string, data: { kind: ClosureKind; closedOn: Date; reason: string; note?: string; refundPrincipal: number; refundGst: number; newSaleId?: string }, more: Record<string, unknown>) => {
  await tx.saleClosure.create({ data: { ...data, note: data.note || null, saleId: sale.id, closedById: actorId } })
  await tx.auditLog.create({
    data: {
      userId: actorId, projectId: sale.projectId, entityType: 'sale', entityId: sale.id, action: data.kind.toLowerCase(),
      oldValues: { saleNumber: sale.saleNumber, status: sale.status, unitId: sale.unitId, tenantId: sale.tenantId },
      newValues: { ...data, closedOn: data.closedOn.toISOString(), ...more } as Prisma.InputJsonValue,
    },
  })
}

/** Cancel a sale. What goes back to the buyer is agreed here; the refunds themselves are recorded as they are paid (lib/payments/refund.ts). */
export async function cancelSale(saleId: string, input: CancelSaleInput, actorId: string) {
  return transaction(async (tx) => {
    const sale = await lockForClosing(tx, saleId)
    const closedOn = new Date(input.date)
    if (dayOf(closedOn) > dayOf(new Date())) throw fail('invalid', 'The date of the cancellation cannot be in the future')
    if (dayOf(closedOn) < dayOf(sale.bookingDate)) throw fail('invalid', 'The date of the cancellation cannot be before the booking date')
    const lastPaid = sale.payments.reduce<Date | null>((d, p) => (!d || p.paymentDate > d ? p.paymentDate : d), null)
    if (lastPaid && dayOf(closedOn) < dayOf(lastPaid)) throw fail('invalid', `The date of the cancellation cannot be before the last payment, on ${formatDate(lastPaid)}`)
    const paid = paidOnSale(sale.payments)
    if (toPaise(input.refundPrincipal) > toPaise(paid.principal)) throw fail('invalid', `The refund of principal is more than the ${formatCurrency(paid.principal)} received`)
    if (toPaise(input.refundGst) > toPaise(paid.gst)) throw fail('invalid', `The refund of GST is more than the ${formatCurrency(paid.gst)} received`)

    await release(tx, sale)
    await recordClosure(tx, sale, actorId, { kind: 'CANCELLED', closedOn, reason: input.reason, note: input.note, refundPrincipal: input.refundPrincipal, refundGst: input.refundGst }, { received: paid.total, tds: paid.tds })
    return { saleNumber: sale.saleNumber }
  }, SALE_TRANSACTION)
}

/**
 * Move a buyer to another unit of the same project: the old sale is closed, a new one is made by the same rules as any other, and
 * every payment goes across. All together or not at all. Money the new price has no room for becomes a refund to pay.
 */
export async function switchSale(saleId: string, { note: why, ...input }: SwitchSaleInput, actorId: string) {
  const result = await transaction(async (tx) => {
    const sale = await lockForClosing(tx, saleId)
    if (input.unitId === sale.unitId) throw fail('invalid', 'Choose the unit the buyer is moving to')
    // PAN and Aadhaar go across as they are stored: encrypted, and never read here
    const saved = { ...input, projectId: sale.projectId, buyers: sale.buyers.map((b) => ({ id: b.id, fullName: b.fullName, whatsappNumber: b.whatsappNumber ?? '', address: b.address ?? '', panNumber: b.panNumber ?? '', aadhaarNumber: b.aadhaarNumber ?? '' })) }

    await release(tx, sale) // first, so that the buyer can keep the same parking, and the tenant can move along
    const created = await createSaleIn(tx, { ...applyChange(saved, input), tenantId: input.saleType === 'REDEVELOPMENT' ? sale.tenantId : null }, actorId)
    const money = await movePayments(tx, { fromSaleId: sale.id, toSaleId: created.id })
    await copyKyc(tx, sale, created.id, input.buyers.map((b) => b.id))
    await syncSaleLifecycle(created.id, tx)
    await recordClosure(tx, sale, actorId, { kind: 'SWITCHED', closedOn: new Date(), reason: SWITCHED_UNIT, note: why, refundPrincipal: money.leftPrincipal, refundGst: money.leftGst, newSaleId: created.id }, { newSaleNumber: created.saleNumber, moved: money.moved, tds: money.tds })
    return { saleId: created.id, saleNumber: created.saleNumber, refund: money.leftPrincipal + money.leftGst }
  }, SALE_TRANSACTION)
  await afterSaleCreated(result.saleId)
  return result
}

/** The identity documents a buyer gave go along, so nobody has to give them twice. `cameFrom`: for each new buyer in order, the old one it is. */
async function copyKyc(tx: DbTransaction, sale: SaleToClose, newSaleId: string, cameFrom: (string | undefined)[]) {
  const buyers = await tx.buyer.findMany({ where: { saleId: newSaleId }, orderBy: { sequence: 'asc' }, select: { id: true } })
  const rows = buyers.flatMap((b, i) => (sale.buyers.find((old) => old.id === cameFrom[i])?.kycDocuments ?? [])
    .map((d) => ({ buyerId: b.id, docType: d.docType, fileUrl: d.fileUrl, status: d.status, rejectionReason: d.rejectionReason, verifiedAt: d.verifiedAt })))
  if (rows.length > 0) await tx.kycDocument.createMany({ data: rows })
}
