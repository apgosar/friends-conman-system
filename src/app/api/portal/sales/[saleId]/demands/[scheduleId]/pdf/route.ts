import { buildDemandPayload } from '@/lib/documents/payload'
import { findActiveTemplate, loadSaleForDocument } from '@/lib/documents/queries'
import { renderPreview } from '@/lib/documents/render'
import { fail } from '@/lib/errors'
import { isOfflineCharge } from '@/lib/payment-plans'
import { portalRoute } from '@/lib/portal/auth'

// GET /api/portal/sales/[saleId]/demands/[scheduleId]/pdf?download=1
export const GET = portalRoute<{ saleId: string; scheduleId: string }>(async ({ req, params, requireOwnedSale }) => {
  requireOwnedSale(params.saleId)
  const sale = await loadSaleForDocument(params.saleId)
  if (!sale) throw fail('notFound', 'Booking not found')

  const schedule = sale.paymentSchedules.find((s) => s.id === params.scheduleId)
  if (!schedule || schedule.status === 'UPCOMING' || isOfflineCharge(schedule.description)) {
    throw fail('notFound', 'Demand letter not found')
  }

  const template = await findActiveTemplate(sale.projectId, 'DEMAND_LETTER')
  if (!template) throw fail('notFound', 'Demand letter template is not available yet')

  const baseName = `Demand_Letter_${sale.saleNumber}_${schedule.description.replace(/[^A-Za-z0-9._-]/g, '_')}`
  const preview = await renderPreview(template, buildDemandPayload(sale, schedule), { format: 'pdf', baseName })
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
