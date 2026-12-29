import { formatDate, formatDateLong, formatMoney, numberToWords } from '@/lib/format'
import { addressLines } from '@/lib/buyers'
import { percentOf, sumRupees } from '@/lib/money'
import { gstRateOfSale } from '@/lib/pricing'
import { isTdsPayment, paymentKindLabel, paymentModeLabel } from '@/lib/status'
import { bookingDemandOf, isOfflineCharge, isStandaloneCharge } from '@/lib/payment-plans'
import { floorLabel, floorOrdinal, ordinal } from '@/lib/building-structure'
import { dateOfDay, interestNote, interestPolicyOf, interestStartDay, standingOfSchedule } from '@/lib/interest'
import { formatPhoneList } from '@/lib/phone'
import { revealPii } from '@/lib/pii' // agreements carry the real numbers; nothing else does
import { chargeTotals, computeOtherCharges, rsText, type ChargeItem } from '@/lib/other-charges'
import { legacyParkingTexts, slotLabel, type ParkingValues } from '@/lib/parking'

/**
 * The data every document template can use ({{tags}}), built in ONE place for sale agreements, demand letters and
 * receipts. The catalogue shown to users is lib/template-tags.ts: add a tag here and there together.
 */

import { agreementSchedule, type AgreementPlan } from './agreement-schedule'
import type { SaleForDocument, ReceiptPayment, ReceiptSchedule } from './queries'

type Schedule = SaleForDocument['paymentSchedules'][number]

/** Schedules that are asking for money now (a demand letter is about one of these). */
export const DUE_STATUSES = ['DUE', 'OVERDUE_7', 'OVERDUE_15', 'OVERDUE_30', 'OVERDUE_30PLUS']

const SQFT_TO_SQM = 0.092903
/** Names in a line: "A", "A and B", "A, B and C". */
const joinNames = (names: string[]) => {
  const list = names.filter(Boolean)
  return list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : (list[0] ?? '')
}
/** What an amount is of the price, in percent with at most two decimals (15, 7.5). */
const percentOfPrice = (amount: number, agreement: number) => (agreement > 0 ? Number(((amount / agreement) * 100).toFixed(2)) : 0)
const sum = (rows: Schedule[], f: (s: Schedule) => number) => rows.reduce((total, s) => total + f(s), 0)

/** The demand a letter is about: the one named by the caller if given, else the first that is due. */
export function pickDemand(sale: SaleForDocument, milestoneName?: string | null): Schedule | null {
  const named = milestoneName && milestoneName !== '—' && milestoneName !== 'null'
    ? sale.paymentSchedules.find((ps) => ps.milestone?.name === milestoneName || ps.description === milestoneName)
    : undefined
  return named ?? sale.paymentSchedules.find((ps) => DUE_STATUSES.includes(ps.status)) ?? null
}

/** A partner as a document needs them (the PAN is still encrypted here: revealPii turns it into the real number). */
export interface PartnerForDocument { name: string; address: string | null; panNumber: string | null }

/**
 * `partners`: the partners chosen for a sale agreement (none for other documents). `plans`: the project's payment plans for this
 * kind of sale, given for a sale agreement only: its schedule lists every stage of the plan (see agreement-schedule.ts).
 */
