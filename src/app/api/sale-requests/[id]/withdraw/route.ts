import { route } from '@/lib/route'
import { withdrawRequest } from '@/lib/sales/sale-request'

// POST /api/sale-requests/[id]/withdraw: the person who entered a new sale takes it back before it is approved
export const POST = route<{ id: string }>('staff', async ({ params, user }) => {
  await withdrawRequest(params.id, null, user)
  return Response.json({ success: true })
})
