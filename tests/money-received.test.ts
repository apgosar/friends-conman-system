import { describe, expect, it } from 'vitest'
import { byReceipt, receivedOf } from '@/lib/payments/received'

describe('money received', () => {
  it('is the principal, the GST and the interest together, so a GST receipt is never zero', () => {
    expect(receivedOf({ amount: 0, gstPaid: 75000, interestPaid: 0 })).toBe(75000)
    expect(receivedOf({ amount: 1500000.1, gstPaid: 0, interestPaid: 3452.2 })).toBe(1503452.3)
  })
  it('takes the empty sums of an aggregate that found nothing', () => {
    expect(receivedOf({ amount: null, gstPaid: null, interestPaid: null })).toBe(0)
  })
  it('counts a receipt spread over several demands once, with everything it brought in', () => {
    const row = (id: string, receiptNumber: string, amount: number, saleId = 's1') => ({ id, saleId, receiptNumber, amount, gstPaid: 0, interestPaid: 0 })
    const receipts = byReceipt([row('a', 'R-2', 100.1), row('b', 'R-1', 50), row('c', 'R-2', 200.2), row('d', '', 5), row('e', '', 6), row('f', 'R-1', 7, 's2')])
    expect(receipts.map((r) => [r.first.id, r.parts.length, r.total])).toEqual([['a', 2, 300.3], ['b', 1, 50], ['d', 1, 5], ['e', 1, 6], ['f', 1, 7]])
  })
})
