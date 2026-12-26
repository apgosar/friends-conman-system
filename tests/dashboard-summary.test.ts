import { describe, expect, it } from 'vitest'
import {
  buildingOf, comingUp, countUnits, dateInMonth, lateSales, moneySummary, monthOf, needsFollowUp, nextStageMoney, queryFrom, quoteDaysLeft, quoteInWords,
  type ComingRow, type DemandRow, type ProjectRow, type UnitRow,
} from '@/lib/dashboard/summary'
import { dashboardAccess } from '@/lib/dashboard/load'
import { inProject } from '@/lib/dashboard/links'

const now = new Date('2026-12-26T06:00:00Z') // 11:30 in India
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000)

let n = 0
const demand = (over: Partial<DemandRow> = {}): DemandRow => ({
  id: `d${++n}`, saleId: 's1', projectId: 'p1', description: 'On Plinth', status: 'DUE', principalAmount: 1000, gstAmount: 50, interestAmount: 0,
  dueDate: daysAgo(-5), demandGeneratedDate: daysAgo(9), payments: [], ...over,
})
const coming = (over: Partial<ComingRow> = {}): ComingRow => ({ ...demand({ status: 'UPCOMING', dueDate: null, demandGeneratedDate: null }), milestoneId: 'm2', autoRaise: false, raiseOn: null, ...over })
const paid = (amount: number, on: Date, over: object = {}) => ({ projectId: 'p1', amount, gstPaid: 0, interestPaid: 0, paymentDate: on, ...over })

describe('to collect, and how late it is', () => {
  const demands = [
    demand(), demand({ dueDate: now }), // due today is not late
    demand({ dueDate: daysAgo(1), interestAmount: 10.25 }),
    demand({ dueDate: daysAgo(12), payments: [{ amount: 400, gstPaid: 50 }] }),
    demand({ dueDate: daysAgo(20), projectId: 'p2', saleId: 's2' }),
    demand({ dueDate: daysAgo(45), saleId: 's3' }),
    demand({ dueDate: daysAgo(45), status: 'PAID', payments: [{ amount: 1000, gstPaid: 50 }], interestAmount: 5 }), // settled
    demand({ dueDate: daysAgo(45), description: 'Stamp Duty and Registration' }), // paid outside the app
    demand({ status: 'UPCOMING', dueDate: null }),
  ]
  const m = moneySummary(demands, [], now)

  it('adds the groups up to the total, and the percentages to 100', () => {
    expect(m.aging.map((a) => [a.bucket, a.amount, a.count])).toEqual([['current', 2100, 2], ['1-7', 1060.25, 1], ['8-15', 600, 1], ['16-30', 1050, 1], ['30plus', 1050, 1]])
    expect(m.toCollect).toBe(5860.25)
    expect(m.late).toBe(3760.25)
    expect(m.interest).toBe(10.25)
    expect(m.aging.reduce((t, a) => t + a.percent, 0)).toBe(100)
  })
  it('gives each project its share of the same total', () => {
    expect(m.byProject.p1).toEqual({ toCollect: 4810.25, late: 2710.25, received: 0 })
    expect(m.byProject.p2).toEqual({ toCollect: 1050, late: 1050, received: 0 })
  })
  it('has one entry per sale for the people to call, the most money first', () => {
    expect(lateSales(demands, now)).toEqual([
      { saleId: 's1', amount: 1660.25, days: 12, demands: 2 }, { saleId: 's3', amount: 1050, days: 45, demands: 1 }, { saleId: 's2', amount: 1050, days: 20, demands: 1 },
    ])
  })
  it('is all zero, not a division by zero, when nothing is owed', () => {
    const none = moneySummary([], [], now)
    expect([none.toCollect, none.late, none.paidPercent]).toEqual([0, 0, null])
    expect(none.aging.every((a) => a.amount === 0 && a.percent === 0)).toBe(true)
    expect(none.months).toHaveLength(6)
  })
})

describe('received this month, against what fell due', () => {
  it('counts GST and interest, and only this month', () => {
    const m = moneySummary([], [paid(1000, daysAgo(2)), paid(0, daysAgo(3), { gstPaid: 50 }), paid(10, daysAgo(4), { interestPaid: 0.5 }), paid(99, daysAgo(40)), paid(7, daysAgo(400))], now)
    expect(m.receivedThisMonth).toBe(1060.5)
    expect(m.byProject.p1.received).toBe(1060.5)
    expect(m.months.map((x) => x.received)).toEqual([0, 0, 0, 0, 99, 1060.5])
  })
  it('does not let money for an older demand raise the share paid of this month', () => {
    const m = moneySummary([
      demand({ dueDate: daysAgo(10), payments: [{ amount: 210, gstPaid: 0 }] }),
      demand({ dueDate: daysAgo(10), status: 'PAID', payments: [{ amount: 1000, gstPaid: 50 }] }),
      demand({ dueDate: daysAgo(60), status: 'PAID', payments: [{ amount: 1000, gstPaid: 50 }] }),
    ], [paid(5000, daysAgo(1))], now)
    expect(m.fellDueThisMonth).toBe(2100)
    expect(m.paidPercent).toBe(60) // 210 + 1050 of 2100
    expect(m.months[3].fellDue).toBe(1050) // October
  })
  it('leaves out what falls due later this month, and never says 100% while a rupee is unpaid', () => {
    expect(moneySummary([demand({ dueDate: daysAgo(-3) })], [], now).paidPercent).toBeNull()
    expect(moneySummary([demand({ dueDate: daysAgo(3), principalAmount: 1_000_000, gstAmount: 0, payments: [{ amount: 999_999, gstPaid: 0 }] })], [], now).paidPercent).toBe(99)
  })
  it('changes month at midnight in India, not in London', () => {
    const newYearInIndia = new Date('2026-12-31T19:00:00Z')
    expect(monthOf(newYearInIndia)).toBe(monthOf(now) + 1)
    expect(dateInMonth(monthOf(now)).toISOString()).toBe('2026-12-15T00:00:00.000Z')
    expect(queryFrom(monthOf(now)) < new Date('2026-11-30T18:30:00Z')).toBe(true) // the query is wide enough for the first Indian hours
    const m = moneySummary([], [paid(5, newYearInIndia), paid(3, now)], new Date('2027-01-01T04:00:00Z'))
    expect(m.receivedThisMonth).toBe(5)
    expect(m.months[4].received).toBe(3)
  })
})