export function buildSalePayload(sale: SaleForDocument, partners: PartnerForDocument[] = [], plans?: AgreementPlan[]) {
  const { project, unit, buyers, paymentSchedules: schedules } = sale
  const { company } = project
  const agreement = Number(sale.agreementValue)

  // Every line of the sale's payment schedule; charges (stamp duty, registration, parking) are not instalments of the price
  const lines = (plans ? agreementSchedule(sale, plans) : schedules).filter((ps) => Number(ps.principalAmount) > 0).map((ps) => {
    const principal = Number(ps.principalAmount)
    const gst = Number(ps.gstAmount)
    const isCharge = isStandaloneCharge(ps.description) // stamp duty, registration, parking and the other charges are not instalments of the price
    const pct = isCharge ? 0 : Number(((principal / agreement) * 100).toFixed(2))
    return { isCharge, principal, gst, pct, description: ps.description, scheduledDate: ps.autoRaise && ps.raiseOn ? formatDateLong(ps.raiseOn) : '' }
  })
  const row = (l: (typeof lines)[number], index: number) => ({
    index,
    description: l.description,
    scheduledDate: l.scheduledDate, // a date-based plan: the day the instalment is raised (empty for a milestone)
    percentOfAV: l.pct > 0 ? `${l.pct}%` : '—',
    principalAmount: formatMoney(l.principal),
    principalAmountWords: numberToWords(l.principal),
    gstAmount: formatMoney(l.gst),
    totalAmount: formatMoney(l.principal + l.gst),
  })
  const paymentPlan = lines.map((l, i) => row(l, i + 1))
  /** The instalments of the price (the table in a sale agreement): the same lines without the charges, numbered again. */
  const instalmentLines = lines.filter((l) => !l.isCharge)
  const instalments = instalmentLines.map((l, i) => row(l, i + 1))

  // Money the buyers have already paid: each payment is principal (a part of the price) plus the GST on it
  const allPayments = schedules
    .flatMap((ps) => ps.payments.map((p) => ({ ...p, milestoneName: ps.description })))
    .filter((p) => !p.deletedAt)
    .sort((a, b) => new Date(a.paymentDate).getTime() - new Date(b.paymentDate).getTime())
  const paidPrincipal = allPayments.reduce((total, p) => total + Number(p.amount), 0) // tax deducted at source counts towards the price
  // Money actually received: a TDS adjustment is not a receipt (the buyer pays that tax to the government)
  const payments = allPayments.filter((p) => !isTdsPayment(p))
  const tdsAdjusted = allPayments.filter(isTdsPayment).reduce((total, p) => total + Number(p.amount), 0)
  const receivedTotal = payments.reduce((total, p) => total + Number(p.amount) + Number(p.gstPaid) + Number(p.interestPaid ?? 0), 0)
  // A payment carried over from another unit is one row with its real amount, however many demands of this unit it was spread over
  const asPaid = new Map<string, typeof payments>()
  for (const p of payments) {
    const key = p.movedFromId ? p.receiptNumber || p.movedFromId : p.id
    asPaid.set(key, [...(asPaid.get(key) ?? []), p])
  }
  const receipts = [...asPaid.values()].map((parts) => ({
    ...parts[0],
    milestoneName: [...new Set(parts.map((p) => p.milestoneName))].join(', '),
    amount: sumRupees(parts.map((p) => p.amount)), gstPaid: sumRupees(parts.map((p) => p.gstPaid)), interestPaid: sumRupees(parts.map((p) => p.interestPaid ?? 0)),
  })).map((p, i) => ({
    index: i + 1,
    milestone: p.milestoneName,
    kind: paymentKindLabel(p),
    mode: paymentModeLabel(p.mode ?? ''),
    bank: p.bankName ?? '',
    branch: '', // the branch is not recorded with a payment
    reference: p.referenceNumber ?? '',
    date: formatDate(p.paymentDate),
    amount: formatMoney(Number(p.amount) + Number(p.gstPaid) + Number(p.interestPaid ?? 0)),
  }))

  const bookingSchedule = bookingDemandOf(schedules)
  const bookingAmount = bookingSchedule ? Number(bookingSchedule.principalAmount) : (sale.bookingAmount || 0)
  // The advance named in the agreement is the booking: what has been paid if that is more, else the booking amount agreed
  // (the booking is demanded when the sale is created and may not be recorded as paid yet when the agreement is made)
  const advance = Math.max(paidPrincipal, bookingAmount)
  const tds = percentOf(agreement, project.tdsRatePercent) // what the buyer deducts, at this project's configured rate
  const first = buyers[0]
  const commercial = unit.category === 'SHOP' || unit.category === 'OFFICE'
  // The other charges the sale was made with; a sale from before they were kept is worked out from the project's list now
  const otherCharges: { items: ChargeItem[]; total: number; gst: number } = Array.isArray(sale.otherCharges)
    ? { items: sale.otherCharges as unknown as ChargeItem[], ...chargeTotals(sale.otherCharges as unknown as ChargeItem[]) }
    : computeOtherCharges(project.charges ?? [], { carpetAreaSqft: unit.carpetAreaSqft, commercial, configuration: unit.configuration })
  // The parking spaces the sale took from the project's list; a sale from before the list reads its own text fields instead
  const parkingFields = project.parkingFields ?? []
  const parkingSlots = (sale.parkingSlots ?? []).map((s) => {
    const values = (s.values ?? {}) as ParkingValues
    // Every parking detail of the project is a tag, blank when the space has no value for it
    return { values: Object.fromEntries(parkingFields.map((f) => [f.key, values[f.key] ?? ''])), label: slotLabel(parkingFields, values), type: s.type }
  })
  const parkingTexts = legacyParkingTexts((sale.parkingSlots ?? []).map((s) => ({ values: (s.values ?? {}) as ParkingValues })))
  const buyerNames = joinNames(buyers.map((b) => b.fullName))
  const buyer1Lines = addressLines(first?.address) // a letter writes the address on up to three lines
  const balanceAfterAdvance = agreement - advance

  return {
    saleNumber: sale.saleNumber,
    companyName: company.name,
    companyAddress: company.address,
    companyGstin: company.gstin ?? '',
    companyPan: company.panNumber ?? '',
    contactNumbers: formatPhoneList(project.contactNumbers ?? company.contactNumbers), // the project's own, else the company's
    partners: partners.map((p, i) => ({ index: i + 1, ordinal: ordinal(i + 1), name: p.name, address: p.address ?? '', panNumber: revealPii(p.panNumber) })),
    partnerNames: joinNames(partners.map((p) => p.name)), // "A, B and C", for a line that names all the partners
    partner1Name: partners[0]?.name ?? '',
    partner1Address: partners[0]?.address ?? '',
    partner1Pan: revealPii(partners[0]?.panNumber),
    partner2Name: partners[1]?.name ?? '',
    partner2Address: partners[1]?.address ?? '',
    partner2Pan: revealPii(partners[1]?.panNumber),
    projectName: project.name,
    reraNumber: project.reraNumber ?? '',
    wingName: project.singleWing ? '' : unit.floor.wing.name, // a single-wing project has no wings: empty
    hasWings: !project.singleWing, // for {{#hasWings}}Wing {{wingName}}, {{/hasWings}}
    floorNumber: floorLabel(unit.floor.floorNumber), // G for the ground floor
    floorOrdinal: floorOrdinal(unit.floor.floorNumber), // Ground, 1st, 2nd ...: reads as "on the Ground floor"
    unitNumber: unit.unitNumber,
    configuration: unit.configuration,
    carpetArea: unit.carpetAreaSqft.toString(),
    carpetAreaSqm: (unit.carpetAreaSqft * SQFT_TO_SQM).toFixed(2),
    unitKind: unit.category === 'SHOP' ? 'Shop' : unit.category === 'OFFICE' ? 'Office' : 'Flat',
    premisesType: commercial ? 'Commercial' : 'Residential',
    carParkingCount: String(sale.carParkingCount),
    hasParking: sale.carParkingCount > 0,
    buyerNames,
    buyer1Name: first?.fullName ?? '',
    buyer1Email: first?.email ?? '',
    buyer1Whatsapp: first?.whatsappNumber ?? '',
    buyer1Address: first?.address ?? '',
    buyer1AddressLines: buyer1Lines.join('\n'), // a Word template prints each line on its own line
    buyer1AddressLine1: buyer1Lines[0] ?? '',
    buyer1AddressLine2: buyer1Lines[1] ?? '',
    buyer1AddressLine3: buyer1Lines[2] ?? '',
    buyer1Pan: revealPii(first?.panNumber),
    buyer1Aadhaar: revealPii(first?.aadhaarNumber),
    buyers: buyers.map((b, i) => ({
      index: i + 1,
      ordinal: ordinal(i + 1),
      fullName: b.fullName ?? '',
      panNumber: revealPii(b.panNumber),
      aadhaarNumber: revealPii(b.aadhaarNumber),
      email: b.email ?? '',
      whatsappNumber: b.whatsappNumber ?? '',
      address: b.address ?? '',
      addressLines: addressLines(b.address).join('\n'),
      isPrimary: b.isPrimary ? 'Yes' : 'No',
      hasNext: i < buyers.length - 1, // for "; " between buyers written on one line
    })),
    agreementValue: formatMoney(agreement),
    agreementValueWords: numberToWords(agreement),
    gstAmount: formatMoney(sale.gstAmount),
    gstRate: gstRateOfSale(agreement, Number(sale.gstAmount)), // the rate chosen on the new sale screen, e.g. "5"
    gstRatePercent: gstRateOfSale(agreement, Number(sale.gstAmount)) ? gstRateOfSale(agreement, Number(sale.gstAmount)) + '%' : '', // e.g. "5%"
    stampDuty: formatMoney(sale.stampDuty),
    registrationCharges: formatMoney(sale.registrationCharges),
    carParkingCharges: formatMoney(sale.carParkingCharges),
    parkingPodiumLevel: parkingTexts.podiumLevel || (sale.parkingPodiumLevel ?? ''),
    parkingFloor: parkingTexts.floor || (sale.parkingFloor ?? ''),
    parkingNumber: parkingTexts.number || (sale.parkingNumber ?? ''),
    parkingSummary: parkingSlots.map((s) => s.label).join('; '),
    parkingSlots: parkingSlots.map((s, i) => ({ ...s.values, index: i + 1, label: s.label, type: s.type, hasNext: i < parkingSlots.length - 1 })),
    bookingAmount: formatMoney(bookingAmount),
    bookingAmountWords: numberToWords(bookingAmount),
    bookingPercent: `${percentOfPrice(bookingAmount, agreement)}%`,
    balanceAmount: formatMoney(agreement - bookingAmount),
    balanceAmountWords: numberToWords(agreement - bookingAmount),
    tdsAmount: formatMoney(tds),
    tdsAmountWords: numberToWords(tds),
    bookingDate: formatDate(sale.bookingDate),
    todayDate: formatDate(new Date()),
    agreementDate: sale.agreementDate ? formatDateLong(sale.agreementDate) : '',
    possessionDate: sale.possessionDate ? formatDateLong(sale.possessionDate) : '',
    oldFlatNumber: sale.tenant?.oldFlatNumber ?? '',
    oldArea: sale.tenant?.oldAreaSqft?.toString() ?? '',
    extraArea: sale.tenant?.extraAreaSqft?.toString() ?? '',
    paymentPlan,
    instalments,
    instalmentsTotalPercent: `${Number(instalmentLines.reduce((total, l) => total + l.pct, 0).toFixed(2))}%`,
    instalmentsTotalPrincipal: formatMoney(instalmentLines.reduce((total, l) => total + l.principal, 0)),
    instalmentsTotalGst: formatMoney(instalmentLines.reduce((total, l) => total + l.gst, 0)),
    advancePaid: formatMoney(advance),
    advancePaidWords: numberToWords(advance),
    balanceAfterAdvance: formatMoney(balanceAfterAdvance),
    balanceAfterAdvanceWords: numberToWords(balanceAfterAdvance),
    balancePayable: formatMoney(balanceAfterAdvance - tds),
    balancePayableWords: numberToWords(balanceAfterAdvance - tds),
    receipts,
    paymentBankNames: [...new Set(payments.map((p) => (p.bankName ?? '').trim()).filter(Boolean))].join(', '), // the banks the recorded payments came through
    tdsAdjusted: formatMoney(tdsAdjusted), // TDS credited against the price so far
    receivedTotal: formatMoney(receivedTotal),
    receivedTotalWords: numberToWords(receivedTotal),
    otherCharges: otherCharges.items.map((c, i) => ({ index: i + 1, name: c.name, amount: c.text })),
    otherChargesTotal: rsText(sumRupees([otherCharges.total, otherCharges.gst])),
    paymentPlanTotalAmount: formatMoney(sum(schedules, (s) => Number(s.principalAmount))),
    paymentPlanTotalGst: formatMoney(sum(schedules, (s) => Number(s.gstAmount))),
    paymentPlanGrandTotal: formatMoney(sum(schedules, (s) => Number(s.principalAmount) + Number(s.gstAmount))),
  }
}

