import { buildReceiptPayload } from '@/lib/documents/payload'
import { findActiveTemplate, loadPaymentForReceipt } from '@/lib/documents/queries'
import { renderPreview } from '@/lib/documents/render'
import { fail } from '@/lib/errors'
import { portalRoute } from '@/lib/portal/auth'
import { isTdsPayment } from '@/lib/status'

// GET /api/portal/sales/[saleId]/receipts/[paymentId]/pdf?download=1
export const GET = portalRoute<{ saleId: string; paymentId: string }>(async ({ req, params, requireOwnedSale }) => {
  requireOwnedSale(params.saleId)
  const found = await loadPaymentForReceipt(params.paymentId)
  if (!found?.schedule?.sale || found.saleId !== params.saleId || found.deletedAt) {
    throw fail('notFound', 'Receipt not found')
  }
  if (isTdsPayment(found)) {
    throw fail('invalid', 'A TDS credit has no receipt')
  }

  const { schedule, ...payment } = found
  const sale = schedule.sale
  const template = await findActiveTemplate(sale.projectId, 'RECEIPT')
  if (!template) throw fail('notFound', 'Receipt template is not available yet')

  const baseName = `Receipt_${(payment.receiptNumber || payment.id).replace(/[^A-Za-z0-9._-]/g, '_')}`
  const preview = await renderPreview(template, buildReceiptPayload(sale, payment, schedule), { format: 'pdf', baseName })
  if (req.nextUrl.searchParams.get('download') === '1') {
    const buf = await preview.arrayBuffer()
    return new Response(buf, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${baseName}.pdf"`,
        'Cache-Control': 'private, no-store',
      },
    })
  }
  return preview
})
