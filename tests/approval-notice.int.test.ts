import { it, expect, beforeEach, afterEach, vi } from 'vitest'
import { describeDb, resetDb, getPrisma, seedProject, seedUser } from './helpers/db'

const mail = vi.fn<(m: { to: string | string[]; subject: string; html: string }) => Promise<object>>(async () => ({ messageId: 'm' }))
const whatsapp = vi.fn<(m: { to: string; templateName: string; templateBodyParams?: string[] }) => Promise<object>>(async () => ({ messageId: 'w', status: 'sent' }))
let emailOn = true
vi.mock('@/lib/email', () => ({ sendEmail: (p: never) => mail(p), emailConfigured: () => emailOn }))
vi.mock('@/lib/whatsapp', async (original) => ({ ...(await original<object>()), sendWhatsApp: (p: never) => whatsapp(p), whatsappConfigured: () => true }))

describeDb('messages about sales waiting for approval', () => {
  const saved = { ...process.env }
  beforeEach(async () => {
    await resetDb()
    mail.mockClear(); whatsapp.mockClear(); emailOn = true
    Object.assign(process.env, { APP_URL: 'https://neev.example/', GUPSHUP_TEMPLATE_SALE_APPROVAL_NEEDED: 'tpl-needed', GUPSHUP_TEMPLATE_SALE_APPROVAL_RESULT: 'tpl-result' })
  })
  afterEach(() => { process.env = { ...saved } })

  async function setup(over: Record<string, unknown> = {}) {
    const prisma = await getPrisma()
    const [vikram, boss, neha] = [await seedUser('ADMIN', { name: 'Vikram Patil', whatsappNumber: '9876500001' }), await seedUser('SUPER_ADMIN', { name: 'Boss' }), await seedUser('SALES', { name: 'Neha <Joshi>', whatsappNumber: '9876500002' })]
    await seedUser('ADMIN', { name: 'Left', isActive: false })
    await seedUser('VIEWER')
    const { project, units } = await seedProject({ name: 'Sea View', units: 1 })
    const request = await prisma.saleRequest.create({ data: { projectId: project.id, unitId: units[0].id, agreementValue: 1, createdById: neha.id, form: ['APPROVED', 'REJECTED'].includes(String(over.status)) ? null : 'sealed', ...over } })
    return { prisma, vikram, boss, neha, request, unit: units[0].unitNumber }
  }

  it('tells every administrator who can act that one is waiting, but not the one who entered it', async () => {
    const { vikram, boss, neha, request, unit } = await setup()
    const { noticeWaiting } = await import('@/lib/sales/approval-notice')
    await noticeWaiting(request.id, neha.id)
    expect(mail.mock.calls.map(([m]) => m.to).sort()).toEqual([vikram.email, boss.email].sort())
    const { subject, html } = mail.mock.calls[0][0]
    expect(subject).toBe(`New sale to approve: ${unit}, Sea View`)
    expect(html).toContain(`href="https://neev.example/sales/approvals/${request.id}"`)
    expect(html).toContain('Neha &lt;Joshi&gt;')
    // the exact variables of the approved template; only one of them has a number
    expect(whatsapp.mock.calls.map(([m]) => [m.to, m.templateName, m.templateBodyParams])).toEqual([['919876500001', 'sale_approval_needed', ['Vikram Patil', unit, 'Sea View', 'Neha <Joshi>', `https://neev.example/sales/approvals/${request.id}`]]])

    mail.mockClear()
    await noticeWaiting(request.id, vikram.id) // corrected by an administrator: the others are told
    expect(mail.mock.calls.map(([m]) => m.to)).toEqual([boss.email])
  })

  it.each([['APPROVED', 'approved'], ['SENT_BACK', 'sent back for changes'], ['REJECTED', 'rejected']])('tells the person who entered it when it is %s', async (status, said) => {
    const { vikram, neha, request, unit } = await setup({ status, note: 'Asha Rao has the wrong PAN' })
    const { noticeDecided } = await import('@/lib/sales/approval-notice')
    await noticeDecided(request.id, vikram.id)
    expect(mail.mock.calls.map(([m]) => [m.to, m.subject])).toEqual([[neha.email, `Sale ${said}: ${unit}, Sea View`]])
    expect(mail.mock.calls[0][0].html).not.toContain('Asha') // the note may name a buyer: it is read in the app
    expect(whatsapp.mock.calls[0][0]).toMatchObject({ to: '919876500002', templateName: 'sale_approval_result', templateBodyParams: ['Neha <Joshi>', unit, 'Sea View', said, `https://neev.example/sales/approvals/${request.id}`] })
    mail.mockClear()
    await noticeDecided(request.id, neha.id) // decided by the person who entered it
    expect(mail).not.toHaveBeenCalled()
  })

  it('leads from an approval straight to the sale', async () => {
    const { prisma, vikram, request, unit } = await setup({ status: 'APPROVED' })
    const { projectId, unitId } = request
    const sale = await prisma.sale.create({ data: { saleNumber: 'SV-001', projectId, unitId, agreementValue: 1, gstAmount: 0, bookingDate: new Date() } })
    await prisma.saleRequest.update({ where: { id: request.id }, data: { saleId: sale.id } })
    const { noticeDecided } = await import('@/lib/sales/approval-notice')
    await noticeDecided(request.id, vikram.id)
    expect(mail.mock.calls[0][0].html).toContain(`href="https://neev.example/sales/${sale.id}"`)
    expect(whatsapp.mock.calls[0][0].templateBodyParams?.[4]).toBe(`https://neev.example/sales/${sale.id}`)
    expect(unit).toBeTruthy()
  })

  it('still fills every variable of the WhatsApp message on a server with no address set', async () => {
    const { neha, request } = await setup()
    delete process.env.APP_URL
    const { noticeWaiting } = await import('@/lib/sales/approval-notice')
    await noticeWaiting(request.id, neha.id)
    expect(whatsapp.mock.calls[0][0].templateBodyParams?.[4]).toBe('Approvals in Neev CMS')
    expect(mail.mock.calls[0][0].html).not.toContain('href=')
  })

  it('says nothing about one decided meanwhile, skips a channel that is not set up, and survives a failure', async () => {
    const { prisma, neha, request } = await setup()
    const { noticeWaiting } = await import('@/lib/sales/approval-notice')
    emailOn = false
    delete process.env.GUPSHUP_TEMPLATE_SALE_APPROVAL_NEEDED
    await noticeWaiting(request.id, neha.id)
    expect([mail.mock.calls.length, whatsapp.mock.calls.length]).toEqual([0, 0])

    emailOn = true
    mail.mockRejectedValueOnce(new Error('mail server down'))
    await expect(noticeWaiting(request.id, neha.id)).resolves.toBeUndefined()
    expect(mail).toHaveBeenCalledTimes(2) // the other one still went out

    mail.mockClear()
    await prisma.saleRequest.update({ where: { id: request.id }, data: { status: 'WITHDRAWN', form: null } })
    await noticeWaiting(request.id, neha.id)
    expect(mail).not.toHaveBeenCalled()
  })
})
