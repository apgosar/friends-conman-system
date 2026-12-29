import { computeCharges, pricingFromProject } from '@/lib/pricing'
import { computeOtherCharges } from '@/lib/other-charges'
import { fail } from '@/lib/errors'

type ProjectRates = Parameters<typeof pricingFromProject>[0] & { carParkingIncluded: boolean; carParkingCharges: number }
type ProjectCharges = Parameters<typeof computeOtherCharges>[0]

export interface ChargesInput {
  agreementValue: number
  gstRatePercent?: number
  gstAmount?: number | null
  stampDuty?: number | null
  registrationCharges?: number | null
  carParking?: boolean
  carParkingCount?: number
  carParkingCharges?: number | null
}

/**
 * What a sale costs the buyer besides its price. Charges not supplied are computed from the project's own tax settings; values
 * supplied are accepted (a negotiated figure is legitimate) but must be sane. `overrides` are the ones that differ from the standard:
 * they are audited, and pointed out to the administrator who approves the sale.
 * The other charges come from the project's list for this unit, never from the screen.
 */
export function saleCharges(project: ProjectRates, projectCharges: ProjectCharges, unit: { category: string; carpetAreaSqft: number; configuration: string }, input: ChargesInput) {
  const carParkingCount = input.carParkingCount ?? (input.carParking === true ? 1 : 0)
  const carParking = carParkingCount > 0
  // Whether parking is inside the agreement value is a project setting, not a per-sale choice
  const parkingIncluded = carParking && project.carParkingIncluded
  const pricing = { ...pricingFromProject(project), ...(input.gstRatePercent !== undefined ? { gstRatePercent: input.gstRatePercent } : {}) }
  // Parking inside the agreement value carries no separate parking charge, and no extra registration fee
  const standard = computeCharges(pricing, input.agreementValue, carParking && !parkingIncluded)
  const gstAmount = input.gstAmount ?? standard.gst
  const stampDuty = input.stampDuty ?? standard.stampDuty
  const registrationCharges = input.registrationCharges ?? standard.registration
  const standardParking = project.carParkingCharges * carParkingCount
  const parkingCharge = carParking && !parkingIncluded ? (input.carParkingCharges ?? standardParking) : 0
  if (stampDuty > input.agreementValue || registrationCharges > input.agreementValue) {
    throw fail('invalid', 'Stamp duty and registration charges cannot be more than the agreement value')
  }
  const overrides: Record<string, { standard: number; used: number }> = {}
  for (const [field, used, std] of [['gstAmount', gstAmount, standard.gst], ['stampDuty', stampDuty, standard.stampDuty], ['registrationCharges', registrationCharges, standard.registration]] as const) {
    if (Math.abs(used - std) > 1) overrides[field] = { standard: std, used }
  }
  const other = computeOtherCharges(projectCharges, { carpetAreaSqft: unit.carpetAreaSqft, commercial: unit.category === 'SHOP' || unit.category === 'OFFICE', configuration: unit.configuration })
  return { carParking, carParkingCount, parkingIncluded, gstAmount, stampDuty, registrationCharges, parkingCharge, standardParking, other, overrides }
}
