import { it, expect, beforeEach, vi } from 'vitest'
import { describeDb, resetDb } from './helpers/db'
import { CASH, addsUp, buyer, day, form, ledgerOf, mockGuard, receivedByMonth, send, soldAndPaid, type Person, type Sold } from './helpers/closing'
import { SaleCreateSchema } from '@/lib/sales/create-sale'
import { isEncryptedPii, revealPii } from '@/lib/pii'
import { plain } from '@/lib/plain'

vi.mock('@/lib/guard', () => mockGuard())
vi.mock('@/lib/after-response', () => ({ afterResponse: () => {} }))

/** The form as the screen sends it for the new unit: the buyer's id, and PAN and Aadhaar left blank. */
async function move(s: Sold, who: Person, saleId: string, unitId: string, price: number, over: Record<string, unknown> = {}) {
  const buyers = await s.prisma.buyer.findMany({ where: { saleId }, orderBy: { sequence: 'asc' } })
  return send(() => import('@/app/api/sales/[id]/switch/route'), who, { id: saleId }, form(unitId, price, { bookingDate: day(0), buyers: buyers.map((b) => buyer({ id: b.id, fullName: b.fullName, panNumber: '', aadhaarNumber: '' })), ...over }))
}
const paise = (n: number) => Math.round(n * 100)
/** All payments of a sale added up: cash into the principal account (late interest with it), GST, and TDS. In paise. */
async function totals(s: Sold, saleId: string) {
  const rows = await s.prisma.payment.findMany({ where: { saleId, deletedAt: null } })
  const sum = (list: typeof rows, pick: (p: (typeof rows)[number]) => number) => list.reduce((t, p) => t + paise(pick(p)), 0)
  const [tds, cash] = [rows.filter((p) => p.mode === 'TDS'), rows.filter((p) => p.mode !== 'TDS')]
  return { principal: sum(cash, (p) => p.amount + p.interestPaid), gst: sum(cash, (p) => p.gstPaid), tds: sum(tds, (p) => p.amount) }
}

