import type { DuplicateContact } from '@/lib/buyers'
import { formatDate, formatRupees } from '@/lib/format'

/** Something in a new sale that deserves a look before it is approved. None of it stops the approval. */
export interface PointToCheck { text: string; href?: string }

export interface SameContact { saleId: string; saleNumber: string; unit: string; project: string; buyer: string; whatsappNumber: string | null; email: string | null }

const CHARGE_LABEL: Record<string, string> = { gstAmount: 'GST', stampDuty: 'Stamp duty', registrationCharges: 'Registration' }

export function pointsToCheck(sale: {
  agreementValue: number
  /** From belowMinimum(): what to say when the price is below the project's minimum */
  lowPrice: string[]
  buyers: { fullName: string; whatsappNumber?: string | null; email?: string | null }[]
  /** From saleCharges(), worked out at the project's own GST rate */
  charges: { overrides: Record<string, { standard: number; used: number }>; carParking: boolean; parkingIncluded: boolean; parkingCharge: number; standardParking: number }
  quotation: { customerName: string; agreementValue: number; createdAt: Date } | null
  /** Buyers of other active sales with the phone or email of one of these */
  others: SameContact[]
  duplicates: DuplicateContact[]
}): PointToCheck[] {
  const points: PointToCheck[] = sale.lowPrice.map((text) => ({ text }))
  const { quotation, charges } = sale
  if (quotation && quotation.agreementValue - sale.agreementValue >= 1) {
    points.push({ text: `The price is ${formatRupees(quotation.agreementValue - sale.agreementValue)} below the quotation given to ${quotation.customerName} on ${formatDate(quotation.createdAt)} (${formatRupees(quotation.agreementValue)})` })
  }
  for (const [field, { standard, used }] of Object.entries(charges.overrides)) points.push({ text: `${CHARGE_LABEL[field]} is ${formatRupees(used)}. The project's standard is ${formatRupees(standard)}` })
  if (charges.carParking && !charges.parkingIncluded && Math.abs(charges.parkingCharge - charges.standardParking) > 1) {
    points.push({ text: `Parking is ${formatRupees(charges.parkingCharge)}. The project's standard is ${formatRupees(charges.standardParking)}` })
  }
  for (const other of sale.others) {
    const buyer = sale.buyers.find((b) => sameText(b.whatsappNumber, other.whatsappNumber) || sameText(b.email, other.email))
    if (!buyer) continue
    const what = sameText(buyer.whatsappNumber, other.whatsappNumber) ? 'mobile number' : 'email'
    points.push({ text: `${buyer.fullName} has the same ${what} as ${other.buyer}, a buyer in sale ${other.saleNumber} (${other.unit}, ${other.project})`, href: `/sales/${other.saleId}` })
  }
  for (const d of sale.duplicates) {
    points.push({ text: `${d.name} has the same ${d.mobile && d.email ? 'mobile number and email' : d.mobile ? 'mobile number' : 'email'} as ${d.sameAs}, so messages would reach them twice` })
  }
  return points
}

const sameText = (a: string | null | undefined, b: string | null | undefined) => !!a?.trim() && a.trim().toLowerCase() === b?.trim().toLowerCase()
