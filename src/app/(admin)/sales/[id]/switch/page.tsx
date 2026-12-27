import { notFound } from 'next/navigation'
import { prisma } from '@/lib/db'
import { auth } from '@/lib/auth'
import { can } from '@/lib/authz'
import TopNav from '@/components/layout/TopNav'
import NewSaleForm, { type SwitchingSale } from '@/components/sales/NewSaleForm'
import { interestPolicyOf, standingOfSchedule } from '@/lib/interest'
import { sumRupees } from '@/lib/money'
import { paidOnSale } from '@/lib/sales/closing'
import { buyerForForm } from '@/lib/sales/editing-sale'
import { loadSaleFormProjects } from '@/lib/sales/form-projects'
import { activeSale } from '@/lib/soft-delete'

/**
 * Move a buyer to another unit of the same project (administrators): the new sale screens, with the buyers and the parking of the sale
 * they have. As when editing, the PAN and Aadhaar are never sent here, only the masked ones, to say they are saved.
 */
export default async function SwitchUnitPage(props: PageProps<'/sales/[id]/switch'>) {
  const { id } = await props.params
  if (!can((await auth())?.user?.role, 'admin')) notFound()

  const sale = await prisma.sale.findFirst({
    where: { id, ...activeSale, possessionDate: null },
    include: {
      project: true,
      unit: { select: { unitNumber: true } },
      parkingSlots: { orderBy: { sequence: 'asc' }, select: { id: true } },
      buyers: { orderBy: { sequence: 'asc' } },
      paymentSchedules: { include: { payments: true, interestWaivers: true } },
    },
  })
  if (!sale) notFound()

  const policy = interestPolicyOf(sale.project)
  const price = Number(sale.agreementValue)
  const gst = Number(sale.gstAmount)
  const total = sumRupees(sale.paymentSchedules.flatMap((s) => [s.principalAmount, s.gstAmount]))
  const switching: SwitchingSale = {
    saleId: sale.id,
    saleNumber: sale.saleNumber,
    projectId: sale.projectId,
    unitId: sale.unitId,
    unitNumber: sale.unit.unitNumber,
    saleType: sale.saleType,
    tenantId: sale.tenantId ?? '',
    parkingCount: sale.carParkingCount,
    parkingSlotIds: sale.parkingSlots.map((p) => p.id),
    parkingTexts: { podium: sale.parkingPodiumLevel ?? '', floor: sale.parkingFloor ?? '', number: sale.parkingNumber ?? '' },
    buyers: sale.buyers.map(buyerForForm),
    cost: { price, gst, charges: sumRupees([total, -price, -gst]) },
    paid: paidOnSale(sale.paymentSchedules.flatMap((s) => s.payments)),
    unpaidInterest: sumRupees(sale.paymentSchedules.map((s) => standingOfSchedule(s, policy).outstanding)),
  }

  return (
    <>
      <TopNav title="Switch Unit" subtitle={`${sale.saleNumber}: move from ${sale.unit.unitNumber} to another unit, with the payments`} />
      <div className="admin-content">
        <NewSaleForm projects={await loadSaleFormProjects({ projectId: sale.projectId, saleId: sale.id })} switching={switching} />
      </div>
    </>
  )
}
