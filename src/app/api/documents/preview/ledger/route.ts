import { NextRequest } from 'next/server'
import { apiError, apiServerError } from '@/lib/api-error'
import { HttpError } from '@/lib/errors'
import { requireRole } from '@/lib/guard'
import { isInternalRequest } from '@/lib/internal-auth'
import { loadSaleForLedger, renderSaleLedgerPdf } from '@/lib/ledger-pdf'

// GET /api/documents/preview/ledger?saleId=…&download=1
// Streams the sale's Statement of Account (ledger) as a PDF. Used by the ledger page's Download PDF button and by the
// communications dispatcher when retrying a WhatsApp ledger message.
export async function GET(req: NextRequest) {
  if (!isInternalRequest(req)) {
    const guard = await requireRole('any')
    if ('error' in guard) return guard.error
  }

  try {
    const params = req.nextUrl.searchParams
    const saleId = params.get('saleId')
    if (!saleId) return apiError('invalid', 'Choose a sale to view its ledger')

    const sale = await loadSaleForLedger(saleId)
    if (!sale) return apiError('notFound', 'Sale not found')

    const { pdf, filename } = await renderSaleLedgerPdf(sale)
    const disposition = params.get('download') === '1' ? 'attachment' : 'inline'

    return new Response(new Uint8Array(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${disposition}; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (err) {
    if (err instanceof HttpError) return apiError(err.kind, err.message)
    return apiServerError(err, 'documents/preview/ledger')
  }
}
