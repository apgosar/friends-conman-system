import { describe, expect, it } from 'vitest'
import { OTHER_CHARGES_LABEL } from '@/lib/other-charges'
import { STAMP_DUTY_LABEL } from '@/lib/payment-plans'
import { partOfSchedule, salePaymentSummary, salePrice, type SummaryScheduleInput } from '@/lib/sale-summary'

const pay = (amount: number, gstPaid = 0, mode = 'NEFT') => ({ amount, gstPaid, mode })
const lineOf = (s: ReturnType<typeof salePaymentSummary>, part: string) => s.lines.find((l) => l.part === part)
/** What the Payment Schedule's Total row and the Sale Details' Total add up to: every row, principal and GST. */
const scheduleTotal = (rows: SummaryScheduleInput[]) => rows.reduce((a, r) => a + Number(r.principalAmount) + Number(r.gstAmount ?? 0), 0)

describe('partOfSchedule', () => {
  it('puts each schedule row in its part of the sale', () => {
    expect(partOfSchedule('Booking')).toBe('PRICE')
    expect(partOfSchedule('Plinth Complete')).toBe('PRICE')
    expect(partOfSchedule(OTHER_CHARGES_LABEL)).toBe('OTHER')
    expect(partOfSchedule('Car Parking (2)')).toBe('PARKING')
    expect(partOfSchedule(STAMP_DUTY_LABEL)).toBe('OFFLINE')
  })
})

describe('salePaymentSummary', () => {
  it('adds up a completed sale to the same total as the schedule, with stamp duty counted as paid outside the app', () => {
    const rows: SummaryScheduleInput[] = [
      { description: 'Booking', status: 'PAID', principalAmount: 748000, gstAmount: 37400, payments: [pay(748000, 37400)] },
      { description: 'On Possession', status: 'PAID', principalAmount: 6732000, gstAmount: 336600, payments: [pay(6732000, 336600)] },
      { description: OTHER_CHARGES_LABEL, status: 'PAID', principalAmount: 100000, gstAmount: 18000, payments: [pay(100000, 18000)] },
      { description: 'Car Parking (1)', status: 'PAID', principalAmount: 300000, gstAmount: 0, payments: [pay(300000)] },
      { description: STAMP_DUTY_LABEL, status: 'PAID', principalAmount: 478800, gstAmount: 0, payments: [] },
    ]
    const s = salePaymentSummary(rows)

    expect(s.lines.map((l) => l.part)).toEqual(['PRICE', 'GST', 'OTHER', 'PARKING', 'OFFLINE'])
    expect(s.saleTotal).toBe(scheduleTotal(rows))
    expect(s.total.due).toBe(s.saleTotal)
    expect(s.total.paid).toBe(s.saleTotal)
    expect(s.total.outstanding).toBe(0)
    expect(s.notYetDue).toBe(0)
    expect(s.offlinePaid).toBe(478800)
    expect(s.paidPercent).toBe(100)
    expect(lineOf(s, 'GST')).toMatchObject({ due: 392000, paid: 392000, outstanding: 0 })
    expect(lineOf(s, 'OFFLINE')).toMatchObject({ due: 478800, paid: 478800, outstanding: 0 })
  })

  it('keeps demands not raised yet, and stamp duty before registration, in "not yet due"', () => {
    const rows: SummaryScheduleInput[] = [
      { description: 'Booking', status: 'PAID', principalAmount: 100000, gstAmount: 5000, payments: [pay(100000, 5000)] },
      { description: 'Plinth', status: 'PARTIALLY_PAID', principalAmount: 200000, gstAmount: 10000, payments: [pay(50000, 0)] },
      { description: 'On Possession', status: 'UPCOMING', principalAmount: 700000, gstAmount: 35000, payments: [] },
      { description: STAMP_DUTY_LABEL, status: 'UPCOMING', principalAmount: 60000, gstAmount: 0, payments: [] },
    ]
    const s = salePaymentSummary(rows)

    expect(s.total.due).toBe(315000)
    expect(s.total.paid).toBe(155000)
    expect(s.total.outstanding).toBe(160000)
    expect(s.notYetDue).toBe(795000)
    expect(s.saleTotal).toBe(scheduleTotal(rows))
    expect(s.offlinePaid).toBe(0)
    expect(lineOf(s, 'OFFLINE')).toMatchObject({ due: 0, paid: 0, outstanding: 0 })
    expect(s.paidPercent).toBe(49) // 155k of 315k
  })

  it('counts TDS as paid against the principal, and payments made before the demand, without going below nothing owed', () => {
    const rows: SummaryScheduleInput[] = [
      { description: 'Booking', status: 'PAID', principalAmount: 100000, gstAmount: 5000, payments: [pay(99000, 5000), pay(1000, 0, 'TDS')] },
      { description: 'Slab', status: 'UPCOMING', principalAmount: 100000, gstAmount: 5000, payments: [pay(20000, 1000)] },
    ]
    const s = salePaymentSummary(rows)

    expect(s.tdsAdjusted).toBe(1000)
    expect(lineOf(s, 'PRICE')).toMatchObject({ due: 100000, paid: 120000, outstanding: 0 })
    expect(s.total.outstanding).toBe(0)
    expect(s.saleTotal).toBe(scheduleTotal(rows))
  })

  it('says what a sale costs, with stamp duty and registration whether or not the plan has a row for them', () => {
    const sale = { agreementValue: '1000000.10', gstAmount: 50000.2, stampDuty: 60000, registrationCharges: 30000 }
    const rows = [{ description: 'Booking', principalAmount: 1000000.1, gstAmount: 50000.2 }, { description: OTHER_CHARGES_LABEL, principalAmount: 7000 }, { description: 'Car Parking', principalAmount: 5000, gstAmount: 250 }]
    const price = { price: 1000000.1, gst: 50000.2, other: 7000, parking: 5250, stampDuty: 60000, registration: 30000, total: 1152250.3 }
    expect(salePrice({ ...sale, paymentSchedules: rows })).toEqual(price)
    expect(salePrice({ ...sale, paymentSchedules: [...rows, { description: STAMP_DUTY_LABEL, principalAmount: 90000 }] })).toEqual(price)
    expect(salePrice({ agreementValue: 5, gstAmount: 0, stampDuty: null, paymentSchedules: [] }).total).toBe(5)
  })

  it('adds paise exactly', () => {
    const rows: SummaryScheduleInput[] = [
      { description: 'Booking', status: 'PAID', principalAmount: '0.10', gstAmount: '0.20', payments: [pay(0.1, 0.2)] },
      { description: 'Plinth', status: 'DUE', principalAmount: '0.20', gstAmount: '0.01', payments: [] },
    ]
    const s = salePaymentSummary(rows)
    expect(s.total.due).toBe(0.51)
    expect(s.total.outstanding).toBe(0.21)
  })
})
