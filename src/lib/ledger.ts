import { formatCurrency, formatDate } from '@/lib/format'
import { accrualsThrough, dateOfDay, dayOf, interestPolicyOf, standingOfSchedule, type ProjectInterestFields } from '@/lib/interest'
import { fromPaise, toPaise } from '@/lib/money'
import { isBookingName, isOfflineCharge } from '@/lib/payment-plans'
import { OFFLINE_CHARGE_NOTE, offlinePaid } from '@/lib/sale-summary'
import { whatsappDigits } from '@/lib/phone'
import { refundStanding, type ClosureKind } from '@/lib/sales/closing'
import { isTdsPayment, PAYMENT_KIND_LABEL, paymentKindLabel, paymentModeLabel, type PaymentKind } from '@/lib/status'

/**
 * Statement of Account (ledger) for a sale, from booking to `asOf`.
 * Pure and client-safe: the ledger screen, the PDF renderer and the WhatsApp share action all call `buildSaleLedger`,
 * so the numbers shown on screen, downloaded as PDF and sent to the buyer can never disagree.
 *
 * Included:
 *   - Demands raised (booking, completed milestones, parking, other charges)
 *   - Payments received (grouped per receipt so one receipt covering multiple demands is one credit line)
 *   - TDS credits deducted by the buyer against principal
 *   - Late-payment interest accrued so far and interest waivers
 *   - Offline charges (Stamp Duty & Registration, collected outside the app): once the agreement is registered, a charge and
 *     a matching "paid outside" credit on the agreement date, so the totals match the sale page and the balance is unchanged
 *   - Once a sale is cancelled or switched to another unit: the demands withdrawn, what is kept or moved, and each refund, which
 *     bring the balance to zero when everything agreed has been paid back. Interest stops on that day.
 * Excluded:
 *   - Upcoming unraised milestones, and offline charges before registration (summed separately in `summary.upcomingAmount`)
 *   - Reversed (soft-deleted) payments
 */

export type LedgerEntryKind = 'DEMAND' | 'PAYMENT' | 'TDS' | 'INTEREST' | 'WAIVER' | ClosureKind | 'KEPT' | 'REFUND'

export interface LedgerEntry {
  id: string
  date: Date
  kind: LedgerEntryKind
  particulars: string
  detail?: string
  reference?: string
  debit: number
  credit: number
  balance: number
  /** Present on PAYMENT entries so the screen can link directly to the receipt PDF. */
  receiptPaymentId?: string
}

export interface LedgerSummary {
  agreementValue: number
  gstAmount: number
  /** Demands raised so far (principal + GST), with the offline charges once the agreement is registered. */
  totalBilled: number
  principalBilled: number
  gstBilled: number
  interestAccrued: number
  interestWaived: number
  /** Total debits = totalBilled + interestAccrued. */
  totalDebits: number
  /** Cash / bank payments received (principal + GST + interest). */
  totalPayments: number
  principalPaid: number
  gstPaid: number
  interestPaid: number
  /** TDS credited against principal. */
  tdsAdjusted: number
  /** Total credits = totalPayments + tdsAdjusted + interestWaived. */
  totalCredits: number
  /** Closing balance = totalDebits - totalCredits (positive = outstanding, negative = advance credit). */
  closingBalance: number
  /** Component breakdown of closingBalance (principalBalance + gstBalance + interestBalance === closingBalance). */
  principalBalance: number
  gstBalance: number
  interestBalance: number
  /** Schedules still in UPCOMING status (not yet demanded; offline charges before registration). */
  upcomingAmount: number
  /** Stamp duty and registration counted as paid outside the app (included in totalPayments and principalPaid). */
  offlinePaid: number
  /** Set once the sale is closed. Then totalDebits and totalCredits also hold the closing entries, and closingBalance is minus `left`. */
  closing: LedgerClosing | null
  asOf: Date
}

export interface LedgerClosing {
  kind: ClosureKind
  closedOn: Date
  /** Money the buyer paid us, without the TDS and what was paid outside the application. */
  received: number
  tds: number
  /** What we keep of it (a cancelled sale). */
  kept: number
  /** What went to the new unit, with the TDS (a switched one). */
  moved: number
  refunded: number
  /** Agreed to go back to the buyer, and not paid yet. */
  left: number
}

