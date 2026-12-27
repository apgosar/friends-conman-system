import { route } from '@/lib/route'
import { z } from '@/lib/validate'
import { afterResponse } from '@/lib/after-response'
import { dispatchAllPending } from '@/lib/comms-dispatcher'
import { noticeDecided } from '@/lib/sales/approval-notice'
import { approveRequest, rejectRequest, sendBackRequest } from '@/lib/sales/sale-request'

const Note = (what: string) => z.string({ error: what }).trim().min(3, what).max(500, 'The note is too long (maximum 500 characters)')
const Schema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('APPROVE'), version: z.number().int().positive() }), // the version that was looked at
  z.object({ decision: z.literal('SEND_BACK'), note: Note('Say what needs to be fixed') }),
  z.object({ decision: z.literal('REJECT'), note: Note('Say why the sale is rejected') }),
])

// POST /api/sale-requests/[id]/decision: an administrator approves a new sale (it becomes a sale now), sends it back or rejects it
export const POST = route<{ id: string }>('admin', async ({ params, user, body }) => {
  const input = await body(Schema)
  const tellThem = () => afterResponse('Notice of a decided sale failed', () => noticeDecided(params.id, user.id))
  if (input.decision === 'APPROVE') {
    const sale = await approveRequest(params.id, input.version, user)
    afterResponse('Dispatch after sale approval failed', dispatchAllPending)
    tellThem()
    return Response.json({ success: true, data: { saleId: sale.id, saleNumber: sale.saleNumber } })
  }
  await (input.decision === 'SEND_BACK' ? sendBackRequest : rejectRequest)(params.id, input.note, user)
  tellThem()
  return Response.json({ success: true })
})
