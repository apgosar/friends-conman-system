import { route } from '@/lib/route'
import { paymentsRateLimit, rateLimitExceeded } from '@/lib/rate-limit'
import { RefundSchema, recordRefund } from '@/lib/payments/refund'

// POST /api/sales/[id]/refunds: record money paid back to the buyer of a closed sale (administrators)
export const POST = route<{ id: string }>('admin', async ({ req, params, user, body }) => {
  const limit = await paymentsRateLimit(req, user.id)
  if (!limit.ok) return rateLimitExceeded(limit.reset)
  const refund = await recordRefund(params.id, await body(RefundSchema), user.id)
  return Response.json({ success: true, data: { id: refund.id, refundNumber: refund.refundNumber } }, { status: 201 })
})
