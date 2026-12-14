/**
 * Sending a quote to the customer by email and/or WhatsApp: the one implementation, used by the Share button
 * (app/api/units/[unitId]/quotes/[quoteId]/share) and by the background check (lib/background-sweep.ts).
 *
 * A quote's PDF is made just after the quote is saved (lib/pdf-generator.ts, queueQuotePdf). When someone presses Send
 * before it is ready, the send is queued on the inquiry (shareStatus SENDING) and goes out in the background as soon as the
 * PDF is made, so nobody waits for it. The quote's card in the unit panel shows Sending…, Shared or Not sent.
 */

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { logger } from '@/lib/logger'
import { sendEmail } from '@/lib/email'
import { QUOTATION_TEMPLATE, sendWhatsApp } from '@/lib/whatsapp'
import { whatsappDigits } from '@/lib/phone'
import { quotePdfInProgress, readQuotePdf } from '@/lib/pdf-generator'
import { downloadFile } from '@/lib/storage'
import { QUOTE_FOLDER, isNotFoundError, publishPublicCopy } from '@/lib/storage/files'
import { formatCurrency, formatDate, formatNumber } from '@/lib/format'
import { escapeHtml } from '@/lib/html-escape'
import { afterResponse } from '@/lib/after-response'

export type QuoteChannel = 'EMAIL' | 'WHATSAPP'
export interface ShareResult { channel: QuoteChannel; ok: boolean; detail?: string }
interface PendingShare { channels: QuoteChannel[]; email?: string }

/** A queued send not finished after this long (the server restarted meanwhile) is picked up again by the background check. */
export const SHARE_STUCK_MS = 5 * 60 * 1000

const loadForShare = (quoteId: string) =>
  prisma.inquiry.findUniqueOrThrow({ where: { id: quoteId }, include: { unit: { include: { floor: { include: { wing: { include: { project: true } } } } } } } })
type ShareInquiry = Awaited<ReturnType<typeof loadForShare>>

/** The saved quote PDF when it is ready to send now; null while it is being made or has not been made yet. */
export async function savedQuotePdf(quoteId: string): Promise<Buffer | null> {
  if (quotePdfInProgress(quoteId)) return null
  try {
    return await downloadFile(`${QUOTE_FOLDER}/${quoteId}.pdf`)
  } catch (err) {
    if (isNotFoundError(err)) return null
    throw err
  }
}

/** Send the quote now and record the outcome on the inquiry. Returns each channel's result. */
export async function sendQuoteNow(quoteId: string, pending: PendingShare, pdf: Buffer): Promise<ShareResult[]> {
  const inquiry = await loadForShare(quoteId)
  const results = await deliver(inquiry, pending, pdf)
  await record(quoteId, pending, results)
  return results
}

/**
 * Queue the send: it goes out in the background once the quote's PDF is made. The inquiry shows Sending… meanwhile, and the
 * background check picks it up again if the server restarts before it is done.
 */
export async function queueQuoteShare(quoteId: string, pending: PendingShare): Promise<void> {
  const queuedAt = new Date()
  await prisma.inquiry.update({
    where: { id: quoteId },
    data: { shareStatus: 'SENDING', shareError: null, sharePending: pending as unknown as Prisma.InputJsonValue, shareQueuedAt: queuedAt },
  })
  afterResponse('Could not send the quote', () => sendQueuedQuoteShare(quoteId, queuedAt))
}

/**
 * Send a queued quote, if it is still queued as it was at `queuedAt`. Taking it moves shareQueuedAt on in one conditional
 * update, so the request that queued it and the background check never both send it.
 */
export async function sendQueuedQuoteShare(quoteId: string, queuedAt: Date): Promise<void> {
  const { count } = await prisma.inquiry.updateMany({
    where: { id: quoteId, shareStatus: 'SENDING', shareQueuedAt: queuedAt },
    data: { shareQueuedAt: new Date() },
  })
  if (count !== 1) return
  const inquiry = await loadForShare(quoteId)
  const pending = inquiry.sharePending as unknown as PendingShare | null
  if (!pending?.channels?.length) {
    await prisma.inquiry.update({ where: { id: quoteId }, data: { shareStatus: null, sharePending: Prisma.DbNull, shareQueuedAt: null } })
    return
  }
  let results: ShareResult[]
  try {
    const pdf = await readQuotePdf(quoteId)
    results = pdf
      ? await deliver(inquiry, pending, pdf)
      : pending.channels.map((channel) => ({ channel, ok: false, detail: 'The quote PDF could not be made' }))
  } catch (err) {
    logger.error({ err, quoteId }, 'Could not send a queued quote')
    results = pending.channels.map((channel) => ({ channel, ok: false, detail: 'Something went wrong while sending' }))
  }
  await record(quoteId, pending, results)
}

