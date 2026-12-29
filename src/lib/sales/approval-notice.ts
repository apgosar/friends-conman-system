import { prisma } from '@/lib/db'
import { can } from '@/lib/authz'
import { emailConfigured, sendEmail } from '@/lib/email'
import { emailButton, escapeHtml } from '@/lib/html-escape'
import { logger } from '@/lib/logger'
import { whatsappDigits } from '@/lib/phone'
import { ROLES } from '@/lib/roles'
import { APPROVAL_NEEDED_TEMPLATE, APPROVAL_RESULT_TEMPLATE, resolveTemplateId, sendWhatsApp, whatsappConfigured } from '@/lib/whatsapp'

/**
 * Messages to the staff about new sales that wait for approval: to the administrators when one waits, and to the person who entered
 * it when it is decided. By e-mail and WhatsApp, both with a link to it on this server (APP_URL). In WhatsApp the whole link is a
 * variable of the text, so one template serves every server; a button could not, its address is fixed in the template. They name the
 * unit and the project, never a buyer. Call it after the answer has been sent: a message that cannot be sent is logged and changes nothing.
 */
interface Notice { template: string; subject: string; line: string; detail: string; path: string; button: string; params: string[] }
interface Person { name: string; email: string; whatsappNumber: string | null }

const RESULT = {
  APPROVED: { said: 'approved', detail: 'The sale is made and the unit is booked.', button: 'Open the sale' },
  SENT_BACK: { said: 'sent back for changes', detail: 'Open it to see what needs to be fixed, then send it again. The unit is still on hold.', button: 'Fix the sale' },
  REJECTED: { said: 'rejected', detail: 'Open it to see why. The unit is available again.', button: 'See why' },
} as const

const load = (id: string) => prisma.saleRequest.findUnique({ where: { id }, include: { project: { select: { name: true } }, unit: { select: { unitNumber: true } } } })
const PERSON = { name: true, email: true, whatsappNumber: true } as const
const NO_LINK = 'Approvals in Neev CMS' // reads on after "Check it here:" where this server has no address set

/** To every administrator but `actorId`, who has just entered or corrected it. */
export async function noticeWaiting(id: string, actorId: string) {
  const request = await load(id)
  if (request?.status !== 'WAITING') return // decided already
  const [admins, creator] = await Promise.all([
    prisma.user.findMany({ where: { isActive: true, role: { in: ROLES.filter((r) => can(r, 'admin')) }, id: { not: actorId } }, select: PERSON }),
    prisma.user.findUnique({ where: { id: request.createdById }, select: { name: true } }),
  ])
  const unit = request.unit.unitNumber, project = request.project.name, by = creator?.name ?? 'Someone who left'
  await tell(id, admins, {
    template: APPROVAL_NEEDED_TEMPLATE, params: [unit, project, by],
    subject: `New sale to approve: ${unit}, ${project}`,
    line: `A new sale for unit ${unit} in ${project} is waiting for your approval. It was entered by ${by}.`,
    detail: 'The unit is on hold until you decide.',
    path: `/sales/approvals/${id}`, button: 'Check the sale',
  })
}

/** To the person who entered it, unless they decided it themselves. */
export async function noticeDecided(id: string, actorId: string) {
  const request = await load(id)
  if (!request || request.createdById === actorId || !(request.status in RESULT)) return
  const creator = await prisma.user.findFirst({ where: { id: request.createdById, isActive: true }, select: PERSON })
  if (!creator) return
  const { said, detail, button } = RESULT[request.status as keyof typeof RESULT]
  const unit = request.unit.unitNumber, project = request.project.name
  await tell(id, [creator], {
    template: APPROVAL_RESULT_TEMPLATE, params: [unit, project, said],
    subject: `Sale ${said}: ${unit}, ${project}`,
    line: `The sale you entered for unit ${unit} in ${project} has been ${said}.`, detail, button,
    path: request.saleId ? `/sales/${request.saleId}` : `/sales/approvals/${id}`,
  })
}

async function tell(requestId: string, people: Person[], notice: Notice) {
  const app = process.env.APP_URL?.trim().replace(/\/+$/, '')
  const link = app && `${app}${notice.path}`
  const attempt = async (channel: string, send: () => Promise<unknown>) => {
    try { await send() } catch (err) { logger.warn({ err, requestId, channel }, 'A message about a sale approval could not be sent') }
  }
  await Promise.all(people.flatMap((person) => [
    emailConfigured() && attempt('EMAIL', () => sendEmail({
      to: person.email,
      subject: notice.subject,
      html: `<p>Hello ${escapeHtml(person.name)},</p><p>${escapeHtml(notice.line)}</p><p>${escapeHtml(notice.detail)}</p>${link ? `<p>${emailButton(link, notice.button)}</p>` : ''}`,
    })),
    person.whatsappNumber && whatsappConfigured() && resolveTemplateId(notice.template) && attempt('WHATSAPP', () => sendWhatsApp({
      to: whatsappDigits(person.whatsappNumber!), message: notice.line, templateName: notice.template, templateBodyParams: [person.name, ...notice.params, link || NO_LINK], // WhatsApp refuses an empty variable
    })),
  ]))
}
