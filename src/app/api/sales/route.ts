import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { RECEIVED_PAYMENTS, receiptCount } from '@/lib/payments/receipt-count'
import { requireRole } from '@/lib/guard'
import { dispatchAllPending } from '@/lib/comms-dispatcher'
import { afterResponse } from '@/lib/after-response'
import { fail, route } from '@/lib/route'
import { mayEnterSale } from '@/lib/authz'
import { createSale, SaleCreateSchema, isDuplicateActiveSale } from '@/lib/sales/create-sale'
import { submitRequest } from '@/lib/sales/sale-request'
import { noticeWaiting } from '@/lib/sales/approval-notice'

export async function GET(req: NextRequest) {
  const guard = await requireRole('staff')
  if ('error' in guard) return guard.error
  const { searchParams } = new URL(req.url)
  const projectId = searchParams.get('projectId')
  const status = searchParams.get('status')
  const sales = await prisma.sale.findMany({
    where: { deletedAt: null, ...(projectId ? { projectId } : {}), ...(status ? { status: status as any } : {}) },
    include: {
      project: { select: { name: true } },
      unit: { select: { unitNumber: true, configuration: true } },
      buyers: true, paymentSchedules: true,
      payments: RECEIVED_PAYMENTS,
    },
    orderBy: { createdAt: 'desc' },
  })
  const data = sales.map(({ payments, ...sale }) => ({ ...sale, _count: { payments: receiptCount(payments) } }))
  return Response.json({ success: true, data })
}

/**
 * POST /api/sales: enter a new sale. In a project that asks for approval it becomes a request that waits for an administrator, whoever
 * enters it; in the others it is a sale at once, which only an administrator may make. The server decides which, never the screen.
 */
export const POST = route('staff', async ({ user, body }) => {
  const input = await body(SaleCreateSchema)
  const project = await prisma.project.findUnique({ where: { id: input.projectId }, select: { saleApproval: true } })
  if (!mayEnterSale(user.role, project?.saleApproval ?? false)) throw fail('forbidden')
  if (project?.saleApproval) {
    const request = await submitRequest(input, user.id)
    afterResponse('Notice of a sale to approve failed', () => noticeWaiting(request.id, user.id))
    return Response.json({ success: true, data: { requestId: request.id } }, { status: 202 })
  }
  try {
    const sale = await createSale(input, user.id)
    // Send the booking demand notices after the response, so it is not held up by email / WhatsApp
    afterResponse('Dispatch after sale failed', dispatchAllPending)
    return Response.json({ success: true, data: sale }, { status: 201 })
  } catch (err) {
    if (isDuplicateActiveSale(err)) throw fail('conflict', 'This unit was just booked by someone else. Choose another unit')
    throw err
  }
})
