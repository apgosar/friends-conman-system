import { describe, expect, it } from 'vitest'
import { buildSaleLedger } from '@/lib/ledger'
import { interestPolicyOf, standingOfSchedule } from '@/lib/interest'
import { STAMP_DUTY_LABEL } from '@/lib/payment-plans'
import { dueInWords, type HomeScheduleInput, portalHomeSummary, stageAmounts } from '@/lib/portal/home-summary'

const asOf = new Date('2026-12-24T06:00:00Z')
const day = (n: number) => new Date(asOf.getTime() + n * 86_400_000)
const pay = (amount: number, gstPaid = 0) => ({ amount, gstPaid })
let id = 0
const stage = (p: Partial<HomeScheduleInput>): HomeScheduleInput => ({
  id: `s${id++}`, description: 'Slab', status: 'UPCOMING', principalAmount: 100000, gstAmount: 5000, interestAmount: 0,
  dueDate: null, demandGeneratedDate: null, autoRaise: false, raiseOn: null, payments: [], ...p,
})
const addsUp = (s: ReturnType<typeof portalHomeSummary>) => {
  expect(s.price.paid + s.price.dueNow + s.price.later).toBe(s.price.total)
  expect(s.payNow.stages + s.payNow.interest).toBe(s.payNow.rupees)
  expect(s.price.dueNow).toBe(s.payNow.stages)
  expect(s.due.reduce((a, d) => a + d.amount, 0)).toBe(s.payNow.rupees)
  const { PRINCIPAL, GST } = s.payNow.byKind
  expect(PRINCIPAL.rupees + GST.rupees).toBe(s.payNow.rupees)
  expect(Math.round((PRINCIPAL.exact + GST.exact) * 100)).toBe(Math.round(s.payNow.exact * 100))
  expect(s.price.dueNow - GST.rupees).toBeGreaterThanOrEqual(0)
  if (s.price.total > 0) expect(s.price.paidPercent + s.price.dueNowPercent + s.price.laterPercent).toBe(100)
  for (const n of Object.values(s.price)) expect(n).toBeGreaterThanOrEqual(0)
}

