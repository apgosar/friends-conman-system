import { createAuditLog } from '@/lib/audit'
import { buildCommContent, sanitizeInline } from '@/lib/comms-content'
import { prisma } from '@/lib/db'
import { fail } from '@/lib/errors'
import { formatDate, formatMoney } from '@/lib/format'
import { ledgerWhatsappRecipients } from '@/lib/ledger'
import { loadSaleForLedger, renderSaleLedgerPdf } from '@/lib/ledger-pdf'
import { logger } from '@/lib/logger'
import { formatPhoneList } from '@/lib/phone'
import { rateLimit, rateLimitExceeded } from '@/lib/rate-limit'
import { route } from '@/lib/route'
import { publishPublicCopy } from '@/lib/storage/files'
import { LEDGER_TEMPLATE, resolveTemplateId, sendWhatsApp, whatsappConfigured } from '@/lib/whatsapp'

const LEDGER_TYPE = 'LEDGER'

// POST /api/sales/[id]/ledger/share
// Generates the sale's Statement of Account PDF and sends it on WhatsApp via the dedicated ledger template.
export const POST = route<{ id: string }>('staff', async ({ req, params, user }) => {
  const rl = await rateLimit(req, { limit: 30, windowMs: 60 * 60 * 1000, prefix: 'ledger-share', key: user.id })
  if (!rl.ok) return rateLimitExceeded(rl.reset)

  const sale = await loadSaleForLedger(params.id)
  if (!sale) throw fail('notFound', 'Sale not found')
  if (sale.status === 'CANCELLED' || sale.deletedAt) {
    throw fail('conflict', 'Cannot share the ledger of a cancelled sale')
  }

  const recipients = ledgerWhatsappRecipients(sale.buyers)
  if (recipients.length === 0) {
    throw fail('invalid', 'No buyer on this sale has a WhatsApp number with communication enabled')
  }

  // If Gupshup is configured, verify a ledger template ID is available (env override or built-in default)
  if (whatsappConfigured() && !resolveTemplateId(LEDGER_TEMPLATE)) {
    throw fail('unavailable', 'Sharing the ledger on WhatsApp is not set up yet. Ask the person who looks after the server to set GUPSHUP_TEMPLATE_LEDGER')
  }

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

  let sent = 0
  let simulated = 0
  let failed = 0
  const deliveredTo: string[] = []

  for (const recipient of recipients) {
    const plainText = [
      `Dear ${sanitizeInline(recipient.fullName) || 'Valued Customer'},`,
      `Please find attached your Statement of Account (Ledger) for Unit ${sanitizeInline(sale.unit.unitNumber)} at ${sanitizeInline(sale.project.name)} as of ${asOfText}.`,
      `Total Billed: ₹${billedText}`,
      `Total Received: ₹${receivedText}`,
      `Balance Outstanding: ₹${outstandingText}`,
      `For any queries, please contact ${sanitizeInline(company)} at ${sanitizeInline(contactNumbers)}.`,
    ].join('\n')

    const { messageContent, attachments } = buildCommContent(plainText, [
      { label: 'Account Ledger', path: attachmentPath },
    ])

    const log = await prisma.communicationLog.create({
      data: {
        saleId: sale.id,
        buyerId: recipient.id,
        channel: 'WHATSAPP',
        type: LEDGER_TYPE,
        messageContent,
        attachments,
        status: 'PENDING',
      },
    })

    try {
      const result = await sendWhatsApp({
        to: recipient.digits,
        message: plainText,
        templateName: LEDGER_TEMPLATE,
        documentHeaderUrl,
        documentHeaderFilename: filename,
        templateBodyParams: [
          recipient.fullName,      // {{1}} buyer
          sale.project.name,       // {{2}} project
          sale.unit.unitNumber,    // {{3}} unit
          asOfText,                // {{4}} statement date
          billedText,              // {{5}} total billed
          receivedText,            // {{6}} total received
          outstandingText,         // {{7}} balance outstanding
          company,                 // {{8}} company
          contactNumbers,          // {{9}} contact numbers
        ],
      })

      const status = result.status === 'simulated' ? 'SIMULATED' : 'SENT'
      await prisma.communicationLog.update({
        where: { id: log.id },
        data: { status, providerMessageId: result.messageId, sentAt: new Date() },
      })
      if (status === 'SIMULATED') simulated++
      else sent++
      deliveredTo.push(recipient.fullName)
    } catch (err) {
      failed++
      const reason = err instanceof Error ? err.message : 'Could not send WhatsApp message'
      logger.warn({ err, saleId: sale.id, logId: log.id }, 'Could not share sale ledger on WhatsApp')
      await prisma.communicationLog.update({
        where: { id: log.id },
        data: { status: 'FAILED', failureReason: reason, retryCount: { increment: 1 } },
      })
    }
  }

  if (sent === 0 && simulated === 0) {
    throw fail('unavailable', 'Could not send the ledger on WhatsApp. Check the Communication Log for details')
  }

  await createAuditLog({
    userId: user.id,
    projectId: sale.projectId,
    entityType: 'sale',
    entityId: sale.id,
    action: 'ledger_shared',
    newValues: { channel: 'WHATSAPP', sent, simulated, failed, recipients: deliveredTo },
  })

  return Response.json({
    success: true,
    data: { sent, simulated, failed, recipients: deliveredTo },
  })
})
