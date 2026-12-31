import { prisma } from '@/lib/db'
import { minimumPricesOf } from '@/lib/minimum-price'
import { pricingFromProject } from '@/lib/pricing'
import type { ParkingValues } from '@/lib/parking'
import { OPEN_REQUEST, freeSlots } from '@/lib/sales/holds'

/**
 * The projects, with what the new sale screen needs of each: the units still for sale, the free parking spaces, the other charges,
 * the payment plans. The edit screen of a sale uses the same, and also lists the sale's own unit and its own parking spaces, and so
 * does the screen that corrects a new sale waiting for approval (`requestId`). `projectId`: just that
 * project; `approvalOnly`: just the projects whose new sales wait for approval.
 */
export async function loadSaleFormProjects(own: { unitId?: string; saleId?: string; requestId?: string; projectId?: string; approvalOnly?: boolean } = {}) {
  const projects = await prisma.project.findMany({
    where: { id: own.projectId, ...(own.approvalOnly && { saleApproval: true }) },
    include: {
      wings: {
        include: {
          floors: {
            include: {
              units: {
                // INQUIRY_RECEIVED units are still unsold, so they must stay selectable; one on hold for a sale waiting for approval is not
                where: { OR: [{ status: { in: ['AVAILABLE', 'INQUIRY_RECEIVED'] }, requests: { none: OPEN_REQUEST } }, ...(own.unitId ? [{ id: own.unitId }] : [])] }
              }
            }
          }
        }
      },
      tenants: true,
      charges: { orderBy: { sequence: 'asc' } },
      parkingFields: { orderBy: { sequence: 'asc' } },
      // Only the spaces still free: none sold, on hold, or allotted outside the app
      parkingSlots: { where: { OR: [freeSlots(own.requestId), ...(own.saleId ? [{ saleId: own.saleId }] : [])] }, orderBy: { sequence: 'asc' } },
      company: { select: { partners: { where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } } } },
      paymentPlans: {
        orderBy: { name: 'asc' },
        include: { items: { orderBy: { sequence: 'asc' }, include: { milestone: { select: { id: true, name: true, status: true } } } } },
      },
    },
    orderBy: { createdAt: 'desc' }
  })

  return projects.map(p => {
    const units = p.wings.flatMap(w => w.floors.flatMap(f => f.units.map(u => ({
      id: u.id,
      unitNumber: u.unitNumber,
      configuration: u.configuration,
      wingName: w.name,
      floorNumber: f.floorNumber,
      carpetAreaSqft: u.carpetAreaSqft,
      category: u.category,
    }))))
    return {
      id: p.id,
      name: p.name,
      type: p.type,
      saleApproval: p.saleApproval, // a new sale of this project waits for an administrator
      carParkingCharges: p.carParkingCharges,
      carParkingIncluded: p.carParkingIncluded,
      charges: p.charges.map((c) => ({ name: c.name, amountType: c.amountType, amount: c.amount, appliesTo: c.appliesTo, configuration: c.configuration, gstPercent: c.gstPercent })), // the other charges, due with the last milestone
      parkingFields: p.parkingFields.map((f) => ({ key: f.key, name: f.name })),
      parkingSlots: p.parkingSlots.map((s) => ({ id: s.id, values: (s.values ?? {}) as ParkingValues, type: s.type })),
      partners: p.company.partners, // the active partners a sale agreement can name
      pricing: pricingFromProject(p),
      minimumPrices: minimumPricesOf(p), // a price below these is warned about
      singleWing: p.singleWing, // no wing name is shown for the project
      units,
      tenants: p.tenants.map(t => ({ id: t.id, name: t.name, oldFlatNumber: t.oldFlatNumber })),
      // The plans a sale can follow: the form picks the default for the sale type and unit type, and lets the user switch
      paymentPlans: p.paymentPlans.map(plan => ({
        id: plan.id,
        name: plan.name,
        saleType: plan.saleType,
        unitType: plan.unitType,
        isDefault: plan.isDefault,
        bookingPercent: plan.bookingPercent,
        items: plan.items.map(i => ({ milestoneId: i.milestone.id, name: i.milestone.name, sequence: i.sequence, percentOfAV: i.percentOfAV, status: i.milestone.status })),
      }))
    }
  })

}