const demandFigures = (s: Pick<Schedule, 'principalAmount' | 'gstAmount'>) => {
  const total = Number(s.principalAmount) + Number(s.gstAmount)
  return { principalAmount: formatMoney(s.principalAmount), gstAmount: formatMoney(s.gstAmount), totalDue: formatMoney(total), amountInWords: numberToWords(total) }
}

/**
 * Where the buyer stands when a demand is raised: what the demand is of the price, what has been paid, and what is
 * still to pay, worked out as the sale page does it. What is due is every demand that is not still upcoming (and this
 * one); what is outstanding is that, less what has been paid, with principal and GST apart. Earlier unpaid demands are
 * therefore already in it, and with none the outstanding is just this demand.
 */
const demandPosition = (sale: SaleForDocument, schedule: Schedule) => {
  const agreement = Number(sale.agreementValue)
  const payments = sale.paymentSchedules.flatMap((ps) => ps.payments).filter((p) => !p.deletedAt)
  const paid = payments.reduce((total, p) => total + Number(p.amount), 0)
  const gstPaid = payments.reduce((total, p) => total + Number(p.gstPaid), 0)

  // Stamp duty and registration are paid outside this application: they are never part of what is outstanding
  const raised = sale.paymentSchedules.filter((ps) => !isOfflineCharge(ps.description) && (ps.status !== 'UPCOMING' || ps.id === schedule.id))
  const principalDue = raised.reduce((total, ps) => total + Number(ps.principalAmount), 0)
  const gstDue = raised.reduce((total, ps) => total + Number(ps.gstAmount ?? 0), 0)
  // How much of the price has been asked for: the parking and the other charges are not a part of the price
  const priceDue = raised.filter((ps) => !isStandaloneCharge(ps.description)).reduce((total, ps) => total + Number(ps.principalAmount), 0)
  const outstandingPrincipal = Math.max(0, principalDue - paid)
  const outstandingGst = Math.max(0, gstDue - gstPaid)
  // Interest owed today on the demands raised, and on this one (for the letter)
  const policy = interestPolicyOf(sale.project)
  const outstandingInterest = raised.reduce((total, ps) => total + standingOfSchedule(ps, policy).outstanding, 0)
  const outstanding = outstandingPrincipal + outstandingGst + outstandingInterest
  const own0 = standingOfSchedule(schedule, policy)
  const startDay = interestStartDay({ principalAmount: Number(schedule.principalAmount), dueDate: schedule.dueDate, demandGeneratedDate: schedule.demandGeneratedDate }, policy)
  const showInterest = policy.onDemand === 'ALWAYS' || (policy.onDemand === 'WHEN_ACCRUED' && (own0.accrued > 0 || own0.outstanding > 0))

  // The part of it that belongs to this demand; the rest is carried over from earlier demands
  const own = sale.paymentSchedules.find((ps) => ps.id === schedule.id)
  const ownLive = (own?.payments ?? []).filter((p) => !p.deletedAt)
  const ownPaid = ownLive.reduce((total, p) => total + Number(p.amount) + Number(p.gstPaid), 0)
  const ownPrincipalDue = Math.max(0, Number(schedule.principalAmount) - ownLive.reduce((total, p) => total + Number(p.amount), 0))
  const ownGstDue = Math.max(0, Number(schedule.gstAmount ?? 0) - ownLive.reduce((total, p) => total + Number(p.gstPaid), 0))
  const ownTds = ownLive.filter(isTdsPayment).reduce((total, p) => total + Number(p.amount), 0)
  const ownUnpaid = Math.max(0, Number(schedule.principalAmount) + Number(schedule.gstAmount ?? 0) - ownPaid) + own0.outstanding

  return {
    percentOfAV: `${percentOfPrice(Number(schedule.principalAmount), agreement)}%`,
    // This demand alone, still unpaid (after any payment and any TDS adjusted against it), principal and GST apart
    principalDue: formatMoney(ownPrincipalDue),
    gstDue: formatMoney(ownGstDue),
    dueNow: formatMoney(ownPrincipalDue + ownGstDue),
    dueNowWords: numberToWords(ownPrincipalDue + ownGstDue),
    tdsAdjusted: formatMoney(ownTds),
    receivedTillDate: formatMoney(paid),
    gstReceivedTillDate: formatMoney(gstPaid),
    totalReceivedTillDate: formatMoney(paid + gstPaid),
    // Every demand raised so far, this one included
    principalDueTillDate: formatMoney(principalDue),
    gstDueTillDate: formatMoney(gstDue),
    totalDueTillDate: formatMoney(principalDue + gstDue),
    percentDueTillDate: `${percentOfPrice(priceDue, agreement)}%`,
    raisedDate: schedule.demandGeneratedDate ? formatDate(schedule.demandGeneratedDate) : '',
    dueDate: schedule.dueDate ? formatDate(schedule.dueDate) : '',
    graceDays: String(policy.graceDays),
    outstandingPrincipal: formatMoney(outstandingPrincipal),
    outstandingGst: formatMoney(outstandingGst),
    outstandingWithoutInterest: formatMoney(outstandingPrincipal + outstandingGst),
    totalOutstanding: formatMoney(outstanding),
    gstOutstanding: formatMoney(outstandingGst), // the same as outstandingGst, kept for templates that already use it
    previousOutstanding: formatMoney(Math.max(0, outstanding - ownUnpaid)),
    // Interest on late payment, under the project's settings (see Edit project > Interest)
    outstandingInterest: formatMoney(outstandingInterest),
    interestAccrued: formatMoney(own0.accrued),
    interestOutstanding: formatMoney(own0.outstanding),
    interestRate: `${policy.ratePercent}%`,
    interestStartDate: startDay !== null && policy.enabled ? formatDate(dateOfDay(startDay)) : '',
    interestNote: interestNote(policy, startDay, formatDate),
    showInterest,
    totalPayableWithInterest: formatMoney(Number(schedule.principalAmount) + Number(schedule.gstAmount ?? 0) + own0.outstanding),
  }
}

