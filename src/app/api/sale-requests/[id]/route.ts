import { route } from '@/lib/route'
import { afterResponse } from '@/lib/after-response'
import { noticeWaiting } from '@/lib/sales/approval-notice'
import { changeRequest } from '@/lib/sales/sale-request'
import { RequestChangeSchema } from '@/lib/sales/request-form'

// PUT /api/sale-requests/[id]: correct a new sale that waits for approval (an administrator, or the person who entered it)
export const PUT = route<{ id: string }>('staff', async ({ params, user, body }) => {
  const { request, resubmitted } = await changeRequest(params.id, await body(RequestChangeSchema), user)
  if (resubmitted) afterResponse('Notice of a sale to approve failed', () => noticeWaiting(request.id, user.id))
  return Response.json({ success: true, data: { id: request.id, status: request.status } })
})
