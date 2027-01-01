import { logger } from '@/lib/logger'
/**
 * WhatsApp through Gupshup (a WhatsApp Business Solution Provider), using its template message API.
 * Every message the app sends is an approved template, so each is sent by the template's ID from the Gupshup console.
 *
 * Required env vars (all three, or the message is only simulated):
 *   GUPSHUP_API_KEY   — the account's API key
 *   GUPSHUP_SOURCE    — the WhatsApp business number the messages come from, with country code, digits only
 *   GUPSHUP_APP_NAME  — the name of that number's app in the Gupshup console
 * and the template ID of each template (see TEMPLATE_ENV below; the stern reminder has one built in).
 */

/**
 * The approved templates the app sends, by the name they are known by here. The body variables are filled in this order:
 * DEMAND_TEMPLATE: {{1}} buyer, {{2}} project, {{3}} unit, {{4}} configuration, {{5}} purpose, {{6}} document type, {{7}} amount,
 * {{8}} extra info, {{9}} company, {{10}} contact numbers. QUOTATION_TEMPLATE: {{1}} name, {{2}} project, {{3}} unit,
 * {{4}} configuration, {{5}} total cost, {{6}} valid until, {{7}} sender. STERN_TEMPLATE: {{1}} buyer, {{2}} project,
 * {{3}} unit, {{4}} payment name, {{5}} amount outstanding, {{6}} due date, {{7}} days overdue, {{8}} company, {{9}} contact
 * numbers. LEDGER_TEMPLATE: {{1}} buyer, {{2}} project, {{3}} unit, {{4}} statement date, {{5}} total billed, {{6}} total received,
 * {{7}} balance outstanding, {{8}} company, {{9}} contact numbers. All have a PDF as the header.
 * To the staff, with no header: APPROVAL_NEEDED_TEMPLATE: {{1}} administrator, {{2}} unit, {{3}} project, {{4}} who entered the sale,
 * {{5}} link to it. APPROVAL_RESULT_TEMPLATE: {{1}} who entered it, {{2}} unit, {{3}} project, {{4}} "approved", "sent back for
 * changes" or "rejected", {{5}} link to it.
 * Note for Gupshup/Meta template wording: never place a {{variable}} at the very start or very end of a template body (even followed only by punctuation).
 */
export const DEMAND_TEMPLATE = 'demands_and_receipts_v2'
export const QUOTATION_TEMPLATE = 'quotation_share'
export const STERN_TEMPLATE = 'overdue_final_reminder'
export const LEDGER_TEMPLATE = 'sale_ledger'
export const PORTAL_OTP_TEMPLATE = 'portal_login_otp'
export const APPROVAL_NEEDED_TEMPLATE = 'sale_approval_needed'
export const APPROVAL_RESULT_TEMPLATE = 'sale_approval_result'

/** The env var that holds the Gupshup template ID (a UUID) of each template. */
export const TEMPLATE_ENV: Record<string, string> = {
  [DEMAND_TEMPLATE]: 'GUPSHUP_TEMPLATE_DEMANDS_AND_RECEIPTS',
  [QUOTATION_TEMPLATE]: 'GUPSHUP_TEMPLATE_QUOTATION',
  [STERN_TEMPLATE]: 'GUPSHUP_TEMPLATE_STERN_REMINDER',
  [LEDGER_TEMPLATE]: 'GUPSHUP_TEMPLATE_LEDGER',
  [PORTAL_OTP_TEMPLATE]: 'GUPSHUP_TEMPLATE_PORTAL_OTP',
  [APPROVAL_NEEDED_TEMPLATE]: 'GUPSHUP_TEMPLATE_SALE_APPROVAL_NEEDED',
  [APPROVAL_RESULT_TEMPLATE]: 'GUPSHUP_TEMPLATE_SALE_APPROVAL_RESULT',
}

/** Template IDs built into the app, used when the env var is blank. An ID is no secret: sending needs the account's API key. */
const BUILT_IN_TEMPLATE_IDS: Record<string, string> = {
  [STERN_TEMPLATE]: 'd0aadc3f-6934-4ef9-8f7c-3fd156538f56',
  [LEDGER_TEMPLATE]: '6dd07092-0c30-4586-8bfc-9a63f1d52945',
  [PORTAL_OTP_TEMPLATE]: '72ad4eaa-54fc-41e7-8741-32e410f32c24',
  [APPROVAL_NEEDED_TEMPLATE]: '7f21e875-1669-4fa0-b8f3-9f8f4d85911f',
  [APPROVAL_RESULT_TEMPLATE]: 'c15035e2-5ec6-4005-aca9-70797b2cd79d',
}