describe('portalHomeSummary', () => {
  it('splits the price into paid, due now and later, and says when the next payment is due', () => {
    const s = portalHomeSummary([
      stage({ description: 'Booking', status: 'PAID', payments: [pay(100000, 5000)] }),
      stage({ description: '1st Slab', status: 'PARTIALLY_PAID', dueDate: day(3), payments: [pay(40000)] }),
      stage({ description: '2nd Slab' }),
    ], asOf)
    addsUp(s)
    expect(s.situation).toBe('DUE')
    expect(s.price).toMatchObject({ total: 315000, paid: 145000, dueNow: 65000, later: 105000 })
    expect(s.due).toHaveLength(1)
    expect(dueInWords(s.due[0])).toBe('Due in 3 days')
    expect(s.next).toEqual({ description: '2nd Slab', amount: 105000, on: null })
  })

  it('money paid in advance for a later stage never hides an amount that is due', () => {
    const s = portalHomeSummary([
      stage({ description: '1st Slab', status: 'DUE', dueDate: day(1) }),
      stage({ description: '2nd Slab', payments: [pay(100000, 5000)] }),
      stage({ description: '3rd Slab', payments: [pay(50000)] }),
    ], asOf)
    addsUp(s)
    expect(s.payNow.exact).toBe(105000)
    expect(s.paidInAdvance).toBe(155000)
    expect(s.price).toMatchObject({ paid: 155000, dueNow: 105000, later: 55000 })
    expect(s.next).toMatchObject({ description: '3rd Slab', amount: 55000 }) // the 2nd is paid already
  })

  it('puts the latest stage first and keeps late interest out of the price', () => {
    const s = portalHomeSummary([
      stage({ description: 'Plinth', status: 'DUE', dueDate: day(5) }),
      stage({ description: '1st Slab', status: 'OVERDUE_15', dueDate: day(-12), interestAmount: 1234.56 }),
      stage({ description: '2nd Slab', status: 'OVERDUE_7', dueDate: day(-1) }),
    ], asOf)
    addsUp(s)
    expect(s.situation).toBe('OVERDUE')
    expect(s.due.map((d) => d.description)).toEqual(['1st Slab', '2nd Slab', 'Plinth'])
    expect(s.due.map(dueInWords)).toEqual(['12 days late', '1 day late', 'Due in 5 days'])
    expect(s.payNow).toEqual({ exact: 316234.56, rupees: 316235, stages: 315000, interest: 1235, byKind: { PRINCIPAL: { exact: 301234.56, rupees: 301235 }, GST: { exact: 15000, rupees: 15000 } } })
    expect(s.price.total).toBe(315000)
  })

  it('a stage that is paid except for its late interest comes last and says so', () => {
    const s = portalHomeSummary([
      stage({ description: 'Booking', status: 'PAID', dueDate: day(-200), interestAmount: 900, payments: [pay(100000, 5000)] }),
      stage({ description: '1st Slab', status: 'DUE', dueDate: day(2) }),
    ], asOf)
    addsUp(s)
    expect(s.due.map((d) => [d.description, dueInWords(d)])).toEqual([['1st Slab', 'Due in 2 days'], ['Booking', 'Late interest']])
    expect(s.payNow).toMatchObject({ rupees: 105900, stages: 105000, interest: 900 })
  })

  it('adds up in whole rupees whatever the paise', () => {
    for (let k = 0; k < 200; k++) {
      const paise = (n: number) => ((k * 37 + n * 13) % 100) / 100
      addsUp(portalHomeSummary([
        stage({ status: 'PAID', principalAmount: 1000 + paise(1), gstAmount: paise(2), payments: [pay(1000 + paise(1), paise(2))] }),
        stage({ status: 'DUE', principalAmount: 500 + paise(3), gstAmount: paise(4), interestAmount: paise(5) }),
        stage({ status: 'OVERDUE_7', dueDate: day(-2), principalAmount: paise(6) + 0.01, gstAmount: paise(7) }),
        stage({ principalAmount: paise(8), gstAmount: paise(9) }),
      ], asOf))
    }
  })

  it('nothing to pay now, everything paid, and a booking without a price', () => {
    const paid = stage({ status: 'PAID', payments: [pay(100000, 5000)] })
    const clear = portalHomeSummary([paid, stage({ description: 'Plinth', autoRaise: true, raiseOn: day(20) })], asOf)
    addsUp(clear)
    expect(clear.situation).toBe('CLEAR')
    expect(clear.next?.on).toBe(day(20).toISOString())
    const all = portalHomeSummary([paid], asOf)
    expect(all).toMatchObject({ situation: 'ALL_PAID', next: null, due: [] })
    expect(all.price.paidPercent).toBe(100)
    expect(portalHomeSummary([], asOf).situation).toBe('NONE')
    expect(portalHomeSummary([stage({ principalAmount: 0, gstAmount: 0 })], asOf).situation).toBe('NONE')
  })

  it('keeps stamp duty and registration out of the price and out of what is due', () => {
    const stamp = (status: string) => stage({ description: STAMP_DUTY_LABEL, status, principalAmount: 60000, gstAmount: 0 })
    const s = portalHomeSummary([stage({}), stamp('UPCOMING')], asOf)
    expect(s.price.total).toBe(105000)
    expect(s.offline).toEqual({ amount: 60000, paid: false })
    expect(portalHomeSummary([stage({}), stamp('PAID')], asOf).offline).toEqual({ amount: 60000, paid: true })
    expect(portalHomeSummary([stamp('DUE')], asOf).payNow.exact).toBe(0)
  })

  it('counts a part of the agreed price that no stage carries as still to pay, and never says all paid too early', () => {
    const paid = stage({ status: 'PAID', payments: [pay(100000, 5000)] })
    const s = portalHomeSummary([paid], asOf, 315000)
    addsUp(s)
    expect(s.situation).toBe('CLEAR')
    expect(s.price).toMatchObject({ total: 315000, paid: 105000, later: 210000 })
    expect(s.notInStages).toBe(210000)
    expect(s.next).toBeNull()
    // Parking is on top of the agreement value: it does not fill the gap, and it is part of the total
    const parking = portalHomeSummary([paid, stage({ description: 'Car Parking', principalAmount: 50000, gstAmount: 0 })], asOf, 315000)
    addsUp(parking)
    expect(parking).toMatchObject({ notInStages: 210000, price: { total: 365000 } })
    // A stage that only has parking in its name is a stage of the price
    expect(portalHomeSummary([stage({ description: 'On Podium Parking Slab' })], asOf, 105000).notInStages).toBe(0)
    // No stages at all, and amounts that miss by rounding only
    expect(portalHomeSummary([], asOf, 315000)).toMatchObject({ situation: 'CLEAR', price: { total: 315000, later: 315000 } })
    expect(portalHomeSummary([paid], asOf, 105003)).toMatchObject({ situation: 'ALL_PAID', notInStages: 0, price: { total: 105000 } })
  })

  it('splits what is due into principal, with its late interest, and GST: they go into different accounts', () => {
    const s = portalHomeSummary([
      stage({ status: 'OVERDUE_15', dueDate: day(-12), interestAmount: 1234.56, payments: [pay(40000)] }),
      stage({ status: 'DUE', dueDate: day(3), payments: [pay(100000)] }), // only its GST is left
      stage({ payments: [] }), // not asked for yet: in neither
    ], asOf)
    addsUp(s)
    expect(s.payNow.byKind.PRINCIPAL.exact).toBe(61234.56)
    expect(s.payNow.byKind.GST.exact).toBe(10000)
    const one = stageAmounts(stage({ status: 'OVERDUE_15', dueDate: day(-12), interestAmount: 1234.56, payments: [pay(40000)] }))
    expect(one).toMatchObject({ principal: 60000, gst: 5000, interest: 1234.56, toPay: 66234.56 })
    expect(stageAmounts(stage({}))).toMatchObject({ principal: 0, gst: 0, interest: 0, toPay: 0 })
  })

  it('a reversed payment does not count', () => {
    const s = stage({ status: 'DUE', payments: [{ ...pay(100000, 5000), deletedAt: asOf }] })
    expect(stageAmounts(s)).toEqual({ price: 105000, paid: 0, unpaid: 105000, principal: 100000, gst: 5000, interest: 0, toPay: 105000 })
  })

  it('agrees with the statement of account: pay now less the advance is the closing balance', () => {
    const project = { interestEnabled: true, interestRatePercent: 12, interestGraceDays: 7, interestDefaultOrder: 'INTEREST_FIRST', interestOnDemand: 'WHEN_ACCRUED' }
    const receipt = (n: number, amount: number, gstPaid: number) => ({ id: `p${n}`, amount, gstPaid, interestPaid: 0, mode: n === 2 ? 'TDS' : 'NEFT', receiptNumber: `R${n}`, paymentDate: day(-50) })
    const base = { autoRaise: false, raiseOn: null, interestWaivers: [] }
    const rows = [
      { ...base, id: 'a', description: 'Booking', status: 'PAID', principalAmount: 200000, gstAmount: 10000, dueDate: day(-60), demandGeneratedDate: day(-75), payments: [receipt(1, 198000, 10000), receipt(2, 2000, 0)] },
      { ...base, id: 'b', description: 'Plinth', status: 'OVERDUE_30PLUS', principalAmount: 300000, gstAmount: 15000, dueDate: day(-40), demandGeneratedDate: day(-54), payments: [receipt(3, 100000, 0)] },
      { ...base, id: 'c', description: '1st Slab', status: 'UPCOMING', principalAmount: 300000, gstAmount: 15000, dueDate: null, demandGeneratedDate: null, payments: [receipt(4, 50000, 0)] },
      { ...base, id: 'd', description: STAMP_DUTY_LABEL, status: 'PAID', principalAmount: 48000, gstAmount: 0, dueDate: null, demandGeneratedDate: day(-70), payments: [] },
    ]
    const ledger = buildSaleLedger({ bookingDate: day(-75), agreementDate: day(-70), agreementValue: 800000, gstAmount: 40000, project, paymentSchedules: rows }, asOf)
    const home = portalHomeSummary(rows.map((r) => ({ ...r, interestAmount: standingOfSchedule(r, interestPolicyOf(project), asOf).outstanding })), asOf)
    addsUp(home)
    expect(home.payNow.interest).toBeGreaterThan(0)
    expect(home.payNow.exact - home.paidInAdvance).toBeCloseTo(ledger.summary.closingBalance, 2)
  })
})
