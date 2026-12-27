import { describe, expect, it } from 'vitest'
import { demandsOfClosedSale, paidOnSale, refundStanding, shareOfPrice, shownSaleStatus } from '@/lib/sales/closing'
import { previewSwitch, type PlannedDemand } from '@/lib/sales/switch-preview'
import { closingCards } from '@/lib/ledger'
import { SALE_STATUS, SCHEDULE_STATUS } from '@/lib/status'

const demand = (description: string, principalAmount: number, gstAmount = 0, dueNow = false): PlannedDemand => ({ description, principalAmount, gstAmount, dueNow })
const NEW_UNIT = [demand('Booking', 200_000, 10_000, true), demand('Plinth', 800_000, 40_000), demand('First Slab', 600_000, 30_000, true), demand('Stamp Duty & Registration', 150_000)]
const paid = (principal: number, gst = 0, tds = 0) => ({ principal, gst, tds, total: principal + gst })

describe('a closed sale on the screens', () => {
  it('says Switched or Cancelled, though both are stored as cancelled', () => {
    expect(shownSaleStatus({ status: 'CANCELLED', closure: { kind: 'SWITCHED' } })).toBe('SWITCHED')
    expect(shownSaleStatus({ status: 'CANCELLED', closure: { kind: 'CANCELLED' } })).toBe('CANCELLED')
    expect(shownSaleStatus({ status: 'IN_PROGRESS', closure: null })).toBe('IN_PROGRESS')
    expect(SALE_STATUS.SWITCHED.label).toBe('Switched')
  })

  it('shows no demand as due or late, and leaves the paid ones paid', () => {
    expect(demandsOfClosedSale([{ status: 'PAID' }, { status: 'OVERDUE_30PLUS' }, { status: 'UPCOMING' }]).map((d) => SCHEDULE_STATUS[d.status].label)).toEqual(['Paid', 'Stopped', 'Stopped'])
  })

  it('counts late interest with the principal, leaves out reversed payments, and keeps TDS apart', () => {
    expect(paidOnSale([
      { amount: 100.1, interestPaid: 0.2, mode: 'NEFT' }, { amount: 0, gstPaid: 50, mode: 'NEFT' }, { amount: 7, mode: 'TDS' }, { amount: 999, mode: 'NEFT', deletedAt: new Date() },
    ])).toEqual({ principal: 100.3, gst: 50, tds: 7, total: 150.3 })
  })

  it('knows what is left to refund when refunds are paid in parts, and forgets a reversed one', () => {
    const standing = refundStanding({ refundPrincipal: 900, refundGst: 50 }, [{ kind: 'PRINCIPAL', amount: 300 }, { kind: 'PRINCIPAL', amount: 600, deletedAt: new Date() }, { kind: 'GST', amount: 50 }])
    expect(standing).toMatchObject({ agreed: 950, paid: 350, left: 600 })
    expect(standing.lines.map((l) => l.left)).toEqual([600, 0])
  })

  it('says what share of the price is kept', () => {
    expect(shareOfPrice(100_000, 12_500_000)).toBe('0.8% of the price')
    expect(shareOfPrice(5, 0)).toBe('')
  })

  it('heads the ledger with where the money went', () => {
    const base = { closedOn: new Date('2026-12-26'), received: 100, tds: 5, refunded: 20 }
    expect(closingCards({ ...base, kind: 'CANCELLED', kept: 30, moved: 0, left: 50 }).map((c) => [c.label, c.amount, c.owed]))
      .toEqual([['Total Received', 100, false], ['Not Refunded', 30, false], ['Refunded', 20, false], ['Still to Refund', 50, true]])
    expect(closingCards({ ...base, kind: 'SWITCHED', kept: 0, moved: 85, left: 0 }).map((c) => [c.label, c.amount, c.owed]))
      .toEqual([['Total Received', 100, false], ['Moved to the New Unit', 85, false], ['Refunded', 20, false], ['Still to Refund', 0, false]])
  })
})

describe('what a switch does to the money, before it is confirmed', () => {
  it('fills the demands that are due before the ones still to come', () => {
    // 2,00,000 for the booking, then the First Slab, which is due; the plinth is not asked for yet
    expect(previewSwitch(NEW_UNIT, paid(500_000, 10_000))).toEqual({
      moving: 510_000, tds: 0, refundPrincipal: 0, refundGst: 0, toPay: 1_680_000 - 510_000, dueNow: 300_000 + 30_000, next: { description: 'First Slab', amount: 330_000 },
    })
  })

  it('refunds what the new price has no room for, and never puts anything on stamp duty', () => {
    expect(previewSwitch(NEW_UNIT, paid(1_700_000.55, 90_000))).toEqual({
      moving: 1_680_000, tds: 0, refundPrincipal: 100_000.55, refundGst: 10_000, toPay: 0, dueNow: 0, next: null,
    })
  })

  it('takes the tax credit along first, because it cannot be paid back', () => {
    expect(previewSwitch([demand('Booking', 1_000, 0, true)], paid(900, 0, 300))).toMatchObject({ moving: 700, tds: 300, refundPrincipal: 200, toPay: 0 })
  })

  it('asks for everything when nothing was paid', () => {
    expect(previewSwitch(NEW_UNIT, paid(0))).toMatchObject({ moving: 0, dueNow: 840_000, toPay: 1_680_000, next: { description: 'Booking', amount: 210_000 } })
  })
})
