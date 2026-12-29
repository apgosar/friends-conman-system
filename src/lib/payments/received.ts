import { fromPaise, toPaise } from '@/lib/money'
import { notDeleted, saleOnRecord } from '@/lib/soft-delete'
import { TDS_MODE } from '@/lib/status'

/**
 * Money received. A payment keeps its principal (`amount`), GST and late interest apart, because they go to different
 * accounts, so what came in is always the three together: adding up `amount` alone shows a GST receipt as nothing.
 * A TDS credit is not money received.
 */
export interface ReceivedParts { amount: unknown; gstPaid?: unknown; interestPaid?: unknown }

/**
 * Payments that are money received: not reversed, not TDS, and counted once. A payment carried to the unit a buyer switched to is the
 * same money again, so only the one it came from counts, on its own day. A sale that was cancelled later still received its money.
 */
export const MONEY_RECEIVED = { ...notDeleted, mode: { not: TDS_MODE }, movedFromId: null, sale: saleOnRecord }
/** The same, for one project (all of them without an id). */
export const moneyReceivedIn = (projectId: string | undefined) => ({ ...MONEY_RECEIVED, sale: { ...saleOnRecord, projectId } })

/** Refunds that went out, for one project (all of them without an id). They are never taken off what was received: they show beside it, in the month they were paid. */
export const refundsPaidIn = (projectId: string | undefined) => ({ ...notDeleted, sale: { ...notDeleted, projectId } })

/** The columns `receivedOf` needs: as `select` in a query, or as `_sum` in an aggregate (pass it what `_sum` returns) */
export const RECEIVED_PARTS = { amount: true, gstPaid: true, interestPaid: true } as const

export const receivedPaise = (p: ReceivedParts): number =>
  toPaise(Number(p.amount ?? 0)) + toPaise(Number(p.gstPaid ?? 0)) + toPaise(Number(p.interestPaid ?? 0))

/** The same in rupees, for showing. */
export const receivedOf = (p: ReceivedParts): number => fromPaise(receivedPaise(p))

/**
 * One entry per receipt, in the order given: a receipt spread over several demands is saved as several payments. `parts`
 * are its payments, `total` is everything it brought in.
 */
export function byReceipt<T extends ReceivedParts & { id: string; saleId: string; receiptNumber: string }>(payments: T[]): { key: string; first: T; parts: T[]; total: number }[] {
  const groups = new Map<string, T[]>()
  for (const p of payments) {
    const key = p.receiptNumber ? `${p.saleId}|${p.receiptNumber}` : p.id
    groups.set(key, [...(groups.get(key) ?? []), p])
  }
  return [...groups].map(([key, parts]) => ({ key, first: parts[0], parts, total: fromPaise(parts.reduce((t, p) => t + receivedPaise(p), 0)) }))
}
