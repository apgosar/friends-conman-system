import { route, fail } from '@/lib/route'
import { afterResponse } from '@/lib/after-response'
import { dispatchAllPending } from '@/lib/comms-dispatcher'
import { SwitchSaleSchema, switchSale } from '@/lib/sales/close-sale'
import { isDuplicateActiveSale } from '@/lib/sales/create-sale'

// POST /api/sales/[id]/switch: move the buyer, with their payments, to another unit of the project (administrators)
export const POST = route<{ id: string }>('admin', async ({ params, user, body }) => {
  const input = await body(SwitchSaleSchema)
  try {
    const result = await switchSale(params.id, input, user.id)
    afterResponse('Dispatch after a unit was switched', dispatchAllPending)
    return Response.json({ success: true, data: result }, { status: 201 })
  } catch (err) {
    if (isDuplicateActiveSale(err)) throw fail('conflict', 'This unit was just booked by someone else. Choose another unit')
    throw err
  }
})
