import { route } from '@/lib/route'
import { changeRequest } from '@/lib/sales/sale-request'
import { RequestChangeSchema } from '@/lib/sales/request-form'

// PUT /api/sale-requests/[id]: correct a new sale that waits for approval (an administrator, or the person who entered it)
export const PUT = route<{ id: string }>('staff', async ({ params, user, body }) => {
  const { request } = await changeRequest(params.id, await body(RequestChangeSchema), user)
  return Response.json({ success: true, data: { id: request.id, status: request.status } })
})
