import { describe, it, expect } from 'vitest'
import { agreementSchedule, type AgreementPlan } from '@/lib/documents/agreement-schedule'
import { sumRupees } from '@/lib/money'

type Stage = [name: string, percent: number, done?: boolean]
const plan = (bookingPercent: number, stages: Stage[]): AgreementPlan => ({
  bookingPercent,
  items: stages.map(([name, percentOfAV, done]) => ({ milestoneId: name, percentOfAV, milestone: { name, status: done ? 'COMPLETED' : 'UPCOMING' } })),
})
const demand = (description: string, principalAmount: number, over: Record<string, unknown> = {}) =>
  ({ milestoneId: description, description, principalAmount, gstAmount: principalAmount * 0.05, autoRaise: false, raiseOn: null, ...over })
const booking = (amount: number) => demand('Booking', amount, { milestoneId: null })
const show = (rows: { description: string; principalAmount: number }[]) => rows.map((r) => [r.description, r.principalAmount])

// 10 / 35 / 10 / 10 / 5 / 30, built up to the 10th slab
const alhena = plan(10, [['Plinth', 35, true], ['Commercial', 10, true], ['7th Slab', 10, true], ['10th Slab', 5, true], ['Possession', 30]])
const AV = 10_000_000

describe('the payment schedule of a sale agreement', () => {
  it('lists every stage of the plan although the sale has the completed ones as one demand', () => {
    const sale = { agreementValue: AV, paymentSchedules: [booking(1_000_000), demand('10th Slab', 6_000_000), demand('Possession', 3_000_000)] }
    expect(show(agreementSchedule(sale, [alhena]))).toEqual([
      ['Booking', 1_000_000], ['Plinth', 3_500_000], ['Commercial', 1_000_000], ['7th Slab', 1_000_000], ['10th Slab', 500_000], ['Possession', 3_000_000],
    ])
  })
  it('shows the booking of the sale, and makes up the difference on the next stage', () => {
    const low = agreementSchedule({ agreementValue: AV, paymentSchedules: [booking(500_000), demand('10th Slab', 6_500_000), demand('Possession', 3_000_000)] }, [alhena])
    expect(show(low).slice(0, 3)).toEqual([['Booking', 500_000], ['Plinth', 4_000_000], ['Commercial', 1_000_000]])
    const high = agreementSchedule({ agreementValue: AV, paymentSchedules: [booking(2_000_000), demand('10th Slab', 5_000_000), demand('Possession', 3_000_000)] }, [alhena])
    expect(show(high).slice(0, 3)).toEqual([['Booking', 2_000_000], ['Plinth', 2_500_000], ['Commercial', 1_000_000]])
  })
  it('leaves out a stage the booking has already covered', () => {
    const sale = { agreementValue: AV, paymentSchedules: [booking(5_000_000), demand('10th Slab', 2_000_000), demand('Possession', 3_000_000)] }
    expect(show(agreementSchedule(sale, [alhena]))).toEqual([['Booking', 5_000_000], ['Commercial', 500_000], ['7th Slab', 1_000_000], ['10th Slab', 500_000], ['Possession', 3_000_000]])
    const all = { agreementValue: AV, paymentSchedules: [booking(8_000_000), demand('Possession', 2_000_000)] }
    expect(show(agreementSchedule(all, [alhena]))).toEqual([['Booking', 8_000_000], ['Possession', 2_000_000]])
  })
  it('adds up to the demands of the sale to the paisa, with an odd price and GST', () => {
    const price = 12_345_679
    const merged = Math.round(price * 0.7) - 1_111_111
    const paymentSchedules = [demand('Booking', 1_111_111, { milestoneId: null, gstAmount: 55_555.55 }), demand('10th Slab', merged, { gstAmount: 376_543.22 }), demand('Possession', price - 1_111_111 - merged, { gstAmount: 185_185.18 })]
    const rows = agreementSchedule({ agreementValue: price, paymentSchedules }, [alhena])
    expect(rows).toHaveLength(6)
    expect(sumRupees(rows.map((r) => r.principalAmount))).toBe(price)
    expect(sumRupees(rows.map((r) => r.gstAmount))).toBe(sumRupees(paymentSchedules.map((d) => d.gstAmount as number)))
  })
  it('uses the plan the sale fits: the default when it fits, else the other one', () => {
    const other = plan(20, [['Plinth', 30, true], ['10th Slab', 20, true], ['Possession', 30]])
    const byOther = { agreementValue: AV, paymentSchedules: [booking(2_000_000), demand('10th Slab', 4_000_000), demand('Possession', 4_000_000)] }
    const fits = plan(20, [['Plinth', 25, true], ['10th Slab', 15, true], ['Possession', 40]])
    expect(show(agreementSchedule(byOther, [alhena, other, fits]))).toEqual([['Booking', 2_000_000], ['Plinth', 2_500_000], ['10th Slab', 1_500_000], ['Possession', 4_000_000]])
  })
  it('is not misled by a shorter default plan with the same last stages', () => {
    const shorter = plan(10, [['10th Slab', 20, true], ['Possession', 70]])
    const sale = { agreementValue: AV, paymentSchedules: [booking(1_000_000), demand('10th Slab', 6_000_000), demand('Possession', 3_000_000)] }
    expect(agreementSchedule(sale, [shorter, alhena]).map((r) => r.description)).toEqual(['Booking', 'Plinth', 'Commercial', '7th Slab', '10th Slab', 'Possession'])
  })
  it('still lists the merged stages when a later stage of the plan was changed after the sale', () => {
    const later = plan(10, [['Plinth', 35, true], ['Commercial', 10, true], ['7th Slab', 10, true], ['10th Slab', 5, true], ['Roof', 10], ['Possession', 20]])
    const sale = { agreementValue: AV, paymentSchedules: [booking(1_000_000), demand('10th Slab', 6_000_000), demand('Possession', 3_000_000)] }
    expect(show(agreementSchedule(sale, [later]))).toEqual([['Booking', 1_000_000], ['Plinth', 3_500_000], ['Commercial', 1_000_000], ['7th Slab', 1_000_000], ['10th Slab', 500_000], ['Possession', 3_000_000]])
  })
  it('keeps the demands of the sale when no plan fits, never an amount that will not be asked for', () => {
    const changed = plan(10, [['Plinth', 20, true], ['10th Slab', 20, true], ['Possession', 50]])
    const paymentSchedules = [booking(1_000_000), demand('10th Slab', 6_000_000), demand('Possession', 3_000_000)]
    const saved = [['Booking', 1_000_000], ['10th Slab', 6_000_000], ['Possession', 3_000_000]]
    expect(show(agreementSchedule({ agreementValue: AV, paymentSchedules }, [changed]))).toEqual(saved)
    expect(show(agreementSchedule({ agreementValue: AV, paymentSchedules }, []))).toEqual(saved)
  })
  it('does not add a stage that is still to come: such a sale was made with a shorter plan', () => {
    const longer = plan(10, [['Plinth', 40], ['Possession', 50]])
    const sale = { agreementValue: AV, paymentSchedules: [booking(1_000_000), demand('Possession', 9_000_000)] }
    expect(show(agreementSchedule(sale, [longer]))).toEqual([['Booking', 1_000_000], ['Possession', 9_000_000]])
  })
  it('shows a date-based sale with its own instalments and dates', () => {
    const on = new Date('2027-09-01T00:00:00Z')
    const rows = agreementSchedule({ agreementValue: AV, paymentSchedules: [booking(1_000_000), demand('First', 9_000_000, { milestoneId: null, autoRaise: true, raiseOn: on })] }, [alhena])
    expect(rows[1]).toMatchObject({ description: 'First', principalAmount: 9_000_000, autoRaise: true, raiseOn: on })
  })
  it('keeps the charges, after the stages, even one that is demanded with a milestone', () => {
    const paymentSchedules = [booking(1_000_000), demand('10th Slab', 6_000_000), demand('Possession', 3_000_000), demand('Stamp Duty and Registration', 630_000, { milestoneId: null }), demand('Other Charges', 90_000, { milestoneId: 'Possession' })]
    expect(show(agreementSchedule({ agreementValue: AV, paymentSchedules }, [alhena])).slice(5)).toEqual([['Possession', 3_000_000], ['Stamp Duty and Registration', 630_000], ['Other Charges', 90_000]])
  })
})
