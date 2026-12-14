import { apiError } from '@/lib/api-error'
import { NextRequest, NextResponse } from 'next/server'
import { requireRole } from '@/lib/guard'
import { prisma } from '@/lib/db'
import { parseBody, z } from '@/lib/validate'
import { queueQuoteShare, savedQuotePdf, sendQuoteNow } from '@/lib/quote-share'

const ShareSchema = z.object({
  channels: z.array(z.enum(['EMAIL', 'WHATSAPP'])).min(1, 'Choose at least one channel'),
  email: z.string().email().optional(),
})

// POST — send the quote PDF to the customer by email and/or WhatsApp (lib/quote-share.ts). When the PDF is ready it is sent
// now and each channel's result comes back; while it is still being made the send is queued ({ queued: true }) and goes out
// in the background a few seconds later, and the quote's card shows how it went.
export async function POST(req: NextRequest, { params }: { params: Promise<{ unitId: string; quoteId: string }> }) {
  const guard = await requireRole('staff')
  if ('error' in guard) return guard.error

  const { unitId, quoteId } = await params
  const { data, error } = await parseBody(req, ShareSchema)
  if (error) return error

  const inquiry = await prisma.inquiry.findFirst({ where: { id: quoteId, unitId }, select: { status: true, validUntil: true } })
  if (!inquiry) return apiError('notFound', 'Inquiry not found')
  if (inquiry.status !== 'OPEN') {
    return apiError('conflict', `This inquiry is ${inquiry.status.toLowerCase()} — only open quotes can be shared`)
  }
  if (inquiry.validUntil && inquiry.validUntil < new Date()) {
    return apiError('conflict', 'This quote has expired. Edit the inquiry to extend its validity before sharing')
  }

  const pending = { channels: data.channels, email: data.email }
  const pdf = await savedQuotePdf(quoteId)
  if (!pdf) {
    await queueQuoteShare(quoteId, pending)
    return NextResponse.json({ success: true, queued: true, results: [] })
  }

  const results = await sendQuoteNow(quoteId, pending, pdf)
  const sent = results.some((r) => r.ok)
  return NextResponse.json({ success: sent, results }, { status: sent ? 200 : 502 })
}
