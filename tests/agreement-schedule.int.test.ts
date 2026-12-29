import { it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { Document, Packer, Paragraph } from 'docx'
import { describeDb, resetDb, getPrisma, seedProject, seedUser } from './helpers/db'
import { SaleCreateSchema, createSale } from '@/lib/sales/create-sale'
import { extractDocxText } from '@/lib/template-validation'

let actorId = ''
const stored: Buffer[] = []
let template: Buffer
vi.mock('@/lib/guard', () => ({ requireRole: async () => ({ user: { id: actorId, role: 'ADMIN' } }) }))
vi.mock('@/lib/after-response', () => ({ afterResponse: () => {} }))
vi.mock('@/lib/comms-dispatcher', () => ({ dispatchAllPending: async () => [] }))
vi.mock('@/lib/storage', async (original) => ({ ...(await original<object>()), uploadFile: async ({ buffer }: { buffer: Buffer }) => { stored.push(buffer); return 'documents/x.docx' } }))
vi.mock('@/lib/storage/files', async (original) => ({ ...(await original<object>()), readStoredFile: async () => template }))

describeDb('generating documents for a sale made when stages were already completed', () => {
  beforeEach(async () => { await resetDb(); stored.length = 0 })

  it('lists the whole plan with the real booking in the sale agreement only, and leaves the demands alone', async () => {
    const prisma = await getPrisma()
    actorId = (await seedUser('ADMIN')).id
    const { project, units } = await seedProject({ units: 1 })
    const stages: [string, number, string][] = [['Plinth', 35, 'COMPLETED'], ['4th Slab', 15, 'COMPLETED'], ['Possession', 40, 'UPCOMING']]
    const milestones: { id: string }[] = []
    for (const [i, [name, , status]] of stages.entries()) milestones.push(await prisma.constructionMilestone.create({ data: { projectId: project.id, name, sequence: i + 1, status } }))
    await prisma.paymentPlan.create({ data: { projectId: project.id, name: 'Standard', saleType: 'FRESH', unitType: 'RESIDENTIAL', isDefault: true, bookingPercent: 10, items: { create: stages.map(([, percentOfAV], i) => ({ milestoneId: milestones[i].id, sequence: i + 1, percentOfAV })) } } })
    const partners = []
    for (const name of ['P One', 'P Two']) partners.push(await prisma.partner.create({ data: { companyId: project.companyId, name } }))
    template = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('{{#instalments}}[{{index}} {{description}} {{percentOfAV}} {{principalAmount}} {{gstAmount}}]{{/instalments}} TOTAL {{instalmentsTotalPercent}} {{instalmentsTotalPrincipal}} {{instalmentsTotalGst}} ADVANCE {{advancePaid}}')] }] }))
    for (const type of ['SALE_AGREEMENT', 'ALLOTMENT_LETTER']) await prisma.template.create({ data: { projectId: project.id, type, name: type, fileUrl: 'uploads/t.docx', isActive: true } })

    const sale = await createSale(SaleCreateSchema.parse({
      projectId: project.id, unitId: units[0].id, agreementValue: 10_000_000, bookingAmount: 500_000, bookingDate: '2026-12-01',
      buyers: [{ fullName: 'Asha Rao', email: 'asha@example.com', whatsappNumber: '9876543210', panNumber: 'ABCDE1234F', aadhaarNumber: '1234 5678 9012', address: '12 MG Road, Pune' }],
      paymentSchedules: [
        { description: 'Booking', principalAmount: 500_000, gstAmount: 25_000, isBooking: true },
        { milestoneId: milestones[1].id, description: '4th Slab', principalAmount: 5_500_000, gstAmount: 275_000 },
        { milestoneId: milestones[2].id, description: 'Possession', principalAmount: 4_000_000, gstAmount: 200_000 },
      ],
    }), actorId)
    const demands = async () => JSON.stringify(await prisma.paymentSchedule.findMany({ where: { saleId: sale.id }, orderBy: { id: 'asc' } }))
    const before = await demands()

    const { POST } = await import('@/app/api/documents/generate/route')
    const make = async (type: string, partnerIds?: string[]) => {
      const res = await POST(new NextRequest('http://localhost/api/documents/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ saleId: sale.id, type, partnerIds }) }), { params: Promise.resolve({}) })
      expect(await res.json()).toMatchObject({ success: true })
      return extractDocxText(stored[stored.length - 1])
    }
    const agreement = await make('SALE_AGREEMENT', partners.map((p) => p.id))
    expect(agreement).toContain('[1 Booking 5% 5,00,000.00 25,000.00][2 Plinth 40% 40,00,000.00 2,00,000.00][3 4th Slab 15% 15,00,000.00 75,000.00][4 Possession 40% 40,00,000.00 2,00,000.00]')
    expect(agreement).toContain('TOTAL 100% 1,00,00,000.00 5,00,000.00 ADVANCE 5,00,000.00')
    expect(await make('ALLOTMENT_LETTER')).toContain('[1 Booking 5% 5,00,000.00 25,000.00][2 4th Slab 55% 55,00,000.00 2,75,000.00][3 Possession')
    expect(await demands()).toBe(before)
  })
})
