import { z } from 'zod'
import { dateOfDay, dayOf, standingOfSchedule, type InterestPolicy, type ScheduleForInterest } from '@/lib/interest'
import { fromPaise } from '@/lib/money'
import { isOfflineCharge } from '@/lib/payment-plans'
import { outstandingOf } from '@/lib/receivables'
import { PAYMENT_KINDS, type PaymentKind } from '@/lib/status'

/**
 * Proof of payment a buyer uploads in the Customer Portal: a file, and whether it is for the principal or the GST. Nothing
 * else is asked: the office reads the rest off the file and records the payment from it. Client-safe; the file itself is
 * checked in the route.
 */
export const PROOF_FOLDER = 'payment-proofs'
export const PROOF_ACCEPT = 'image/png,image/jpeg,application/pdf'
// Below the 10 MB the server takes in one request, form fields included
export const PROOF_MAX_BYTES = 8 * 1024 * 1024
export const PROOF_TOO_LARGE = 'The file is larger than 8 MB. Send a screenshot or a smaller file'
export const PROOF_WRONG_TYPE = 'Choose a photo, a screenshot (PNG or JPG) or a PDF'

export const ProofKindSchema = z.enum(PAYMENT_KINDS, { message: 'Choose whether this is for principal or GST' })

/** The office's answer without recording a payment from the proof: it is recorded already, or the proof is not accepted. */
export const ProofDecisionSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('RECORDED') }),
  z.object({ status: z.literal('REJECTED'), reason: z.string().trim().min(3, 'Write the reason. The buyer sees it').max(300, 'The reason is too long (maximum 300 characters)') }),
])
export type ProofDecision = z.infer<typeof ProofDecisionSchema>
export const PROOF_ALREADY_CHECKED = 'Someone has already dealt with this payment proof. Refresh the page'

/** A demand as the payment screens hold it (withInterestPolicy). */
export interface ScheduleForProof extends ScheduleForInterest {
  id: string
  description: string
  gstAmount: number | string
  payments?: (NonNullable<ScheduleForInterest['payments']>[number] & { gstPaid?: number | string | null })[]
  interestPolicy?: InterestPolicy
}

/** The day a proof was uploaded, in India, as a date field takes it (YYYY-MM-DD). */
export const proofDay = (sentOn: string): string => dateOfDay(dayOf(new Date(sentOn))).toISOString().slice(0, 10)

/**
 * What Record Payment starts with for a buyer's proof: the amount the Customer Portal asked the buyer to transfer for this
 * kind (everything unpaid on the stages asked for by the day of the upload; late interest goes with the principal), and the
 * first stage it settles. A stage asked for after the upload is left out. `on` is the payment date, which late interest is
 * counted to. Null when nothing of this kind is owed on those stages.
 */
export function dueForProof(kind: PaymentKind, sentOn: string, schedules: ScheduleForProof[], on: Date): { scheduleId: string; amount: number } | null {
  const uploaded = dayOf(new Date(sentOn))
  let scheduleId = ''
  let total = 0
  for (const s of schedules) {
    if (s.status === 'UPCOMING' || isOfflineCharge(s.description)) continue
    if (s.demandGeneratedDate && dayOf(new Date(s.demandGeneratedDate)) > uploaded) continue
    const owed = outstandingOf({
      principalAmount: s.principalAmount, gstAmount: s.gstAmount,
      interestAmount: s.interestPolicy ? standingOfSchedule(s, s.interestPolicy, on).outstanding : 0,
      payments: (s.payments ?? []).filter((p) => !p.deletedAt).map((p) => ({ amount: p.amount, gstPaid: p.gstPaid ?? 0 })),
    })
    const part = kind === 'GST' ? owed.gst : owed.principal + owed.interest
    if (part > 0) scheduleId ||= s.id
    total += part
  }
  return total > 0 ? { scheduleId, amount: fromPaise(total) } : null
}
