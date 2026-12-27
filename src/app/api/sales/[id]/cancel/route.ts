import { route } from '@/lib/route'
import { CancelSaleSchema, cancelSale } from '@/lib/sales/close-sale'

// POST /api/sales/[id]/cancel: the buyer backs out or cannot pay (administrators). The sale stays on record and its unit is free again
export const POST = route<{ id: string }>('admin', async ({ params, user, body }) => {
  const result = await cancelSale(params.id, await body(CancelSaleSchema), user.id)
  return Response.json({ success: true, data: result })
})
