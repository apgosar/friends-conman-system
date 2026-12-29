import { sumRupees } from '@/lib/money'
import { isTdsPayment, paymentKindLabel, paymentModeLabel } from '@/lib/status'

interface PaymentRow { id: string; amount: unknown; gstPaid?: unknown; interestPaid?: unknown; mode?: string | null; bankName?: string | null; paymentDate: Date | string; receiptNumber?: string | null; deletedAt?: unknown }
interface DemandRow { payments?: PaymentRow[] }

export interface AgreementReceipt { id: string; date: Date | string; kind: string; mode: string; bank: string; amount: number }

/**
 * The payments an agreement made now would list, oldest first (the same ones as `receipts` in lib/documents/payload.ts: money that
 * was received, so no TDS credit and no reversed payment). One payment spread over several demands is one line here.
 */
export function receiptsForAgreement(demands: DemandRow[]): AgreementReceipt[] {
  const live = demands.flatMap((d) => d.payments ?? []).filter((p) => !p.deletedAt && !isTdsPayment(p))
  const byReceipt = new Map<string, PaymentRow[]>()
  for (const p of live) {
    const key = p.receiptNumber || p.id
    byReceipt.set(key, [...(byReceipt.get(key) ?? []), p])
  }
  return [...byReceipt.values()]
    .map((rows) => ({
      id: rows[0].id, date: rows[0].paymentDate, kind: paymentKindLabel(rows[0]), mode: paymentModeLabel(rows[0].mode ?? ''), bank: rows[0].bankName ?? '',
      amount: sumRupees(rows.flatMap((p) => [Number(p.amount), Number(p.gstPaid ?? 0), Number(p.interestPaid ?? 0)])),
    }))
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
}
