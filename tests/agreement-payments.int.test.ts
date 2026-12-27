import { it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { describeDb, resetDb, getPrisma, seedProject, seedUser } from './helpers/db'
import { SaleCreateSchema, createSale } from '@/lib/sales/create-sale'
import { receiptsForAgreement } from '@/lib/payments/agreement-payments'

let actorId = ''
vi.mock('@/lib/guard', () => ({ requireRole: async () => ({ user: { id: actorId, role: 'ADMIN' } }) }))
vi.mock('@/lib/after-response', () => ({ afterResponse: () => {} }))
vi.mock('@/lib/comms-dispatcher', () => ({ dispatchAllPending: async () => [] }))

describeDb('recording the payment before the agreement', () => {
  beforeEach(resetDb)

  it('gives the screen the demands to pay against, and the payment is then in the agreement', async () => {
    const prisma = await getPrisma()
    actorId = (await seedUser('ADMIN')).id
    const { project, units } = await seedProject({ name: 'Sea View', units: 1 })
    const sale = await createSale(SaleCreateSchema.parse({
      projectId: project.id, unitId: units[0].id, agreementValue: 10_000_000, bookingDate: '2026-12-01',
      buyers: [{ fullName: 'Asha Rao', email: 'asha@example.com', whatsappNumber: '9876543210', panNumber: 'ABCDE1234F', aadhaarNumber: '1234 5678 9012', address: '12 MG Road, Pune' }],
      paymentSchedules: [
        { description: 'Booking', principalAmount: 1_000_000, gstAmount: 50_000, isBooking: true },
        { description: 'Possession', principalAmount: 9_000_000, gstAmount: 450_000 },
      ],
    }), actorId)
    const read = async () => {
      const { GET } = await import('@/app/api/sales/[id]/route')
      const res = await GET(new NextRequest('http://localhost/api'), { params: Promise.resolve({ id: sale.id }) })
      return (await res.json()).data
    }
    const before = await read()
    expect(before.paymentSchedules.map((s: { description: string }) => s.description)).toEqual(['Booking', 'Possession'])
    expect(before.paymentSchedules[0].interestPolicy).toBeDefined() // the dialog works out late interest from it
    expect(receiptsForAgreement(before.paymentSchedules)).toEqual([])

    const { POST } = await import('@/app/api/payments/route')
    const res = await POST(new NextRequest('http://localhost/api/payments', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scheduleId: before.paymentSchedules[0].id, saleId: sale.id, kind: 'PRINCIPAL', amount: 1_000_000, mode: 'NEFT', bankName: 'HDFC Bank', referenceNumber: 'UTR1', paymentDate: '2026-12-02T00:00:00.000Z' }),
    }))
    expect(res.status).toBeLessThan(300)

    expect(receiptsForAgreement((await read()).paymentSchedules).map((r) => r.amount)).toEqual([1_000_000])
    const { loadSaleForDocument } = await import('@/lib/documents/queries')
    const { buildSalePayload } = await import('@/lib/documents/payload')
    const agreement = buildSalePayload((await loadSaleForDocument(sale.id))!)
    expect(agreement.receipts.map((r) => [r.kind, r.bank, r.reference])).toEqual([['Principal', 'HDFC Bank', 'UTR1']])
    expect(await prisma.payment.count()).toBe(1)
  })
})
