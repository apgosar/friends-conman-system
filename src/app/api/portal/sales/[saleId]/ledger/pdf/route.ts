import { fail } from '@/lib/errors'
import { loadSaleForLedger, renderSaleLedgerPdf } from '@/lib/ledger-pdf'
import { portalRoute } from '@/lib/portal/auth'

// GET /api/portal/sales/[saleId]/ledger/pdf?download=1
export const GET = portalRoute<{ saleId: string }>(async ({ req, params, requireOwnedSale }) => {
  requireOwnedSale(params.saleId)
  const sale = await loadSaleForLedger(params.saleId)
  if (!sale) throw fail('notFound', 'Booking not found')

  const { pdf, filename } = await renderSaleLedgerPdf(sale)
  const disposition = req.nextUrl.searchParams.get('download') === '1' ? 'attachment' : 'inline'

  return new Response(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${disposition}; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
    },
  })
})
