import type { DbTransaction } from '@/lib/db'

/** A sale that ended (deleted, cancelled or switched) gives back what it held: its parking spaces, and its unit, which can be sold again. */
export async function freeUnitAndParking(tx: DbTransaction, sale: { id: string; unitId: string }) {
  await tx.parkingSlot.updateMany({ where: { saleId: sale.id }, data: { saleId: null } })
  // Back to Inquiry Received if it still has open inquiries, otherwise Available
  const openInquiries = await tx.inquiry.count({ where: { unitId: sale.unitId, status: 'OPEN' } })
  await tx.unit.update({
    where: { id: sale.unitId },
    data: { status: openInquiries > 0 ? 'INQUIRY_RECEIVED' : 'AVAILABLE', statusManual: false, bookedByName: null, bookedByMobile: null },
  })
}
