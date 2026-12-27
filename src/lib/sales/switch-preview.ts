/**
 * What happens to the money when a buyer switches to another unit, worked out for the screen before anything is saved. The same rules
 * as lib/payments/move-payments.ts: principal goes to principal and GST to GST, demand by demand, late interest that was paid counts
 * towards the new price, and the tax credits go first, because only money that came to us can go back to the buyer.
 */

import { fromPaise, toPaise } from '@/lib/money'
import { isOfflineCharge } from '@/lib/payment-plans'
import { spread, type DemandPart } from '@/lib/payments/spread'
import type { PaidOnSale } from '@/lib/sales/closing'

/** A demand of the new unit. `dueNow`: it is asked for as soon as the sale is made (the booking, a stage that is already complete). */
export interface PlannedDemand { description: string; principalAmount: number; gstAmount: number; dueNow: boolean }

/** In rupees. Stamp duty and registration are left out: they are paid outside the application. */
export interface SwitchPreview {
  /** Money that goes to the new unit, without the tax credit (`tds`), which goes along too */
  moving: number
  tds: number
  refundPrincipal: number
  refundGst: number
  /** Still to pay on the new unit, now and later */
  toPay: number
  dueNow: number
  next: { description: string; amount: number } | null
}

export function previewSwitch(demands: PlannedDemand[], paid: PaidOnSale): SwitchPreview {
  const taking = demands.filter((d) => !isOfflineCharge(d.description))
  const [first, ...rest] = taking
  const inTurn = first ? [first, ...rest.filter((d) => d.dueNow), ...rest.filter((d) => !d.dueNow)] : [] // as settlementOrder does
  const owed: DemandPart[] = inTurn.map((d, i) => ({ scheduleId: String(i), principal: toPaise(d.principalAmount), gst: toPaise(d.gstAmount), interest: 0 }))
  const principal = spread(owed, 'PRINCIPAL', toPaise(paid.principal) + toPaise(paid.tds), 'PRINCIPAL_FIRST')
  const gst = spread(owed, 'GST', toPaise(paid.gst), 'PRINCIPAL_FIRST')
  for (const part of [...principal.parts, ...gst.parts]) {
    owed[Number(part.scheduleId)].principal -= part.principal
    owed[Number(part.scheduleId)].gst -= part.gst
  }
  const left = owed.map((d) => d.principal + d.gst)
  const refundPrincipal = Math.min(principal.left, toPaise(paid.principal))
  const nextAt = left.findIndex((amount) => amount > 0)
  return {
    moving: fromPaise(toPaise(paid.total) - refundPrincipal - gst.left),
    tds: paid.tds,
    refundPrincipal: fromPaise(refundPrincipal),
    refundGst: fromPaise(gst.left),
    toPay: fromPaise(left.reduce((t, amount) => t + amount, 0)),
    dueNow: fromPaise(left.reduce((t, amount, i) => t + (inTurn[i].dueNow ? amount : 0), 0)),
    next: nextAt < 0 ? null : { description: inTurn[nextAt].description, amount: fromPaise(left[nextAt]) },
  }
}
