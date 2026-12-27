import { NextRequest } from 'next/server'
import { it, expect, beforeEach, vi } from 'vitest'
import { describeDb, resetDb } from './helpers/db'
import { CASH, buyer, day, form, guard, mockGuard, send, soldAndPaid, type Sold } from './helpers/closing'
import { paidOnSale } from '@/lib/sales/closing'
import { previewSwitch } from '@/lib/sales/switch-preview'

vi.mock('@/lib/guard', () => mockGuard())
vi.mock('@/lib/after-response', () => ({ afterResponse: () => {} }))

const cancel = (s: Sold, refundPrincipal: number, refundGst: number) =>
  send(() => import('@/app/api/sales/[id]/cancel/route'), s.admin, { id: s.sale.id }, { date: day(0), reason: 'CANNOT_PAY', refundPrincipal, refundGst })
const refund = (s: Sold, kind: string, amount: number) =>
  send(() => import('@/app/api/sales/[id]/refunds/route'), s.admin, { id: s.sale.id }, { kind, amount, date: day(0), mode: 'NEFT', bankName: 'HDFC Bank', referenceNumber: 'UTR-R' })

/** The dashboard of this project for a role: the refund line of "needs doing today", and what it says of this month's money. */
async function dashboard(s: Sold, role: string) {
  const { loadDashboard } = await import('@/lib/dashboard/load')
  const { actions, money } = await loadDashboard(role, s.project.id)
  return { toPay: actions.find((a) => a.one === 'refund to pay')?.count ?? 0, received: money?.receivedThisMonth, refunded: money?.refundedThisMonth }
}

describeDb('a closed sale on the dashboard, in Payments and in Reports', () => {
  beforeEach(resetDb)

  it('shows a refund to pay until all of it is paid, beside the money received and never taken off it', async () => {
    const s = await soldAndPaid()
    const { received } = await dashboard(s, 'ADMIN')
    expect(received).toBeGreaterThan(0)
    expect(await dashboard(s, 'ADMIN')).toEqual({ toPay: 0, received, refunded: 0 })

    expect((await cancel(s, 200_000, 5_000)).status).toBe(200)
    expect(await dashboard(s, 'ADMIN')).toEqual({ toPay: 1, received, refunded: 0 })
    expect((await refund(s, 'PRINCIPAL', 50_000)).status).toBe(201)
    expect(await dashboard(s, 'ADMIN')).toEqual({ toPay: 1, received, refunded: 50_000 })
    expect((await dashboard(s, 'SALES'))).toEqual({ toPay: 0, received: undefined, refunded: undefined }) // not theirs to do, or to see

    expect([(await refund(s, 'PRINCIPAL', 150_000)).status, (await refund(s, 'GST', 5_000)).status]).toEqual([201, 201])
    expect(await dashboard(s, 'ADMIN')).toEqual({ toPay: 0, received, refunded: 205_000 })
  })

  it('is in the cancellations and refunds download, and not in the sales book', async () => {
    const s = await soldAndPaid()
    await cancel(s, 200_000, 5_000)
    await refund(s, 'PRINCIPAL', 50_000)
    const { GET } = await import('@/app/api/reports/export/route')
    guard.person = s.admin
    const download = async (type: string) => (await (await GET(new NextRequest(`http://localhost/api/reports/export?type=${type}`))).text()).split('\n')
    const [head, row, ...more] = await download('refunds')
    const cell = (name: string) => row.split(',')[head.split(',').indexOf(name)]
    expect(more).toEqual([])
    expect(['Sale #', 'Unit', 'Status', 'Reason', 'Received', 'Kept', 'Moved to New Unit', 'To Refund', 'Refunded', 'Left to Refund', 'TDS'].map(cell))
      .toEqual(['SV-001', s.units[0].unitNumber, 'Cancelled', 'Buyer cannot pay', String(CASH), String(50_000.55), '0', '205000', '50000', '155000', '4000'])
    expect(await download('sales')).toHaveLength(1) // only its headings
    expect((await download('payments')).length).toBeGreaterThan(1) // the money did come in
  })

  it('makes no new documents, and says so', async () => {
    const s = await soldAndPaid()
    await cancel(s, 0, 0)
    const res = await send(() => import('@/app/api/documents/generate/route'), s.admin, {}, { saleId: s.sale.id, type: 'SALE_AGREEMENT' })
    expect([res.status, res.body.error]).toEqual([409, expect.stringMatching(/closed/)])
  })

  it.each([1_600_000, 240_000, 253_000.33])('says before a switch to a unit of ₹%s what then happens', async (price) => {
    const s = await soldAndPaid()
    const paid = paidOnSale(await s.prisma.payment.findMany({ where: { saleId: s.sale.id } }))
    const [old] = await s.prisma.buyer.findMany({ where: { saleId: s.sale.id } })
    const body = form(s.units[1].id, price, { bookingDate: day(0), buyers: [buyer({ id: old.id, panNumber: '', aadhaarNumber: '' })] })
    const said = previewSwitch(body.paymentSchedules.map((d) => ({ ...d, description: String(d.description), dueNow: d.description === 'Booking' })), paid)

    const res = await send(() => import('@/app/api/sales/[id]/switch/route'), s.admin, { id: s.sale.id }, body)
    expect(res.status).toBe(201)
    const demands = await s.prisma.paymentSchedule.findMany({ where: { saleId: res.body.data.saleId }, include: { payments: true } })
    const left = (rows: typeof demands) => Math.round(rows.reduce((t, d) => t + d.principalAmount + d.gstAmount - d.payments.reduce((p, x) => p + x.amount + x.gstPaid, 0), 0) * 100) / 100
    const closure = await s.prisma.saleClosure.findUniqueOrThrow({ where: { saleId: s.sale.id } })
    const moved = paidOnSale(demands.flatMap((d) => d.payments))
    expect(said).toMatchObject({ moving: moved.total, tds: moved.tds, refundPrincipal: closure.refundPrincipal, refundGst: closure.refundGst, toPay: left(demands), dueNow: left(demands.filter((d) => d.description === 'Booking')) })
  })
})
