import { GST_RATE_OPTIONS, gstRateOfSale } from '@/lib/pricing'
import { isStandaloneCharge } from '@/lib/payment-plans'
import { round2 } from '@/lib/money'
import { maskedAadhaar, maskedPan } from '@/lib/pii'
import { phoneFieldValue } from '@/lib/phone'
import type { EditingSale } from '@/components/sales/NewSaleForm'
import type { StoredForm } from '@/lib/sales/request-form'

/** The GST rate the form starts with: the one the sale was charged at, when it is one of the choices, else the project's. */
export function gstRateFor(agreementValue: number, gstAmount: number, projectRate: number): number {
  const rate = Number(gstRateOfSale(agreementValue, gstAmount))
  return (GST_RATE_OPTIONS as readonly number[]).includes(rate) ? rate : projectRate
}

/** What part of the price an instalment is. A charge (stamp duty, parking...) is not a part of the price. */
export const percentOfPrice = (description: string, principal: number, agreementValue: number): number | undefined =>
  !isStandaloneCharge(description) && agreementValue > 0 ? round2((principal / agreementValue) * 100) : undefined

/** A saved buyer for the form. The PAN and Aadhaar are never sent to the screen, only the masked ones, to say they are saved. */
export const buyerForForm = (b: { id: string; fullName: string; email?: string | null; whatsappNumber?: string | null; address?: string | null; panNumber?: string | null; aadhaarNumber?: string | null; receiveComms?: boolean }): EditingSale['buyers'][number] => ({
  id: b.id, fullName: b.fullName, email: b.email ?? '', whatsappNumber: phoneFieldValue(b.whatsappNumber), address: b.address ?? '',
  panNumber: '', aadhaarNumber: '', receiveComms: b.receiveComms,
  savedPan: b.panNumber ? maskedPan(b.panNumber) : null, savedAadhaar: b.aadhaarNumber ? maskedAadhaar(b.aadhaarNumber) : null,
})

/** A new sale that waits for approval, opened in the New Sale form to be corrected. */
export function editingRequest(
  request: { id: string; version: number; status: string; note: string | null },
  form: StoredForm,
  charges: { gstAmount: number; stampDuty: number; registrationCharges: number; parkingCharge: number; carParkingCount: number },
  projectGstRate: number,
): EditingSale {
  return {
    saleId: '', saleNumber: '',
    request: { id: request.id, version: request.version, sentBack: request.status === 'SENT_BACK', note: request.note },
    projectId: form.projectId, unitId: form.unitId, saleType: form.saleType ?? 'FRESH', tenantId: form.tenantId ?? '',
    agreementValue: form.agreementValue, gstRate: gstRateFor(form.agreementValue, charges.gstAmount, projectGstRate), gstAmount: charges.gstAmount,
    stampDuty: charges.stampDuty, registrationCharges: charges.registrationCharges, carParkingCharges: charges.parkingCharge,
    bookingAmount: form.bookingAmount ?? null, bookingDate: form.bookingDate.slice(0, 10),
    parkingCount: charges.carParkingCount, parkingSlotIds: form.parkingSlotIds ?? [],
    parkingTexts: { podium: form.parkingPodiumLevel ?? '', floor: form.parkingFloor ?? '', number: form.parkingNumber ?? '' },
    buyers: form.buyers.map(buyerForForm),
    rows: (form.paymentSchedules ?? []).map((row, i) => ({
      milestoneId: row.milestoneId ?? '', description: row.description, principalAmount: row.principalAmount, gstAmount: row.gstAmount ?? 0,
      isBooking: row.isBooking || undefined, sequence: i, percentOfAV: percentOfPrice(row.description, row.principalAmount, form.agreementValue),
      autoRaise: row.autoRaise || undefined, raiseOn: row.raiseOn?.slice(0, 10) || undefined,
    })),
    commsEnabled: false,
  }
}
