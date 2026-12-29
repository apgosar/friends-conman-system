import { prisma } from '@/lib/db'
import { SCHEDULE_ORDER, unitTypeOfCategory } from '@/lib/payment-plans'

/** What the document builders (payload.ts) need loaded for a sale. */
export const saleForDocument = {
  project: { include: { company: true, charges: { orderBy: { sequence: 'asc' } }, parkingFields: { orderBy: { sequence: 'asc' } } } },
  parkingSlots: { orderBy: { sequence: 'asc' } },
  unit: { include: { floor: { include: { wing: true } } } },
  buyers: true,
  tenant: true,
  paymentSchedules: { orderBy: SCHEDULE_ORDER, include: { milestone: true, payments: true, interestWaivers: true } },
} as const

export const loadSaleForDocument = (saleId: string) => prisma.sale.findUnique({ where: { id: saleId }, include: saleForDocument })
export type SaleForDocument = NonNullable<Awaited<ReturnType<typeof loadSaleForDocument>>>

/** The project's payment plans for this sale's type and unit, default first: a sale agreement lists every stage of one (agreement-schedule.ts). */
export const loadPlansForSale = (sale: SaleForDocument) => prisma.paymentPlan.findMany({
  where: { projectId: sale.projectId, saleType: sale.saleType, unitType: unitTypeOfCategory(sale.unit.category) },
  orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
  select: { bookingPercent: true, items: { orderBy: { sequence: 'asc' }, select: { milestoneId: true, percentOfAV: true, milestone: { select: { name: true, status: true } } } } },
})

/**
 * A payment with what its receipt needs. One that was carried over from the unit the buyer switched from has the receipt that was issued
 * then, so the payment it came from is loaded. `onSale`: only when the payment asked for is on this sale (a buyer sees their own).
 */
export async function loadPaymentForReceipt(paymentId: string, onSale?: string) {
  let asked = await prisma.payment.findUnique({ where: { id: paymentId }, select: { id: true, saleId: true, movedFromId: true } })
  if (onSale && asked?.saleId !== onSale) return null
  while (asked?.movedFromId) asked = await prisma.payment.findUnique({ where: { id: asked.movedFromId }, select: { id: true, saleId: true, movedFromId: true } })
  if (!asked) return null
  return prisma.payment.findUnique({
    where: { id: asked.id },
    include: { schedule: { include: { milestone: true, sale: { include: saleForDocument } } } },
  })
}
type PaymentWithContext = NonNullable<Awaited<ReturnType<typeof loadPaymentForReceipt>>>
export type ReceiptPayment = Omit<PaymentWithContext, 'schedule'>
export type ReceiptSchedule = NonNullable<PaymentWithContext['schedule']>

export const findActiveTemplate = (projectId: string, type: string) => prisma.template.findFirst({ where: { projectId, type, isActive: true } })
/** Every active template of a type that holds several documents (the possession documents), by name. */
export const findActiveTemplates = (projectId: string, type: string) => prisma.template.findMany({ where: { projectId, type, isActive: true }, orderBy: { name: 'asc' } })
