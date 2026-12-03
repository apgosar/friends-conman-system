import { buildCommContent, sanitizeInline } from '@/lib/comms-content'
import { prisma } from '@/lib/db'
import { buildDemandPayload, buildReceiptPayload } from '@/lib/documents/payload'
import { findActiveTemplate, loadPaymentForReceipt, loadSaleForDocument } from '@/lib/documents/queries'
import { renderPreview } from '@/lib/documents/render'
import { fail } from '@/lib/errors'
import { formatCurrency, formatDate, formatMoney, formatNumber } from '@/lib/format'
import { loadSaleForLedger, renderSaleLedgerPdf } from '@/lib/ledger-pdf'
import { logger } from '@/lib/logger'
import { isOfflineCharge } from '@/lib/payment-plans'
import { formatPhoneList } from '@/lib/phone'
import { portalRoute } from '@/lib/portal/auth'
import { rateLimit, rateLimitExceeded } from '@/lib/rate-limit'
import { isTdsPayment, paymentModeLabel } from '@/lib/status'
import { publishPublicCopy } from '@/lib/storage/files'
import { z } from '@/lib/validate'
import { DEMAND_TEMPLATE, LEDGER_TEMPLATE, resolveTemplateId, sendWhatsApp, whatsappConfigured } from '@/lib/whatsapp'

const ShareSchema = z.object({
  kind: z.enum(['LEDGER', 'DEMAND', 'RECEIPT']),
  targetId: z.string().trim().optional(),
})