/** Resolve the Gupshup template ID for a template (env var override, else built-in default). */
export function resolveTemplateId(templateName: string): string | undefined {
  const envName = TEMPLATE_ENV[templateName]
  return (envName ? process.env[envName]?.trim() : undefined) || BUILT_IN_TEMPLATE_IDS[templateName]
}

const SEND_URL = 'https://api.gupshup.io/wa/api/v1/template/msg'
const TIMEOUT_MS = 30_000

export interface WhatsAppMessage {
  to: string           // phone with country code, no +  e.g. "919876543210"
  message: string      // plain-text version of the message (logged only; the template wording is fixed)
  templateName: string // one of the templates above
  templateBodyParams?: string[]    // ordered list of {{1}}, {{2}}, {{3}} values
  documentHeaderUrl?: string       // the template's DOCUMENT header: a publicly accessible PDF URL
  documentHeaderFilename?: string  // filename shown in WhatsApp (e.g. "Demand_Letter.pdf")
}

export interface WhatsAppResult {
  messageId: string
  status: string
}

/** True when the account is set up (key, number and app name): otherwise messages are only simulated. */
export function whatsappConfigured(): boolean {
  return !!(process.env.GUPSHUP_API_KEY && process.env.GUPSHUP_SOURCE && process.env.GUPSHUP_APP_NAME)
}

export async function sendWhatsApp(msg: WhatsAppMessage): Promise<WhatsAppResult> {
  // Simulation mode: log only, when the account is not configured
  if (!whatsappConfigured()) {
    logger.info({ to: `…${msg.to.slice(-4)}`, hasDocument: !!msg.documentHeaderUrl }, 'WhatsApp simulation: message not sent (no credentials configured)')
    return { messageId: `sim_${Date.now()}`, status: 'simulated' }
  }

  const templateId = resolveTemplateId(msg.templateName)
  if (!templateId) throw new Error(`WhatsApp template ID is not set for ${msg.templateName}`)

  const form = new URLSearchParams({
    channel: 'whatsapp',
    source: process.env.GUPSHUP_SOURCE!.replace(/\D/g, ''),
    destination: msg.to.replace(/\D/g, ''),
    'src.name': process.env.GUPSHUP_APP_NAME!,
    template: JSON.stringify({ id: templateId, params: msg.templateBodyParams ?? [] }),
  })
  if (msg.documentHeaderUrl) {
    form.set('message', JSON.stringify({ type: 'document', document: { link: msg.documentHeaderUrl, filename: msg.documentHeaderFilename ?? 'Document.pdf' } }))
  }

  const res = await fetch(SEND_URL, {
    method: 'POST',
    headers: { apikey: process.env.GUPSHUP_API_KEY!, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })

  const text = await res.text()
  let data: { status?: string; messageId?: string; message?: string } | null = null
  try { data = JSON.parse(text) } catch { /* not JSON: reported below */ }

  // Gupshup accepts the message here and reports delivery later (its callback); "accepted" is all that is known now
  if (!res.ok || !data?.messageId) {
    throw new Error(`WhatsApp API error: ${data?.message || data?.status || `HTTP ${res.status}`}`)
  }
  return { messageId: data.messageId, status: 'sent' }
}

const SESSION_URL = 'https://api.gupshup.io/wa/api/v1/msg'

/**
 * A plain text message, with no template. WhatsApp allows this only within 24 hours of the person's own last message
 * (a reply to them); the callback's auto-reply is the one user of it.
 */
export async function sendWhatsAppText(to: string, text: string): Promise<WhatsAppResult> {
  if (!whatsappConfigured()) {
    logger.info({ to: `…${to.slice(-4)}` }, 'WhatsApp simulation: reply not sent (no credentials configured)')
    return { messageId: `sim_${Date.now()}`, status: 'simulated' }
  }
  const form = new URLSearchParams({
    channel: 'whatsapp',
    source: process.env.GUPSHUP_SOURCE!.replace(/\D/g, ''),
    destination: to.replace(/\D/g, ''),
    'src.name': process.env.GUPSHUP_APP_NAME!,
    message: JSON.stringify({ type: 'text', text }),
  })
  const res = await fetch(SESSION_URL, {
    method: 'POST',
    headers: { apikey: process.env.GUPSHUP_API_KEY!, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const text2 = await res.text()
  let data: { status?: string; messageId?: string; message?: string } | null = null
  try { data = JSON.parse(text2) } catch { /* not JSON: reported below */ }
  if (!res.ok || !data?.messageId) throw new Error(`WhatsApp API error: ${data?.message || data?.status || `HTTP ${res.status}`}`)
  return { messageId: data.messageId, status: 'sent' }
}