/** A sale document about one demand (a demand letter). `schedule` null = nothing is due, the payment tags are left empty. */
export function buildDemandPayload(sale: SaleForDocument, schedule: Schedule | null, partners: PartnerForDocument[] = [], plans?: AgreementPlan[]) {
  return {
    ...buildSalePayload(sale, partners, plans),
    milestone: schedule ? { name: schedule.milestone?.name ?? schedule.description } : null,
    // dateBased: the demand comes from a date-based plan (nothing was "completed"); scheduledDate: the date of the plan it was due to be raised
    payment: schedule ? { ...demandFigures(schedule), ...demandPosition(sale, schedule), dateBased: schedule.autoRaise === true, scheduledDate: schedule.raiseOn ? formatDateLong(schedule.raiseOn) : '' } : null,
  }
}

/** A sale document about one payment received (a receipt), with the balance as it stood when that payment was made. */
export function buildReceiptPayload(sale: SaleForDocument, payment: ReceiptPayment, schedule: ReceiptSchedule) {
  const totalSaleValue = Number(sale.agreementValue) + (sale.carParkingCharges ?? 0)
  // The time of the receipt: its last payment (a receipt that covers several demands saves them one after another)
  const receiptTime = new Date(Math.max(new Date(payment.createdAt).getTime(), ...sale.paymentSchedules.flatMap((ps) => ps.payments.filter((p) => !p.deletedAt && !!payment.receiptNumber && p.receiptNumber === payment.receiptNumber).map((p) => new Date(p.createdAt).getTime()))))
  const paidUntilNow = sale.paymentSchedules
    .flatMap((ps) => ps.payments)
    .filter((p) => new Date(p.createdAt) <= receiptTime) // later payments are not on this receipt
    .reduce((total, p) => total + Number(p.amount) + Number(p.gstPaid ?? 0), 0)
  // One receipt can cover several demands (an excess carries to the next ones): its payments share the receipt number
  const covered = sale.paymentSchedules.flatMap((ps) => ps.payments.filter((p) => !p.deletedAt && !!payment.receiptNumber && p.receiptNumber === payment.receiptNumber).map((p) => ({ description: ps.description, payment: p })))
  const lines = covered.length > 0 ? covered : [{ description: schedule.description, payment }]
  const sum = (pick: (p: { amount: unknown; gstPaid: unknown; interestPaid: unknown }) => unknown) => lines.reduce((t, l) => t + Number(pick(l.payment) ?? 0), 0)
  const received = sum((p) => p.amount) + sum((p) => p.gstPaid) + sum((p) => p.interestPaid)
  const names = lines.map((l) => l.description).join(', ')

  return {
    ...buildSalePayload(sale),
    milestone: { name: schedule.description },
    payment: demandFigures(schedule),
    receipt: {
      number: payment.receiptNumber ?? `REC-${payment.id.substring(0, 6).toUpperCase()}`,
      date: formatDate(payment.paymentDate),
      milestone: names, // what the payment is for: Booking, 6th Slab... (every demand the receipt covers)
      kind: paymentKindLabel(payment), // Principal, GST, Principal and interest or Interest
      towards: lines.length === 1 ? `${schedule.description} (${paymentKindLabel(payment)})` : lines.map((l) => `${l.description} (${paymentKindLabel(l.payment)}: ${formatMoney(Number(l.payment.amount) + Number(l.payment.gstPaid ?? 0) + Number(l.payment.interestPaid ?? 0))})`).join('; '),
      principalPaid: formatMoney(sum((p) => p.amount)),
      gstPaid: formatMoney(sum((p) => p.gstPaid)),
      interestPaid: formatMoney(sum((p) => p.interestPaid)),
      amount: formatMoney(received),
      amountWords: numberToWords(received),
      mode: paymentModeLabel(payment.mode ?? ''), // "Cheque", "Demand Draft", "NEFT"... as the Record Payment screen names it
      reference: payment.referenceNumber ?? 'N/A',
      bankName: payment.bankName ?? 'N/A',
      cumulativePaid: formatMoney(paidUntilNow),
      balanceOutstanding: formatMoney(totalSaleValue - paidUntilNow),
    },
  }
}

/** Any of the payloads above: what a template renderer needs. */
export type DocumentPayload = ReturnType<typeof buildSalePayload> & Record<string, unknown>
