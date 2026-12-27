import { describe, it, expect } from 'vitest'
import { receiptsForAgreement } from '@/lib/payments/agreement-payments'
import { bookingDemandOf } from '@/lib/payment-plans'

const paid = (id: string, over: Record<string, unknown> = {}) => ({ id, amount: 0, gstPaid: 0, interestPaid: 0, mode: 'NEFT', bankName: 'HDFC Bank', paymentDate: '2026-12-10', receiptNumber: `R-${id}`, deletedAt: null, ...over })

describe('the payments an agreement would list', () => {
  it('are none for a new sale, whose reminder then shows', () => {
    expect(receiptsForAgreement([])).toEqual([])
    expect(receiptsForAgreement([{ payments: [] }, {}])).toEqual([])
  })
  it('are the money received, oldest first: no TDS credit and no reversed payment', () => {
    const list = receiptsForAgreement([
      { payments: [paid('b', { gstPaid: 50_000, paymentDate: '2026-12-12' }), paid('a', { amount: '1000000.00' })] },
      { payments: [paid('t', { amount: 10_000, mode: 'TDS' }), paid('x', { amount: 5_000, deletedAt: '2026-12-13' })] },
    ])
    expect(list.map((r) => [r.id, r.kind, r.mode, r.bank, r.amount])).toEqual([['a', 'Principal', 'NEFT', 'HDFC Bank', 1_000_000], ['b', 'GST', 'NEFT', 'HDFC Bank', 50_000]])
  })
  it('count a payment spread over two demands once', () => {
    const list = receiptsForAgreement([{ payments: [paid('a', { amount: 100, interestPaid: 5.5, receiptNumber: 'R-1' })] }, { payments: [paid('b', { amount: 50, receiptNumber: 'R-1' })] }])
    expect(list.map((r) => r.amount)).toEqual([155.5])
  })
})

describe('the booking demand of a sale', () => {
  it('is the one named so, else the first', () => {
    expect(bookingDemandOf([{ description: 'Plinth' }, { description: 'On booking' }])?.description).toBe('On booking')
    expect(bookingDemandOf([{ description: '1st Instalment' }, { description: '2nd Instalment' }])?.description).toBe('1st Instalment')
    expect(bookingDemandOf([])).toBeUndefined()
  })
})
