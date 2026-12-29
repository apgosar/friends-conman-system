import { fromPaise, toPaise } from '@/lib/money'
import { notDeleted, activeSale } from '@/lib/soft-delete'
import { TDS_MODE } from '@/lib/status'

/**
 * Money received. A payment keeps its principal (`amount`), GST and late interest apart, because they go to different
 * accounts, so what came in is always the three together: adding up `amount` alone shows a GST receipt as nothing.
 * A TDS credit is not money received.
 */
export interface ReceivedParts { amount: unknown; gstPaid?: unknown; interestPaid?: unknown }

/** Payments that are money received: not reversed, not TDS, on a sale that still stands. */
export const MONEY_RECEIVED = { ...notDeleted, mode: { not: TDS_MODE }, sale: activeSale } as const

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