/** Queued sends the server did not finish (it restarted meanwhile): sent now. Called by the background check. */
export async function sendStuckQuoteShares(): Promise<number> {
  const stuck = await prisma.inquiry.findMany({
    where: { shareStatus: 'SENDING', shareQueuedAt: { lt: new Date(Date.now() - SHARE_STUCK_MS) } },
    select: { id: true, shareQueuedAt: true },
    take: 50,
  })
  for (const q of stuck) await sendQueuedQuoteShare(q.id, q.shareQueuedAt!)
  return stuck.length
}

const CHANNEL_LABEL: Record<QuoteChannel, string> = { EMAIL: 'Email', WHATSAPP: 'WhatsApp' }

async function record(quoteId: string, pending: PendingShare, results: ShareResult[]) {
  const sentVia = results.filter((r) => r.ok).map((r) => r.channel)
  const failed = results.filter((r) => !r.ok)
  await prisma.inquiry.update({
    where: { id: quoteId },
    data: {
      shareStatus: failed.length > 0 ? 'FAILED' : 'SENT',
      shareError: failed.length > 0 ? failed.map((r) => `${CHANNEL_LABEL[r.channel]}: ${r.detail ?? 'not sent'}`).join('; ') : null,
      sharePending: Prisma.DbNull,
      shareQueuedAt: null,
      ...(sentVia.length > 0 ? { lastSharedAt: new Date(), lastSharedVia: sentVia.join('+') } : {}),
      ...(sentVia.includes('EMAIL') && pending.email ? { email: pending.email } : {}),
    },
  })
}

async function deliver(inquiry: ShareInquiry, pending: PendingShare, pdf: Buffer): Promise<ShareResult[]> {
  const project = inquiry.unit.floor.wing.project
  const unitLabel = `${inquiry.unit.unitNumber} (${inquiry.unit.configuration})`
  const filename = `Quote_${inquiry.unit.unitNumber}.pdf`
  const validText = inquiry.validUntil ? formatDate(inquiry.validUntil) : '7 days from issue'
  const results: ShareResult[] = []

  if (pending.channels.includes('EMAIL')) {
    const to = pending.email || inquiry.email
    if (!to) {
      results.push({ channel: 'EMAIL', ok: false, detail: 'No email address on file' })
    } else {
      try {
        await sendEmail({
          to,
          subject: `Your quotation for ${project.name} — ${inquiry.unit.unitNumber}`,
          html: `<div style="font-family:Arial,sans-serif;max-width:600px;color:#333;line-height:1.6">
            <p>Dear ${escapeHtml(inquiry.customerName)},</p>
            <p>Thank you for your interest in <b>${escapeHtml(project.name)}</b>. Please find attached your quotation for unit <b>${escapeHtml(unitLabel)}</b>.</p>
            <p>Total cost: <b>${formatCurrency(inquiry.totalCost)}</b><br/>Valid until: <b>${validText}</b></p>
            <p>Feel free to reach out for any questions or to schedule a site visit.</p>
            <p style="color:#999;font-size:12px">${escapeHtml(process.env.COMPANY_NAME || 'Neev CMS')}</p></div>`,
          attachments: [{ filename, content: pdf, contentType: 'application/pdf' }],
        })
        results.push({ channel: 'EMAIL', ok: true })
      } catch (err) {
        results.push({ channel: 'EMAIL', ok: false, detail: err instanceof Error ? err.message : 'Could not send the email' })
      }
    }
  }

  if (pending.channels.includes('WHATSAPP')) {
    try {
      // WhatsApp must be able to fetch the PDF without a login, so publish an unguessable copy
      const docUrl = await publishPublicCopy(pdf, 'pdf', 'application/pdf')
      const result = await sendWhatsApp({
        to: whatsappDigits(inquiry.mobileNumber),
        message: `Quotation for ${project.name} — ${unitLabel}. Total ${formatCurrency(inquiry.totalCost)}. Valid until ${validText}.`,
        templateName: QUOTATION_TEMPLATE,
        documentHeaderUrl: docUrl.includes('localhost') ? undefined : docUrl,
        documentHeaderFilename: filename,
        templateBodyParams: [
          inquiry.customerName,                       // {{1}} name
          project.name,                               // {{2}} project
          inquiry.unit.unitNumber,                    // {{3}} unit
          inquiry.unit.configuration,                 // {{4}} configuration
          formatNumber(inquiry.totalCost),            // {{5}} total cost
          validText,                                  // {{6}} valid until
          process.env.COMPANY_NAME || 'Neev CMS',     // {{7}} sender
        ],
      })
      results.push({ channel: 'WHATSAPP', ok: true, detail: result.status === 'simulated' ? 'simulated (WhatsApp not configured)' : undefined })
    } catch (err) {
      results.push({ channel: 'WHATSAPP', ok: false, detail: err instanceof Error ? err.message : 'Could not send the WhatsApp message' })
    }
  }

  return results
}
