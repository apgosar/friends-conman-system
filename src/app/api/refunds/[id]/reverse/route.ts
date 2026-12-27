import { z } from 'zod'
import { route } from '@/lib/route'
import { reverseRefund } from '@/lib/payments/refund'

const schema = z.object({
  reason: z.string().trim().min(3, 'Give the reason for reversing the refund').max(300, 'The reason is too long (maximum 300 characters)'),
})

// POST /api/refunds/[id]/reverse: take back a refund entered by mistake (Super Admin)
export const POST = route<{ id: string }>('superadmin', async ({ params, user, body }) => {
  const { reason } = await body(schema)
  return Response.json({ success: true, data: await reverseRefund(params.id, reason, user.id) })
})
