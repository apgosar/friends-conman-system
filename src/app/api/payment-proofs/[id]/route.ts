import { route } from '@/lib/route'
import { transaction } from '@/lib/db'
import { fail } from '@/lib/errors'
import { PROOF_ALREADY_CHECKED, ProofDecisionSchema } from '@/lib/payment-proofs'

// PATCH /api/payment-proofs/[id]: the payment is recorded already, or the proof is not accepted (with the reason, which the
// buyer sees). Recording a payment from a proof goes through POST /api/payments with its proofId.
export const PATCH = route<{ id: string }>('admin', async ({ params, user, body }) => {
  const decision = await body(ProofDecisionSchema)
  await transaction(async (tx) => {
    const proof = await tx.paymentProof.findUnique({ where: { id: params.id }, select: { kind: true, saleId: true, sale: { select: { projectId: true, saleNumber: true } } } })
    if (!proof) throw fail('notFound', 'Payment proof not found')
    const reason = decision.status === 'REJECTED' ? decision.reason : null
    // Only one that nobody has dealt with: two people cannot give two answers
    const { count } = await tx.paymentProof.updateMany({ where: { id: params.id, status: 'SENT' }, data: { status: decision.status, reason, checkedById: user.id, checkedAt: new Date() } })
    if (count === 0) throw fail('conflict', PROOF_ALREADY_CHECKED)
    await tx.auditLog.create({
      data: { userId: user.id, projectId: proof.sale.projectId, entityType: 'payment_proof', entityId: params.id, action: decision.status === 'REJECTED' ? 'rejected' : 'marked_recorded', newValues: { saleNumber: proof.sale.saleNumber, kind: proof.kind, reason } },
    })
  })
  return Response.json({ success: true })
})
