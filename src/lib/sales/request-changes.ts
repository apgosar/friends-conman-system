import { isSameMoney, type StoredForm } from '@/lib/sales/request-form'
import { formatCurrency, formatDate } from '@/lib/format'

/** One thing that was changed in a new sale waiting for approval. Personal details are only named, never repeated. */
export interface FormChange { what: string; from?: string; to?: string }

const BUYER_FIELDS = [['fullName', 'name'], ['panNumber', 'PAN'], ['aadhaarNumber', 'Aadhaar'], ['email', 'email'], ['whatsappNumber', 'mobile number'], ['address', 'address'], ['receiveComms', 'who is contacted']] as const

const money = (v: number | null | undefined) => (v === null || v === undefined ? 'Not entered' : formatCurrency(v))

/**
 * What differs between two versions of the form, in words for the record of the sale. `unitNames`: unit id to unit number.
 * It is kept in the audit log for good, so it carries figures but no buyer's details, only which detail was changed.
 */
export function formChanges(before: StoredForm, after: StoredForm, unitNames: Record<string, string> = {}): FormChange[] {
  const out: FormChange[] = []
  if (before.unitId !== after.unitId) out.push({ what: 'Unit', from: unitNames[before.unitId], to: unitNames[after.unitId] })
  if (before.saleType !== after.saleType || (before.tenantId ?? '') !== (after.tenantId ?? '')) out.push({ what: 'Sale type or tenant' })
  for (const [key, what] of [['agreementValue', 'Agreement value'], ['gstAmount', 'GST'], ['stampDuty', 'Stamp duty'], ['registrationCharges', 'Registration'], ['carParkingCharges', 'Parking charge'], ['bookingAmount', 'Booking amount']] as const) {
    if (!isSameMoney(before[key], after[key])) out.push({ what, from: money(before[key]), to: money(after[key]) })
  }
  if ((before.carParkingCount ?? 0) !== (after.carParkingCount ?? 0)) out.push({ what: 'Car parks', from: String(before.carParkingCount ?? 0), to: String(after.carParkingCount ?? 0) })
  else if (parkingOf(before) !== parkingOf(after)) out.push({ what: 'Parking space' })
  if (before.bookingDate.slice(0, 10) !== after.bookingDate.slice(0, 10)) out.push({ what: 'Booking date', from: formatDate(before.bookingDate), to: formatDate(after.bookingDate) })

  const old = new Map(before.buyers.map((b) => [b.id, b]))
  after.buyers.forEach((b, i) => {
    const was = old.get(b.id)
    if (!was) { out.push({ what: `Buyer ${i + 1} added` }); return }
    const changed = BUYER_FIELDS.filter(([key]) => (was[key] ?? '') !== (b[key] ?? '')).map(([, label]) => label)
    if (changed.length > 0) out.push({ what: `Buyer ${i + 1}: ${changed.join(', ')}` })
  })
  const kept = new Set(after.buyers.map((b) => b.id))
  const removed = before.buyers.filter((b) => !kept.has(b.id)).length
  if (removed > 0) out.push({ what: removed === 1 ? 'A buyer removed' : `${removed} buyers removed` })
  if (before.buyers.length === after.buyers.length && removed === 0 && before.buyers.some((b, i) => b.id !== after.buyers[i].id)) out.push({ what: 'Order of the buyers' })

  if (planOf(before) !== planOf(after)) out.push({ what: 'Payment plan' })
  return out
}

const parkingOf = (f: StoredForm) => JSON.stringify([[...(f.parkingSlotIds ?? [])].sort(), f.parkingPodiumLevel ?? '', f.parkingFloor ?? '', f.parkingNumber ?? ''])
const planOf = (f: StoredForm) => JSON.stringify((f.paymentSchedules ?? []).map((r) => [r.description, r.principalAmount, r.gstAmount ?? 0, r.milestoneId ?? '', r.raiseOn ?? '']))
