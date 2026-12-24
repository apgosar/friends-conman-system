import { z } from 'zod'
import { PAYMENT_KINDS } from '@/lib/status'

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