describe('units and buildings', () => {
  it('leaves common areas out, and says which sold ones have no sale or went to a tenant', () => {
    const unit = (status: string, over: Partial<UnitRow> = {}): UnitRow => ({ projectId: 'p1', status, statusManual: false, forTenant: false, ...over })
    expect(countUnits([unit('AVAILABLE'), unit('INQUIRY_RECEIVED'), unit('BOOKED'), unit('ALL_PAID', { statusManual: true }), unit('BOOKED', { forTenant: true }), unit('NOT_FOR_SALE')]))
      .toEqual({ total: 5, sold: 3, left: 2, byHand: 1, forTenants: 1 })
    expect(countUnits([])).toEqual({ total: 0, sold: 0, left: 0, byHand: 0, forTenants: 0 })
  })

  const project: ProjectRow = {
    id: 'p1', name: 'Sea View', expectedCompletion: null, milestoneOrderManual: true, paymentPlans: [],
    milestones: [{ id: 'm2', name: '1st Slab', status: 'UPCOMING', sequence: 2 }, { id: 'm1', name: 'Plinth', status: 'COMPLETED', sequence: 1 }, { id: 'm3', name: '2nd Slab', status: 'UPCOMING', sequence: 3 }],
  }
  it('says the stage reached and the next one, also for a project with nothing in it', () => {
    expect(buildingOf(project)).toMatchObject({ last: 'Plinth', next: '1st Slab', done: 1, stages: 3 })
    expect(buildingOf({ ...project, milestones: [] })).toMatchObject({ last: null, next: null, done: 0, stages: 0 })
  })
  it('adds up what the next stage lets the office ask for, less what was paid in advance', () => {
    const rows = [
      coming({ saleId: 'a' }), coming({ saleId: 'b', payments: [{ amount: 1000, gstPaid: 0 }] }), coming({ saleId: 'c', payments: [{ amount: 1000, gstPaid: 50 }] }),
      coming({ saleId: 'a', milestoneId: 'm3' }), coming({ saleId: 'a', milestoneId: null, description: 'Stamp Duty and Registration' }),
      coming({ saleId: 'd', milestoneId: null, autoRaise: true, raiseOn: daysAgo(-10) }), coming({ saleId: 'd', milestoneId: null, autoRaise: true, raiseOn: daysAgo(-60) }),
    ]
    expect(nextStageMoney([project], rows, now)).toEqual([{ projectId: 'p1', stage: '1st Slab', amount: 1100, buyers: 2, dated: 1050 }])
    expect(nextStageMoney([{ ...project, milestones: [] }], [], now)).toEqual([])
  })
  it('skips a stage no buyer has anything to pay for', () => {
    expect(nextStageMoney([project], [coming({ milestoneId: 'm3' })], now)[0]).toMatchObject({ stage: '2nd Slab', amount: 1050 })
  })
})

describe('coming up in 30 days', () => {
  it('has only what is not late yet, soonest first', () => {
    const rows = comingUp(
      [demand({ id: 'late', dueDate: daysAgo(1) }), demand({ id: 'later', dueDate: daysAgo(-20) }), demand({ id: 'today', dueDate: now }), demand({ id: 'far', dueDate: daysAgo(-31) })],
      [coming({ id: 'dated', autoRaise: true, raiseOn: daysAgo(-7) }), coming({ id: 'stage' })], now)
    expect(rows.map((r) => [r.id, r.raised, r.amount])).toEqual([['today', true, 1050], ['dated', false, 1050], ['later', true, 1050]])
  })
})

describe('enquiries', () => {
  it('are to be followed up from three days before the quote runs out', () => {
    expect([-4, -3, 0, 5].map((d) => needsFollowUp(daysAgo(d), now))).toEqual([false, true, true, true])
    expect(needsFollowUp(null, now)).toBe(false)
    expect([daysAgo(-2), now, daysAgo(1), daysAgo(9)].map((d) => quoteInWords(quoteDaysLeft(d, now)!))).toEqual(['Quote expires in 2 days', 'Quote expires today', 'Quote expired 1 day ago', 'Quote expired 9 days ago'])
  })
})

describe('who sees what', () => {
  it('keeps the money from Sales, and the work items from someone who only reads', () => {
    expect(dashboardAccess('SUPER_ADMIN')).toEqual({ money: true, staff: true, admin: true })
    expect(dashboardAccess('ADMIN')).toEqual({ money: true, staff: true, admin: true })
    expect(dashboardAccess('VIEWER')).toEqual({ money: true, staff: false, admin: false })
    expect(dashboardAccess('SALES')).toEqual({ money: false, staff: true, admin: false })
  })
})

describe('links from the dashboard', () => {
  it('keep the project chosen there', () => {
    expect(inProject('/payments', null)).toBe('/payments')
    expect(inProject('/payments', 'p1')).toBe('/payments?project=p1')
    expect(inProject('/receivables?bucket=1-7', 'p1')).toBe('/receivables?bucket=1-7&project=p1')
  })
})