/** The headline figures of a closed sale, instead of what is billed and still to come. `owed`: money that is still to go back to the buyer. */
export function closingCards(c: LedgerClosing): { label: string; amount: number; note?: string; owed: boolean }[] {
  const switched = c.kind === 'SWITCHED'
  const on = formatDate(c.closedOn)
  return [
    { label: 'Total Received', amount: c.received, note: c.tds > 0 ? `and TDS ${formatCurrency(c.tds)}` : undefined, owed: false },
    switched
      ? { label: 'Moved to the New Unit', amount: c.moved, note: `on ${on}${c.tds > 0 ? ', with the TDS' : ''}`, owed: false }
      : { label: 'Not Refunded', amount: c.kept, note: `Cancelled on ${on}`, owed: false },
    { label: 'Refunded', amount: c.refunded, owed: false },
    { label: 'Still to Refund', amount: c.left, owed: c.left > 0 },
  ]
}

export interface SaleLedger {
  entries: LedgerEntry[]
  summary: LedgerSummary
}

export interface LedgerPaymentInput {
  id: string
  amount: number | string
  gstPaid?: number | string | null
  interestPaid?: number | string | null
  mode: string
  referenceNumber?: string | null
  receiptNumber: string
  paymentDate: Date | string
  remark?: string | null
  deletedAt?: unknown
  /** Set when it came along from the unit the buyer switched from. */
  movedFrom?: { sale: { saleNumber: string; unit: { unitNumber: string } } } | null
}

export interface LedgerClosureInput {
  kind: string
  closedOn: Date | string
  refundPrincipal: number | string
  refundGst: number | string
  newSale?: { saleNumber: string; unit: { unitNumber: string } } | null
}

export interface LedgerRefundInput {
  id: string
  refundNumber: string
  kind: string
  amount: number | string
  refundDate: Date | string
  mode: string
  referenceNumber?: string | null
  remark?: string | null
  deletedAt?: unknown
}

export interface LedgerWaiverInput {
  id: string
  amount: number | string
  reason: string
  createdAt: Date | string
}

export interface LedgerScheduleInput {
  id: string
  description: string
  principalAmount: number | string
  gstAmount?: number | string | null
  dueDate?: Date | string | null
  demandGeneratedDate?: Date | string | null
  createdAt?: Date | string
  status: string
  payments?: LedgerPaymentInput[]
  interestWaivers?: LedgerWaiverInput[]
}

export interface LedgerSaleInput {
  bookingDate: Date | string
  /** The day the agreement was registered: when the offline charges count as paid. */
  agreementDate?: Date | string | null
  agreementValue: number | string
  gstAmount: number | string
  project: ProjectInterestFields
  paymentSchedules: LedgerScheduleInput[]
  closure?: LedgerClosureInput | null
  refunds?: LedgerRefundInput[]
}

const KIND_ORDER: Record<LedgerEntryKind, number> = {
  DEMAND: 0,
  INTEREST: 1,
  WAIVER: 2,
  TDS: 3,
  PAYMENT: 4,
  CANCELLED: 5,
  SWITCHED: 5,
  KEPT: 6,
  REFUND: 7,
}

interface RawEntry {
  id: string
  date: Date
  kind: LedgerEntryKind
  particulars: string
  detail?: string
  reference?: string
  debitPaise: number
  creditPaise: number
  receiptPaymentId?: string
  order: number
}

const toDate = (d: Date | string): Date => (d instanceof Date ? d : new Date(d))
const cameFrom = (from: { sale: { saleNumber: string; unit: { unitNumber: string } } }) => `Moved from ${from.sale.unit.unitNumber} (${from.sale.saleNumber})`

