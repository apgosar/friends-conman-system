import { it, expect, beforeEach, vi } from 'vitest'
import { describeDb, resetDb } from './helpers/db'
import { CASH, addsUp, day, form, ledgerOf, mockGuard, receivedByMonth, send, soldAndPaid, type Person, type Sold } from './helpers/closing'
import { SaleCreateSchema } from '@/lib/sales/create-sale'
import { plain } from '@/lib/plain'

vi.mock('@/lib/guard', () => mockGuard())
vi.mock('@/lib/after-response', () => ({ afterResponse: () => {} }))
vi.mock('@/lib/rate-limit', async (orig) => ({ ...(await orig<typeof import('@/lib/rate-limit')>()), paymentsRateLimit: async () => ({ ok: true }) }))

const cancel = (who: Person, id: string, over: Record<string, unknown> = {}) =>
  send(() => import('@/app/api/sales/[id]/cancel/route'), who, { id }, { date: day(0), reason: 'CANNOT_PAY', refundPrincipal: 200_000, refundGst: 5_000, ...over })
const refund = (who: Person, id: string, over: Record<string, unknown> = {}) =>
  send(() => import('@/app/api/sales/[id]/refunds/route'), who, { id }, { kind: 'PRINCIPAL', amount: 200_000, date: day(0), mode: 'RTGS', bankName: 'HDFC Bank', referenceNumber: 'R1', ...over })
const undo = (who: Person, id: string) => send(() => import('@/app/api/refunds/[id]/reverse/route'), who, { id }, { reason: 'Typed twice' })
const saleRow = (s: Sold) => s.prisma.sale.findUniqueOrThrow({ where: { id: s.sale.id }, include: { closure: true, payments: { orderBy: { createdAt: 'asc' } }, parkingSlots: true } })

