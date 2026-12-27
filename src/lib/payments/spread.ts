import { splitPayment, type InterestOrder } from '@/lib/interest'
import { fromPaise, toPaise } from '@/lib/money'
import type { PaymentKind } from '@/lib/status'

/** What a demand still has to pay, or what a payment puts against it. In paise. */
export interface DemandPart { scheduleId: string; principal: number; gst: number; interest: number }

/**
 * Where an amount goes: it settles the demands in the order given (their interest and principal in the order the project sets,
 * or their GST), each up to what it still has to pay. `left` is what no demand could take. All in paise.
 */
export function spread(owed: DemandPart[], kind: PaymentKind, amount: number, order: InterestOrder): { parts: DemandPart[]; left: number } {
  let left = amount
  const parts: DemandPart[] = []
  for (const demand of owed) {
    if (left <= 0) break
    const part = { scheduleId: demand.scheduleId, principal: 0, gst: 0, interest: 0 }
    if (kind === 'GST') part.gst = Math.min(left, demand.gst)
    else {
      const split = splitPayment(fromPaise(left), { interest: fromPaise(demand.interest), gst: 0, principal: fromPaise(demand.principal) }, order)
      part.interest = toPaise(split.interest)
      part.principal = toPaise(split.principal)
    }
    const used = part.principal + part.gst + part.interest
    if (used > 0) { parts.push(part); left -= used }
  }
  return { parts, left }
}