// POST /api/portal/sales/[saleId]/share-whatsapp
// 1-click sends the requested Ledger, Demand Letter, or Receipt PDF directly to the signed-in buyer's WhatsApp number.
export const POST = portalRoute<{ saleId: string }>(async ({ req, portal, params, body, requireOwnedSale }) => {
  const rl = await rateLimit(req, { limit: 15, windowMs: 60 * 60 * 1000, prefix: 'portal-wa-share', key: portal.phone })
  if (!rl.ok) return rateLimitExceeded(rl.reset)

  const owned = requireOwnedSale(params.saleId)
  const input = await body(ShareSchema)

  if (input.kind === 'LEDGER') {
    if (whatsappConfigured() && !resolveTemplateId(LEDGER_TEMPLATE)) {
      throw fail('unavailable', 'WhatsApp ledger sharing is not configured yet')
    }
    const sale = await loadSaleForLedger(owned.saleId)
    if (!sale) throw fail('notFound', 'Booking not found')

    const { pdf, filename, ledger } = await renderSaleLedgerPdf(sale)
    const publicUrl = await publishPublicCopy(pdf, 'pdf', 'application/pdf')
    const documentHeaderUrl = publicUrl.includes('localhost') ? undefined : publicUrl

    const { summary } = ledger
    const asOfText = formatDate(summary.asOf)
    const billedText = formatMoney(summary.totalDebits)
    const receivedText = formatMoney(summary.totalCredits)
    const outstandingText = formatMoney(Math.max(0, summary.closingBalance))
    const company = sale.project.company.name || process.env.COMPANY_NAME?.trim() || 'Neev CMS'
    const contactNumbers = formatPhoneList(sale.project.contactNumbers ?? sale.project.company.contactNumbers) || 'our office'
    const attachmentPath = `/api/documents/preview/ledger?saleId=${sale.id}`

    const plainText = [
      `Dear ${sanitizeInline(owned.buyerName)},`,
      `Please find attached your Statement of Account (Ledger) for Unit ${sanitizeInline(sale.unit.unitNumber)} at ${sanitizeInline(sale.project.name)} as of ${asOfText}.`,
      `Total Billed: ₹${billedText}`,
      `Total Received: ₹${receivedText}`,
      `Balance Outstanding: ₹${outstandingText}`,
      `For any queries, please contact ${sanitizeInline(company)} at ${sanitizeInline(contactNumbers)}.`,
    ].join('\n')

    const { messageContent, attachments } = buildCommContent(plainText, [{ label: 'Account Ledger', path: attachmentPath }])
    const log = await prisma.communicationLog.create({
      data: { saleId: sale.id, buyerId: owned.buyerId, channel: 'WHATSAPP', type: 'LEDGER', messageContent, attachments, status: 'PENDING' },
    })

    try {
      const result = await sendWhatsApp({
        to: portal.phone,
        message: plainText,
        templateName: LEDGER_TEMPLATE,
        documentHeaderUrl,
        documentHeaderFilename: filename,
        templateBodyParams: [
          owned.buyerName,
          sale.project.name,
          sale.unit.unitNumber,
          asOfText,
          billedText,
          receivedText,
          outstandingText,
          company,
          contactNumbers,
        ],
      })
      const status = result.status === 'simulated' ? 'SIMULATED' : 'SENT'
      await prisma.communicationLog.update({ where: { id: log.id }, data: { status, providerMessageId: result.messageId, sentAt: new Date() } })
      return Response.json({ success: true, data: { simulated: status === 'SIMULATED' } })
    } catch (err) {
      logger.warn({ err, logId: log.id }, 'Could not send portal ledger on WhatsApp')
      await prisma.communicationLog.update({ where: { id: log.id }, data: { status: 'FAILED', failureReason: 'Could not send WhatsApp message', retryCount: { increment: 1 } } })
      throw fail('unavailable', 'Could not send the ledger on WhatsApp right now. Please try again shortly')
    }
  }

  // DEMAND or RECEIPT: uses DEMAND_TEMPLATE
  if (whatsappConfigured() && !resolveTemplateId(DEMAND_TEMPLATE)) {
    throw fail('unavailable', 'WhatsApp document sharing is not configured yet')
  }

  if (input.kind === 'DEMAND') {
    if (!input.targetId) throw fail('invalid', 'Choose a demand to share')
    const sale = await loadSaleForDocument(owned.saleId)
    if (!sale) throw fail('notFound', 'Booking not found')
    const schedule = sale.paymentSchedules.find((s) => s.id === input.targetId)
    if (!schedule || schedule.status === 'UPCOMING' || isOfflineCharge(schedule.description)) {
      throw fail('notFound', 'Demand letter not found')
    }
    const template = await findActiveTemplate(sale.projectId, 'DEMAND_LETTER')
    if (!template) throw fail('notFound', 'Demand letter template is not available yet')

    const baseName = `Demand_Letter_${sale.saleNumber}_${schedule.description.replace(/[^A-Za-z0-9._-]/g, '_')}`
    const preview = await renderPreview(template, buildDemandPayload(sale, schedule), { format: 'pdf', baseName })
    const pdf = Buffer.from(await preview.arrayBuffer())
    const publicUrl = await publishPublicCopy(pdf, 'pdf', 'application/pdf')
    const documentHeaderUrl = publicUrl.includes('localhost') ? undefined : publicUrl

    const totalDemand = Number(schedule.principalAmount) + Number(schedule.gstAmount ?? 0)
    const dueText = schedule.dueDate ? `Due Date: ${formatDate(schedule.dueDate)}` : 'Please pay at the earliest to avoid interest charges.'
    const company = sale.project.company.name || process.env.COMPANY_NAME?.trim() || 'Neev CMS'
    const contactNumbers = formatPhoneList(sale.project.contactNumbers ?? sale.project.company.contactNumbers) || 'our office'
    const attachmentPath = `/api/documents/preview/demand-letter?saleId=${sale.id}&milestoneName=${encodeURIComponent(schedule.description)}`

    const plainText = `Payment for '${sanitizeInline(schedule.description)}' — Amount: ${formatCurrency(totalDemand)}. ${dueText}`
    const { messageContent, attachments } = buildCommContent(plainText, [{ label: 'Demand Letter', path: attachmentPath }])
    const log = await prisma.communicationLog.create({
      data: { saleId: sale.id, buyerId: owned.buyerId, channel: 'WHATSAPP', type: 'DEMAND_LETTER', messageContent, attachments, status: 'PENDING' },
    })

    try {
      const result = await sendWhatsApp({
        to: portal.phone,
        message: plainText,
        templateName: DEMAND_TEMPLATE,
        documentHeaderUrl,
        documentHeaderFilename: `${baseName}.pdf`,
        templateBodyParams: [
          owned.buyerName,
          sale.project.name,
          sale.unit.unitNumber,
          sale.unit.configuration,
          schedule.description,
          'Demand Letter',
          formatNumber(totalDemand),
          dueText,
          company,
          contactNumbers,
        ],
      })
      const status = result.status === 'simulated' ? 'SIMULATED' : 'SENT'
      await prisma.communicationLog.update({ where: { id: log.id }, data: { status, providerMessageId: result.messageId, sentAt: new Date() } })
      return Response.json({ success: true, data: { simulated: status === 'SIMULATED' } })
    } catch (err) {
      logger.warn({ err, logId: log.id }, 'Could not send portal demand letter on WhatsApp')
      await prisma.communicationLog.update({ where: { id: log.id }, data: { status: 'FAILED', failureReason: 'Could not send WhatsApp message', retryCount: { increment: 1 } } })
      throw fail('unavailable', 'Could not send the demand letter on WhatsApp right now. Please try again shortly')
    }
  }

  // RECEIPT
  if (!input.targetId) throw fail('invalid', 'Choose a receipt to share')
  const found = await loadPaymentForReceipt(input.targetId)
  if (!found?.schedule?.sale || found.saleId !== owned.saleId || found.deletedAt || isTdsPayment(found)) {
    throw fail('notFound', 'Receipt not found')
  }
  const { schedule, ...payment } = found
  const sale = schedule.sale
  const template = await findActiveTemplate(sale.projectId, 'RECEIPT')
  if (!template) throw fail('notFound', 'Receipt template is not available yet')

  const baseName = `Receipt_${(payment.receiptNumber || payment.id).replace(/[^A-Za-z0-9._-]/g, '_')}`
  const preview = await renderPreview(template, buildReceiptPayload(sale, payment, schedule), { format: 'pdf', baseName })
  const pdf = Buffer.from(await preview.arrayBuffer())
  const publicUrl = await publishPublicCopy(pdf, 'pdf', 'application/pdf')
  const documentHeaderUrl = publicUrl.includes('localhost') ? undefined : publicUrl

  const siblings = sale.paymentSchedules.flatMap((s) =>
    s.payments.filter((p) => !p.deletedAt && !isTdsPayment(p) && p.receiptNumber === payment.receiptNumber),
  )
  const receiptTotal = siblings.length > 0
    ? siblings.reduce((sum, p) => sum + Number(p.amount) + Number(p.gstPaid ?? 0) + Number(p.interestPaid ?? 0), 0)
    : Number(payment.amount) + Number(payment.gstPaid ?? 0) + Number(payment.interestPaid ?? 0)

  const modeInfo = `Paid successfully via ${paymentModeLabel(payment.mode)}`
  const company = sale.project.company.name || process.env.COMPANY_NAME?.trim() || 'Neev CMS'
  const contactNumbers = formatPhoneList(sale.project.contactNumbers ?? sale.project.company.contactNumbers) || 'our office'
  const attachmentPath = `/api/documents/preview/receipt?paymentId=${payment.id}`

  const plainText = `Payment received for '${sanitizeInline(schedule.description)}' — Amount: ${formatCurrency(receiptTotal)}. ${modeInfo}`
  const { messageContent, attachments } = buildCommContent(plainText, [{ label: 'Payment Receipt', path: attachmentPath }])
  const log = await prisma.communicationLog.create({
    data: { saleId: sale.id, buyerId: owned.buyerId, channel: 'WHATSAPP', type: 'RECEIPT', messageContent, attachments, status: 'PENDING' },
  })

  try {
    const result = await sendWhatsApp({
      to: portal.phone,
      message: plainText,
      templateName: DEMAND_TEMPLATE,
      documentHeaderUrl,
      documentHeaderFilename: `${baseName}.pdf`,
      templateBodyParams: [
        owned.buyerName,
        sale.project.name,
        sale.unit.unitNumber,
        sale.unit.configuration,
        schedule.description,
        'Payment Receipt',
        formatNumber(receiptTotal),
        modeInfo,
        company,
        contactNumbers,
      ],
    })
    const status = result.status === 'simulated' ? 'SIMULATED' : 'SENT'
    await prisma.communicationLog.update({ where: { id: log.id }, data: { status, providerMessageId: result.messageId, sentAt: new Date() } })
    return Response.json({ success: true, data: { simulated: status === 'SIMULATED' } })
  } catch (err) {
    logger.warn({ err, logId: log.id }, 'Could not send portal receipt on WhatsApp')
    await prisma.communicationLog.update({ where: { id: log.id }, data: { status: 'FAILED', failureReason: 'Could not send WhatsApp message', retryCount: { increment: 1 } } })
    throw fail('unavailable', 'Could not send the receipt on WhatsApp right now. Please try again shortly')
  }
})