describeDb('cancelling a sale', () => {
  beforeEach(resetDb)

  it('frees the unit and parking, keeps every record, and can sell the unit again', async () => {
    const s = await soldAndPaid()
    await s.prisma.communicationLog.create({ data: { saleId: s.sale.id, channel: 'EMAIL', type: 'DEMAND_LETTER', status: 'HELD' } })
    const before = await saleRow(s)
    const res = await cancel(s.admin, s.sale.id, { note: 'Lost their job' })
    expect(res.status).toBe(200)

    const after = await saleRow(s)
    expect(after).toMatchObject({ status: 'CANCELLED', deletedAt: null, parkingSlots: [] })
    expect(after.closure).toMatchObject({ kind: 'CANCELLED', reason: 'CANNOT_PAY', note: 'Lost their job', refundPrincipal: 200_000, refundGst: 5_000, newSaleId: null, closedById: s.admin.id })
    expect(plain(after.payments)).toEqual(plain(before.payments))
    expect(await s.prisma.communicationLog.count({ where: { saleId: s.sale.id, status: { in: ['PENDING', 'QUEUED', 'HELD'] } } })).toBe(0)
    expect((await s.prisma.unit.findUniqueOrThrow({ where: { id: s.units[0].id } })).status).toBe('AVAILABLE')
    expect(await s.prisma.auditLog.findFirstOrThrow({ where: { entityId: s.sale.id, action: 'cancelled' } })).toMatchObject({ userId: s.admin.id, newValues: { reason: 'CANNOT_PAY', received: CASH, tds: 4_000 } })

    const { createSale } = await import('@/lib/sales/create-sale')
    const next = await createSale(SaleCreateSchema.parse({ projectId: s.project.id, ...form(s.units[0].id, 1_100_000, { carParkingCount: 1, parkingSlotIds: [s.slots[0].id] }) }), s.admin.id)
    expect(next.unitId).toBe(s.units[0].id)
  })

  it('leaves the money of every month as it was, and nothing more to collect', async () => {
    const s = await soldAndPaid()
    const { loadDashboard } = await import('@/lib/dashboard/load')
    const [months, before] = [await receivedByMonth(s.project.id), await loadDashboard('ADMIN', s.project.id)]
    expect(Object.values(months).flat().reduce((a, b) => a + b, 0)).toBe(Math.round(CASH * 100))
    expect(before.money!.toCollect).toBeGreaterThan(0)

    await cancel(s.admin, s.sale.id)
    await refund(s.admin, s.sale.id)
    const after = await loadDashboard('ADMIN', s.project.id)
    expect(await receivedByMonth(s.project.id)).toEqual(months)
    expect(after.money!.receivedThisMonth).toBe(before.money!.receivedThisMonth)
    expect(after.money!.recentPayments).toEqual(before.money!.recentPayments)
    expect(after.money).toMatchObject({ toCollect: 0, late: 0 })
    expect(after.units.sold).toBe(0)
    expect(after.bookings.latest).toEqual([])
  })

  it('refuses what cannot be right', async () => {
    const s = await soldAndPaid()
    const refused = async (over: Record<string, unknown>, status: number, text: RegExp) => {
      const res = await cancel(s.admin, s.sale.id, over)
      expect([res.status, res.body.error]).toEqual([status, expect.stringMatching(text)])
    }
    const received = (await saleRow(s)).payments.filter((p) => p.mode !== 'TDS').reduce((t, p) => t + Math.round((p.amount + p.interestPaid) * 100), 0) / 100
    expect(received).toBe(250_000.55)
    await refused({ refundPrincipal: 250_000.56 }, 400, /more than the ₹2,50,000\.55 received/) // the TDS went to the government, so it is not ours to give back
    await refused({ refundGst: 5_000.01 }, 400, /more than the ₹5,000/)
    await refused({ date: day(2) }, 400, /in the future/)
    await refused({ date: day(-101) }, 400, /before the booking date/)
    await refused({ date: day(-3) }, 400, /before the last payment/)
    await refused({ reason: 'OTHER' }, 400, /Say why/)
    await refused({ reason: 'BECAUSE' }, 400, /Choose the reason/)

    const proof = await s.prisma.paymentProof.create({ data: { saleId: s.sale.id, kind: 'GST', fileUrl: '/api/files/a.png' } })
    await refused({}, 409, /payment proof/)
    await s.prisma.paymentProof.delete({ where: { id: proof.id } })
    await s.prisma.sale.update({ where: { id: s.sale.id }, data: { possessionDate: new Date() } })
    await refused({}, 409, /handed over/)
    await s.prisma.sale.update({ where: { id: s.sale.id }, data: { possessionDate: null } })
    expect((await cancel(s.sales, s.sale.id)).status).toBe(403)
    expect(await s.prisma.saleClosure.count()).toBe(0)

    expect((await cancel(s.admin, s.sale.id)).status).toBe(200)
    await refused({}, 404, /already been closed/)
  })

  it('lets only one of two people cancel it', async () => {
    const s = await soldAndPaid()
    const both = await Promise.all([cancel(s.admin, s.sale.id), cancel(s.boss, s.sale.id)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 404])
    expect(await s.prisma.saleClosure.count()).toBe(1)
  })

  it('pays the refund in parts, never more than was agreed, and the ledger closes at zero', async () => {
    const s = await soldAndPaid()
    expect((await refund(s.admin, s.sale.id)).body.error).toMatch(/once the sale is cancelled/)
    await cancel(s.admin, s.sale.id)
    const open = await ledgerOf(s.sale.id)
    expect(addsUp(open)).toBe(true)
    expect(open.summary).toMatchObject({ closingBalance: -205_000, principalBalance: -200_000, gstBalance: -5_000, upcomingAmount: 0 })
    expect(open.summary.closing).toMatchObject({ kind: 'CANCELLED', received: CASH, tds: 4_000, kept: 50_000.55, moved: 0, refunded: 0, left: 205_000 })

    expect((await refund(s.sales, s.sale.id)).status).toBe(403)
    expect((await refund(s.admin, s.sale.id, { amount: 120_000 })).body.data.refundNumber).toBe('RFD-SV-0001')
    expect((await refund(s.admin, s.sale.id, { amount: 80_000.01 })).body.error).toBe('The refund is more than the ₹80,000.00 of principal still to be paid back')
    expect((await refund(s.admin, s.sale.id, { date: day(2), amount: 1 })).body.error).toMatch(/in the future/)
    const both = await Promise.all([refund(s.admin, s.sale.id, { amount: 80_000 }), refund(s.boss, s.sale.id, { amount: 80_000 })])
    expect(both.map((r) => r.status).sort()).toEqual([201, 400])
    expect((await refund(s.admin, s.sale.id, { kind: 'GST', amount: 5_000 })).status).toBe(201)
    expect((await refund(s.admin, s.sale.id, { kind: 'GST', amount: 1 })).body.error).toBe('Nothing of the GST is left to be paid back')

    const closed = await ledgerOf(s.sale.id)
    expect(addsUp(closed)).toBe(true)
    expect(closed.summary).toMatchObject({ closingBalance: 0, closing: { refunded: 205_000, left: 0 } })
    expect(closed.entries.filter((e) => e.kind === 'REFUND').map((e) => e.debit)).toEqual([120_000, 80_000, 5_000])

    // one typed wrongly is taken back by a Super Admin and can be entered again
    const first = await s.prisma.refund.findFirstOrThrow({ where: { amount: 120_000 } })
    expect((await undo(s.admin, first.id)).status).toBe(403)
    expect((await undo(s.boss, first.id)).status).toBe(200)
    expect((await undo(s.boss, first.id)).status).toBe(409)
    expect((await ledgerOf(s.sale.id)).summary.closing!.left).toBe(120_000)
    expect((await refund(s.admin, s.sale.id, { amount: 120_000 })).status).toBe(201)
  })

  it('stops the interest on the day of the cancellation', async () => {
    const s = await soldAndPaid()
    await s.prisma.payment.updateMany({ where: { paymentDate: { gte: new Date(day(-1)) } }, data: { paymentDate: new Date(day(-20)) } })
    await cancel(s.admin, s.sale.id, { date: day(-10) })
    const { loadSaleForLedger } = await import('@/lib/ledger-pdf')
    const { buildSaleLedger } = await import('@/lib/ledger')
    const row = (await loadSaleForLedger(s.sale.id))!
    const [now, later] = [buildSaleLedger(row), buildSaleLedger(row, new Date(day(90)))]
    expect(now.summary.interestAccrued).toBeGreaterThan(0)
    expect(later.summary.interestAccrued).toBe(now.summary.interestAccrued)
    expect(addsUp(now)).toBe(true)
  })

  it('cannot be deleted afterwards, and a milestone taken back leaves it as it ended', async () => {
    const s = await soldAndPaid()
    const milestone = await s.prisma.constructionMilestone.create({ data: { projectId: s.project.id, name: 'Plinth', sequence: 1, status: 'COMPLETED' } })
    await s.prisma.paymentSchedule.update({ where: { id: s.plinth.id }, data: { milestoneId: milestone.id } })
    await cancel(s.admin, s.sale.id)
    const { softDelete } = await import('@/lib/soft-delete')
    await expect(softDelete.sale(s.sale.id, { userId: s.boss.id })).rejects.toThrow(/kept on record/)

    const demand = async () => plain(await s.prisma.paymentSchedule.findUniqueOrThrow({ where: { id: s.plinth.id } }))
    const before = await demand()
    expect((await send(() => import('@/app/api/milestones/[id]/uncomplete/route'), s.boss, { id: milestone.id }, {})).status).toBe(200)
    expect(await demand()).toEqual(before)
  })
})