/** Build the complete chronological ledger and summary for a sale as of `asOf` (defaults to now). */
export function buildSaleLedger(sale: LedgerSaleInput, asOf: Date = new Date()): SaleLedger {
  const policy = interestPolicyOf(sale.project)
  const closedOn = sale.closure ? toDate(sale.closure.closedOn) : null
  const interestTo = closedOn && closedOn < asOf ? closedOn : asOf // no interest after the sale was closed
  const raw: RawEntry[] = []
  let seq = 0

  let totalBilledPaise = 0
  let principalBilledPaise = 0
  let gstBilledPaise = 0
  let interestAccruedPaise = 0
  let interestWaivedPaise = 0
  let totalPaymentsPaise = 0
  let principalPaidPaise = 0
  let gstPaidPaise = 0
  let interestPaidPaise = 0
  let tdsAdjustedPaise = 0
  let upcomingPaise = 0
  let offlinePaise = 0

  // Group live non-TDS payments by receiptNumber so one receipt covering several demands is one credit line
  const receiptGroups = new Map<string, {
    receiptNumber: string
    paymentId: string
    date: Date
    mode: string
    referenceNumber: string | null
    remark: string | null
    principalPaise: number
    gstPaise: number
    interestPaise: number
    descriptions: string[]
    movedFrom: LedgerPaymentInput['movedFrom']
    order: number
  }>()

  const bookingDate = toDate(sale.bookingDate)

  for (const schedule of sale.paymentSchedules) {
    if (isOfflineCharge(schedule.description)) {
      const principalPaise = toPaise(schedule.principalAmount)
      const gstPaise = toPaise(schedule.gstAmount)
      const rowPaise = principalPaise + gstPaise
      if (rowPaise <= 0) continue
      if (!offlinePaid(schedule)) { upcomingPaise += rowPaise; continue }
      // Collected outside the application: charged and paid on the same day, so the balance does not move
      const date = sale.agreementDate ? toDate(sale.agreementDate) : schedule.demandGeneratedDate ? toDate(schedule.demandGeneratedDate) : bookingDate
      totalBilledPaise += rowPaise
      principalBilledPaise += principalPaise
      gstBilledPaise += gstPaise
      totalPaymentsPaise += rowPaise
      principalPaidPaise += principalPaise
      gstPaidPaise += gstPaise
      offlinePaise += rowPaise
      raw.push({ id: `demand:${schedule.id}`, date, kind: 'DEMAND', particulars: schedule.description, detail: 'On registration of the agreement', debitPaise: rowPaise, creditPaise: 0, order: seq++ })
      raw.push({ id: `offline:${schedule.id}`, date, kind: 'PAYMENT', particulars: `Paid outside Neev CMS — ${schedule.description}`, detail: OFFLINE_CHARGE_NOTE, debitPaise: 0, creditPaise: rowPaise, order: seq++ })
      continue
    }

    const principalPaise = toPaise(schedule.principalAmount)
    const gstPaise = toPaise(schedule.gstAmount)
    const scheduleTotalPaise = principalPaise + gstPaise

    if (schedule.status === 'UPCOMING') {
      upcomingPaise += scheduleTotalPaise
    } else {
      // 1. Raised demand
      totalBilledPaise += scheduleTotalPaise
      principalBilledPaise += principalPaise
      gstBilledPaise += gstPaise
      const demandDate = schedule.demandGeneratedDate
        ? toDate(schedule.demandGeneratedDate)
        : isBookingName(schedule.description)
          ? bookingDate
          : schedule.dueDate
            ? toDate(schedule.dueDate)
            : schedule.createdAt
              ? toDate(schedule.createdAt)
              : bookingDate

      const detailParts: string[] = []
      if (gstPaise > 0) {
        detailParts.push(`Principal ${formatCurrency(fromPaise(principalPaise))} + GST ${formatCurrency(fromPaise(gstPaise))}`)
      }
      if (schedule.dueDate) {
        detailParts.push(`Due ${formatDate(schedule.dueDate)}`)
      }

      raw.push({
        id: `demand:${schedule.id}`,
        date: demandDate,
        kind: 'DEMAND',
        particulars: schedule.description,
        detail: detailParts.length > 0 ? detailParts.join(' · ') : undefined,
        debitPaise: scheduleTotalPaise,
        creditPaise: 0,
        order: seq++,
      })

      // 2. Late-payment interest accrued on this demand
      const standing = standingOfSchedule(schedule, policy, interestTo)
      const accruedPaise = toPaise(standing.accrued)
      if (accruedPaise > 0) {
        interestAccruedPaise += accruedPaise
        const liveForInterest = (schedule.payments ?? []).filter((p) => !p.deletedAt)
        const daily = accrualsThrough(
          interestTo,
          {
            principalAmount: Number(schedule.principalAmount),
            dueDate: schedule.dueDate ? toDate(schedule.dueDate) : null,
            demandGeneratedDate: schedule.demandGeneratedDate ? toDate(schedule.demandGeneratedDate) : null,
          },
          liveForInterest.map((p) => ({ date: toDate(p.paymentDate), principal: Number(p.amount) })),
          policy,
        )
        const lastDay = daily.length > 0 ? dateOfDay(daily[daily.length - 1].day) : interestTo
        raw.push({
          id: `interest:${schedule.id}`,
          date: lastDay,
          kind: 'INTEREST',
          particulars: `Late payment interest — ${schedule.description}`,
          detail: `@ ${policy.ratePercent}% p.a.`,
          debitPaise: accruedPaise,
          creditPaise: 0,
          order: seq++,
        })
      }

      // 3. Interest waivers on this demand
      for (const waiver of schedule.interestWaivers ?? []) {
        const waiverPaise = toPaise(waiver.amount)
        if (waiverPaise <= 0) continue
        interestWaivedPaise += waiverPaise
        raw.push({
          id: `waiver:${waiver.id}`,
          date: toDate(waiver.createdAt),
          kind: 'WAIVER',
          particulars: `Interest waived — ${schedule.description}`,
          detail: waiver.reason,
          debitPaise: 0,
          creditPaise: waiverPaise,
          order: seq++,
        })
      }
    }

    // 4. Live payments & TDS credits (included even if paid in advance against an UPCOMING demand)
    const livePayments = (schedule.payments ?? []).filter((p) => !p.deletedAt)
    for (const p of livePayments) {
      if (isTdsPayment(p)) {
        const tdsPaise = toPaise(p.amount)
        if (tdsPaise <= 0) continue
        tdsAdjustedPaise += tdsPaise
        const detailParts = ['TDS on principal']
        if (p.referenceNumber) detailParts.push(`Ref: ${p.referenceNumber}`)
        if (p.remark) detailParts.push(p.remark)
        if (p.movedFrom) detailParts.push(cameFrom(p.movedFrom))
        raw.push({
          id: `tds:${p.id}`,
          date: toDate(p.paymentDate),
          kind: 'TDS',
          particulars: `TDS credit — ${schedule.description}`,
          detail: detailParts.join(' · '),
          reference: p.referenceNumber ?? undefined,
          debitPaise: 0,
          creditPaise: tdsPaise,
          order: seq++,
        })
      } else {
        const pPrincipal = toPaise(p.amount)
        const pGst = toPaise(p.gstPaid)
        const pInterest = toPaise(p.interestPaid)
        const lineTotal = pPrincipal + pGst + pInterest
        if (lineTotal <= 0) continue
        totalPaymentsPaise += lineTotal
        principalPaidPaise += pPrincipal
        gstPaidPaise += pGst
        interestPaidPaise += pInterest

        const key = p.receiptNumber || p.id
        const existing = receiptGroups.get(key)
        if (existing) {
          existing.principalPaise += pPrincipal
          existing.gstPaise += pGst
          existing.interestPaise += pInterest
          if (!existing.descriptions.includes(schedule.description)) {
            existing.descriptions.push(schedule.description)
          }
        } else {
          receiptGroups.set(key, {
            receiptNumber: p.receiptNumber,
            paymentId: p.id,
            date: toDate(p.paymentDate),
            mode: p.mode,
            referenceNumber: p.referenceNumber ?? null,
            remark: p.remark ?? null,
            principalPaise: pPrincipal,
            gstPaise: pGst,
            interestPaise: pInterest,
            descriptions: [schedule.description],
            movedFrom: p.movedFrom,
            order: seq++,
          })
        }
      }
    }
  }

  for (const g of receiptGroups.values()) {
    const creditPaise = g.principalPaise + g.gstPaise + g.interestPaise
    const breakdown: string[] = []
    if (g.principalPaise > 0) breakdown.push(`Principal ${formatCurrency(fromPaise(g.principalPaise))}`)
    if (g.gstPaise > 0) breakdown.push(`GST ${formatCurrency(fromPaise(g.gstPaise))}`)
    if (g.interestPaise > 0) breakdown.push(`Interest ${formatCurrency(fromPaise(g.interestPaise))}`)
    const componentText = breakdown.length > 1
      ? breakdown.join(' + ')
      : paymentKindLabel({
          mode: g.mode,
          amount: fromPaise(g.principalPaise),
          gstPaid: fromPaise(g.gstPaise),
          interestPaid: fromPaise(g.interestPaise),
        })

    const parts: string[] = [componentText, paymentModeLabel(g.mode)]
    if (g.referenceNumber) parts.push(`Ref: ${g.referenceNumber}`)
    if (g.remark) parts.push(g.remark)
    if (g.movedFrom) parts.push(cameFrom(g.movedFrom))

    raw.push({
      id: `receipt:${g.receiptNumber || g.paymentId}`,
      date: g.date,
      kind: 'PAYMENT',
      particulars: `Payment received — ${g.descriptions.join(', ')}`,
      detail: parts.join(' · '),
      reference: g.receiptNumber || undefined,
      debitPaise: 0,
      creditPaise,
      receiptPaymentId: g.paymentId,
      order: g.order,
    })
  }

  // The sale was closed: what was still asked for is withdrawn, and the money received is kept, moved to the new unit or paid back
  const closure = sale.closure
  const refunds = closure ? refundStanding(closure, sale.refunds ?? []) : null
  const cashPaise = totalPaymentsPaise - offlinePaise
  const withdrawnPaise = totalBilledPaise + interestAccruedPaise - offlinePaise - interestWaivedPaise
  const staysPaise = refunds ? cashPaise - toPaise(refunds.agreed) : 0 // kept by us, or moved
  if (closure && closedOn && refunds) {
    const close = (id: string, kind: LedgerEntryKind, particulars: string, amounts: { debitPaise?: number; creditPaise?: number }, detail?: string) => {
      if ((amounts.debitPaise ?? 0) > 0 || (amounts.creditPaise ?? 0) > 0) raw.push({ id, date: closedOn, kind, particulars, detail, debitPaise: 0, creditPaise: 0, ...amounts, order: seq++ })
    }
    const tdsText = tdsAdjustedPaise > 0 ? `Includes TDS of ${formatCurrency(fromPaise(tdsAdjustedPaise))}` : undefined
    if (closure.kind === 'SWITCHED') {
      const to = closure.newSale ? `${closure.newSale.unit.unitNumber} (${closure.newSale.saleNumber})` : 'another unit'
      close('closed', 'SWITCHED', `Switched to ${to}: demands withdrawn`, { creditPaise: withdrawnPaise })
      close('moved', 'SWITCHED', `Payments moved to ${to}`, { debitPaise: staysPaise + tdsAdjustedPaise }, tdsText)
    } else {
      close('closed', 'CANCELLED', 'Sale cancelled: demands withdrawn', { creditPaise: withdrawnPaise })
      close('kept', 'KEPT', 'Kept on cancellation', { debitPaise: staysPaise })
      close('tds', 'KEPT', 'TDS, paid to the government by the buyer', { debitPaise: tdsAdjustedPaise })
    }
    for (const r of sale.refunds ?? []) {
      if (r.deletedAt) continue
      raw.push({
        id: `refund:${r.id}`,
        date: toDate(r.refundDate),
        kind: 'REFUND',
        particulars: `Refund paid — ${PAYMENT_KIND_LABEL[r.kind as PaymentKind] ?? r.kind}`,
        detail: [paymentModeLabel(r.mode), r.referenceNumber && `Ref: ${r.referenceNumber}`, r.remark].filter(Boolean).join(' · '),
        reference: r.refundNumber,
        debitPaise: toPaise(r.amount),
        creditPaise: 0,
        order: seq++,
      })
    }
  }

  // Sort chronologically by Indian calendar day, then by logical kind order, then original order
  raw.sort((a, b) => {
    const dayDiff = dayOf(a.date) - dayOf(b.date)
    if (dayDiff !== 0) return dayDiff
    const kindDiff = KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
    if (kindDiff !== 0) return kindDiff
    return a.order - b.order
  })

  let runningPaise = 0
  const entries: LedgerEntry[] = raw.map((r) => {
    runningPaise += r.debitPaise - r.creditPaise
    return {
      id: r.id,
      date: r.date,
      kind: r.kind,
      particulars: r.particulars,
      detail: r.detail,
      reference: r.reference,
      debit: fromPaise(r.debitPaise),
      credit: fromPaise(r.creditPaise),
      balance: fromPaise(runningPaise),
      receiptPaymentId: r.receiptPaymentId,
    }
  })

  const refundedPaise = refunds ? toPaise(refunds.paid) : 0
  const totalDebitsPaise = totalBilledPaise + interestAccruedPaise + (refunds ? staysPaise + tdsAdjustedPaise + refundedPaise : 0)
  const totalCreditsPaise = totalPaymentsPaise + tdsAdjustedPaise + interestWaivedPaise + (refunds ? withdrawnPaise : 0)
  // On a closed sale the buyer owes nothing: what is left is what goes back to them
  const [principalLeft, gstLeft] = refunds ? refunds.lines.map((l) => -toPaise(l.left)) : []
  const principalBalancePaise = principalLeft ?? principalBilledPaise - principalPaidPaise - tdsAdjustedPaise
  const gstBalancePaise = gstLeft ?? gstBilledPaise - gstPaidPaise
  const interestBalancePaise = refunds ? 0 : interestAccruedPaise - interestPaidPaise - interestWaivedPaise

  return {
    entries,
    summary: {
      agreementValue: fromPaise(toPaise(sale.agreementValue)),
      gstAmount: fromPaise(toPaise(sale.gstAmount)),
      totalBilled: fromPaise(totalBilledPaise),
      principalBilled: fromPaise(principalBilledPaise),
      gstBilled: fromPaise(gstBilledPaise),
      interestAccrued: fromPaise(interestAccruedPaise),
      interestWaived: fromPaise(interestWaivedPaise),
      totalDebits: fromPaise(totalDebitsPaise),
      totalPayments: fromPaise(totalPaymentsPaise),
      principalPaid: fromPaise(principalPaidPaise),
      gstPaid: fromPaise(gstPaidPaise),
      interestPaid: fromPaise(interestPaidPaise),
      tdsAdjusted: fromPaise(tdsAdjustedPaise),
      totalCredits: fromPaise(totalCreditsPaise),
      closingBalance: fromPaise(totalDebitsPaise - totalCreditsPaise),
      principalBalance: fromPaise(principalBalancePaise),
      gstBalance: fromPaise(gstBalancePaise),
      interestBalance: fromPaise(interestBalancePaise),
      upcomingAmount: refunds ? 0 : fromPaise(upcomingPaise),
      offlinePaid: fromPaise(offlinePaise),
      closing: closure && closedOn && refunds ? {
        kind: closure.kind as ClosureKind,
        closedOn,
        received: fromPaise(cashPaise),
        tds: fromPaise(tdsAdjustedPaise),
        kept: closure.kind === 'SWITCHED' ? 0 : fromPaise(staysPaise),
        moved: closure.kind === 'SWITCHED' ? fromPaise(staysPaise + tdsAdjustedPaise) : 0,
        refunded: refunds.paid,
        left: refunds.left,
      } : null,
      asOf,
    },
  }
}

export interface LedgerRecipient {
  id: string
  fullName: string
  whatsappNumber: string
  digits: string
}

/**
 * Buyers on a sale who can receive the ledger on WhatsApp: `receiveComms` on, a non-empty WhatsApp number,
 * and deduplicated by normalised digits so co-buyers sharing a phone number never receive duplicate messages.
 */
export function ledgerWhatsappRecipients<T extends { id: string; fullName: string; whatsappNumber: string | null; receiveComms: boolean }>(
  buyers: T[],
): LedgerRecipient[] {
  const seen = new Set<string>()
  const out: LedgerRecipient[] = []
  for (const b of buyers) {
    if (!b.receiveComms || !b.whatsappNumber?.trim()) continue
    const digits = whatsappDigits(b.whatsappNumber)
    if (!digits || seen.has(digits)) continue
    seen.add(digits)
    out.push({ id: b.id, fullName: b.fullName, whatsappNumber: b.whatsappNumber, digits })
  }
  return out
}