describeDb('switching a buyer to another unit', () => {
  beforeEach(resetDb)

  it('closes the old sale, makes a new one, and moves every payment to the paisa', async () => {
    const s = await soldAndPaid()
    const [before, months] = [await totals(s, s.sale.id), await receivedByMonth(s.project.id)]
    expect(before).toEqual({ principal: paise(250_000.55), gst: paise(5_000), tds: paise(4_000) })
    const onOldSale = async () => plain(await s.prisma.payment.findMany({ where: { saleId: s.sale.id }, orderBy: { id: 'asc' } }))
    const originals = await onOldSale()

    const res = await move(s, s.admin, s.sale.id, s.units[1].id, 1_600_000, { carParkingCount: 1, parkingSlotIds: [s.slots[0].id], note: 'Wants a bigger home' })
    expect([res.status, res.body.data?.saleNumber, res.body.data?.refund]).toEqual([201, 'SV-002', 0])
    const newId = res.body.data.saleId as string

    const old = await s.prisma.sale.findUniqueOrThrow({ where: { id: s.sale.id }, include: { closure: true } })
    expect(old).toMatchObject({ status: 'CANCELLED', unitId: s.units[0].id })
    expect(old.closure).toMatchObject({ kind: 'SWITCHED', newSaleId: newId, reason: 'SWITCHED_UNIT', note: 'Wants a bigger home', refundPrincipal: 0, refundGst: 0 })
    expect(await onOldSale()).toEqual(originals)

    expect(await totals(s, newId)).toEqual(before)
    expect(await receivedByMonth(s.project.id)).toEqual(months)
    const moved = plain(await s.prisma.payment.findMany({ where: { saleId: newId } }))
    for (const p of moved) {
      const from = originals.find((o) => o.id === p.movedFromId)!
      expect(p).toMatchObject({ receiptNumber: from.receiptNumber, paymentDate: from.paymentDate, mode: from.mode, bankName: from.bankName, referenceNumber: from.referenceNumber })
    }

    // the new unit: the same buyer with their saved PAN, the parking they had, and demands settled in order
    const fresh = await s.prisma.sale.findUniqueOrThrow({ where: { id: newId }, include: { buyers: true, parkingSlots: true, unit: true, paymentSchedules: true } })
    expect(fresh).toMatchObject({ status: 'BOOKED', commsEnabled: false, unit: { status: 'BOOKED' } })
    expect([fresh.buyers[0].fullName, revealPii(fresh.buyers[0].panNumber), revealPii(fresh.buyers[0].aadhaarNumber)]).toEqual(['Asha Rao', 'ABCDE1234F', '123456789012'])
    expect(isEncryptedPii(fresh.buyers[0].panNumber)).toBe(true)
    expect(fresh.parkingSlots.map((x) => x.id)).toEqual([s.slots[0].id])
    const booking = fresh.paymentSchedules.find((d) => d.description === 'Booking')!
    expect(moved.filter((p) => p.scheduleId === booking.id).reduce((t, p) => t + paise(p.amount), 0)).toBe(paise(160_000))
    expect(booking.status).toBe('PARTIALLY_PAID') // its GST is not all paid yet

    // the old unit can be sold to someone else
    const { createSale } = await import('@/lib/sales/create-sale')
    expect((await s.prisma.unit.findUniqueOrThrow({ where: { id: s.units[0].id } })).status).toBe('AVAILABLE')
    expect((await createSale(SaleCreateSchema.parse({ projectId: s.project.id, ...form(s.units[0].id, 1_000_000) }), s.admin.id)).unitId).toBe(s.units[0].id)
    expect(JSON.stringify(await s.prisma.auditLog.findMany())).not.toMatch(/ABCDE1234F|123456789012/)
  })

  it('shows the switch in both ledgers, and the receipt as it was issued', async () => {
    const s = await soldAndPaid()
    const newId = (await move(s, s.admin, s.sale.id, s.units[1].id, 1_600_000)).body.data.saleId as string
    const [old, fresh] = [await ledgerOf(s.sale.id), await ledgerOf(newId)]
    expect([addsUp(old), addsUp(fresh)]).toEqual([true, true])
    expect(old.summary).toMatchObject({ closingBalance: 0, closing: { kind: 'SWITCHED', received: CASH, tds: 4_000, moved: CASH + 4_000, kept: 0, left: 0 } })
    expect(old.entries.filter((e) => e.kind === 'SWITCHED').map((e) => e.particulars)).toEqual([`Switched to ${s.units[1].unitNumber} (SV-002): demands withdrawn`, `Payments moved to ${s.units[1].unitNumber} (SV-002)`])
    expect(fresh.entries.filter((e) => e.kind === 'PAYMENT' || e.kind === 'TDS').every((e) => e.detail!.includes(`Moved from ${s.units[0].unitNumber} (SV-001)`))).toBe(true)
    expect(fresh.summary.totalPayments).toBe(CASH)

    const { loadPaymentForReceipt } = await import('@/lib/documents/queries')
    const moved = await s.prisma.payment.findFirstOrThrow({ where: { saleId: newId, gstPaid: { gt: 0 } } })
    const receipt = await loadPaymentForReceipt(moved.id, newId)
    expect([receipt!.id, receipt!.saleId]).toEqual([moved.movedFromId, s.sale.id])
    expect(await loadPaymentForReceipt(moved.id, s.sale.id)).toBeNull() // a buyer sees only the payments of their own sale
  })

  it('gives back what a cheaper unit has no room for', async () => {
    const s = await soldAndPaid()
    await s.pay(s.booking.id, 'GST', 20_000, 0)
    const months = await receivedByMonth(s.project.id)
    const before = await totals(s, s.sale.id)
    const res = await move(s, s.admin, s.sale.id, s.units[1].id, 200_000) // GST of 10,000
    expect(res.status).toBe(201)
    const closure = await s.prisma.saleClosure.findFirstOrThrow()
    expect(closure).toMatchObject({ refundPrincipal: 54_000.55, refundGst: 15_000 }) // 2,50,000.55 and TDS of 4,000, for 2,00,000
    const after = await totals(s, res.body.data.saleId)
    expect(after).toEqual({ principal: before.principal - paise(54_000.55), gst: before.gst - paise(15_000), tds: before.tds }) // the tax credit moves whole
    expect(await receivedByMonth(s.project.id)).toEqual(months)

    const { recordRefund } = await import('@/lib/payments/refund')
    const pay = (kind: 'PRINCIPAL' | 'GST', amount: number) => recordRefund(s.sale.id, { kind, amount, date: day(0), mode: 'NEFT', bankName: 'HDFC Bank', referenceNumber: 'X1' }, s.admin.id)
    await expect(pay('PRINCIPAL', 54_000.56)).rejects.toThrow(/more than/)
    await pay('PRINCIPAL', 54_000.55)
    await pay('GST', 15_000)
    const ledger = await ledgerOf(s.sale.id)
    expect([addsUp(ledger), ledger.summary.closingBalance]).toEqual([true, 0])
    expect((await s.prisma.sale.findUniqueOrThrow({ where: { id: res.body.data.saleId } })).status).toBe('ALL_PAID')
  })

  it('moves any mix of payments to the paisa', async () => {
    for (const [i, price] of [312_345.67, 777_777.77, 2_345_678.9].entries()) {
      await resetDb()
      const s = await soldAndPaid()
      for (const [kind, amount] of [['PRINCIPAL', 33_333.33], ['GST', 1_111.11], ['PRINCIPAL', 0.07], ['GST', 12_345.67 + i], ['PRINCIPAL', 91_919.19]] as const) await s.pay(s.booking.id, kind, amount, -i)
      const [before, months] = [await totals(s, s.sale.id), await receivedByMonth(s.project.id)]
      const rows = plan2(price)
      const res = await move(s, s.admin, s.sale.id, s.units[1].id, price, { gstAmount: rows.reduce((t, r) => t + paise(r.gstAmount), 0) / 100, paymentSchedules: rows })
      expect(res.status).toBe(201)
      const [after, closure] = [await totals(s, res.body.data.saleId), await s.prisma.saleClosure.findFirstOrThrow()]
      expect(after).toEqual({ principal: before.principal - paise(closure.refundPrincipal), gst: before.gst - paise(closure.refundGst), tds: before.tds })
      expect(await receivedByMonth(s.project.id)).toEqual(months)
      for (const d of await s.prisma.paymentSchedule.findMany({ where: { saleId: res.body.data.saleId }, include: { payments: true } })) {
        const [principal, gst] = [d.payments.reduce((t, p) => t + paise(p.amount), 0), d.payments.reduce((t, p) => t + paise(p.gstPaid), 0)]
        expect(principal <= paise(d.principalAmount) && gst <= paise(d.gstAmount)).toBe(true)
        if (principal === paise(d.principalAmount) && gst === paise(d.gstAmount) && principal > 0) expect(d.status).toBe('PAID')
      }
    }
  })

  it('changes nothing at all when something goes wrong', async () => {
    const s = await soldAndPaid()
    const { createSale } = await import('@/lib/sales/create-sale')
    await createSale(SaleCreateSchema.parse({ projectId: s.project.id, ...form(s.units[2].id, 1_000_000, { carParkingCount: 1, parkingSlotIds: [s.slots[1].id] }) }), s.admin.id)
    const everything = async () => JSON.stringify([
      await s.prisma.sale.findMany({ orderBy: { id: 'asc' } }), await s.prisma.unit.findMany({ orderBy: { id: 'asc' } }), await s.prisma.parkingSlot.findMany({ orderBy: { id: 'asc' } }),
      await s.prisma.payment.findMany({ orderBy: { id: 'asc' } }), await s.prisma.saleClosure.findMany(), await s.prisma.communicationLog.findMany({ orderBy: { id: 'asc' } }), await s.prisma.auditLog.count(),
    ])
    const before = await everything()
    const tries = [
      await move(s, s.admin, s.sale.id, s.units[1].id, 1_600_000, { carParkingCount: 1, parkingSlotIds: [s.slots[1].id] }), // the parking belongs to someone else: found out after the old sale was closed
      await move(s, s.admin, s.sale.id, s.units[2].id, 1_600_000), // sold already
      await move(s, s.admin, s.sale.id, s.units[0].id, 1_600_000), // the same unit
      await move(s, s.sales, s.sale.id, s.units[1].id, 1_600_000), // not theirs to do
    ]
    expect(tries.map((r) => r.status)).toEqual([409, 409, 400, 403])
    expect(await everything()).toBe(before)
  })

  it('takes a bounced payment back on both sales, also after a second switch', async () => {
    const s = await soldAndPaid()
    const second = (await move(s, s.admin, s.sale.id, s.units[1].id, 1_600_000)).body.data.saleId as string
    const third = (await move(s, s.admin, second, s.units[3].id, 1_700_000)).body.data.saleId as string
    const months = await receivedByMonth(s.project.id)
    expect(Object.values(months).flat().reduce((a, b) => a + b, 0)).toBe(paise(CASH)) // counted once, not three times

    const { reversePayment } = await import('@/lib/payments/reverse-payment')
    const bounced = await s.prisma.payment.findFirstOrThrow({ where: { saleId: third, referenceNumber: 'UTR70' } })
    await reversePayment({ paymentId: bounced.id, reason: 'Cheque bounced' }, s.boss.id)
    expect(await s.prisma.payment.count({ where: { referenceNumber: 'UTR70', deletedAt: null } })).toBe(0)
    expect(Object.values(await receivedByMonth(s.project.id)).flat().reduce((a, b) => a + b, 0)).toBe(paise(CASH - 100_000))
    for (const id of [s.sale.id, second, third]) expect(addsUp(await ledgerOf(id))).toBe(true)
    await expect(reversePayment({ paymentId: (await s.prisma.payment.findFirstOrThrow({ where: { saleId: second, deletedAt: null } })).id, reason: 'Wrong sale' }, s.boss.id)).rejects.toThrow(/cancelled/)
  })

  it('does not take a payment back once part of the money goes to the buyer', async () => {
    const s = await soldAndPaid()
    const newId = (await move(s, s.admin, s.sale.id, s.units[1].id, 200_000)).body.data.saleId as string
    const { reversePayment } = await import('@/lib/payments/reverse-payment')
    const one = await s.prisma.payment.findFirstOrThrow({ where: { saleId: newId, mode: 'NEFT' } })
    await expect(reversePayment({ paymentId: one.id, reason: 'Cheque bounced' }, s.boss.id)).rejects.toThrow(/agreed to go back to the buyer/)
    expect(await s.prisma.payment.count({ where: { deletedAt: { not: null } } })).toBe(0)
  })

  it('moves a tenant along, and the new sale cannot be deleted, only cancelled', async () => {
    const s = await soldAndPaid()
    const tenant = await s.prisma.tenant.create({ data: { projectId: s.project.id, name: 'Old Tenant', oldFlatNumber: '3', oldAreaSqft: 400 } })
    await s.prisma.sale.update({ where: { id: s.sale.id }, data: { tenantId: tenant.id, saleType: 'REDEVELOPMENT' } })
    const newId = (await move(s, s.admin, s.sale.id, s.units[1].id, 1_600_000, { saleType: 'REDEVELOPMENT' })).body.data.saleId as string
    expect(await s.prisma.sale.findMany({ where: { tenantId: tenant.id }, select: { id: true } })).toEqual([{ id: newId }])

    const { softDelete } = await import('@/lib/soft-delete')
    await expect(softDelete.sale(newId, { userId: s.boss.id })).rejects.toThrow(/Cancel it instead/)
    const { cancelSale } = await import('@/lib/sales/close-sale')
    const months = await receivedByMonth(s.project.id)
    await cancelSale(newId, { date: day(0), reason: 'CHANGED_MIND', refundPrincipal: 250_000.55, refundGst: 5_000 }, s.admin.id)
    expect(await receivedByMonth(s.project.id)).toEqual(months)
    expect((await ledgerOf(newId)).summary).toMatchObject({ closingBalance: -CASH, closing: { kept: 0, left: CASH } })
    expect(await s.prisma.sale.count({ where: { tenantId: tenant.id } })).toBe(0)
  })
})

/** The plan of `form`, with each amount rounded to the paisa and the rest on the last demand. */
function plan2(price: number) {
  const round = (n: number) => Math.round(n * 100) / 100
  const [a, b] = [round(price * 0.1), round(price * 0.4)]
  return [['Booking', a], ['Plinth', b], ['Possession', round(price - a - b)]].map(([description, principalAmount]) => ({ description, principalAmount, gstAmount: round(Number(principalAmount) / 20), isBooking: description === 'Booking' }))
}
