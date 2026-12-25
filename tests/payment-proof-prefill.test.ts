import { describe, expect, it } from 'vitest'
import { interestPolicyOf, standingOfSchedule } from '@/lib/interest'
import { dueForProof, proofDay, type ScheduleForProof } from '@/lib/payment-proofs'
import { STAMP_DUTY_LABEL } from '@/lib/payment-plans'
import { portalHomeSummary } from '@/lib/portal/home-summary'

const SENT = '2026-12-24T06:00:00.000Z'
const on = new Date(proofDay(SENT))
const interestPolicy = interestPolicyOf({ interestEnabled: true, interestRatePercent: 18, interestGraceDays: 0, interestDefaultOrder: 'INTEREST_FIRST', interestOnDemand: 'WHEN_ACCRUED' })
let id = 0
const stage = (p: Partial<ScheduleForProof> = {}): ScheduleForProof => ({
  id: `s${id++}`, description: 'Slab', status: 'DUE', principalAmount: '100000', gstAmount: '5000',
  dueDate: '2026-12-30T00:00:00.000Z', demandGeneratedDate: '2026-12-16T00:00:00.000Z', payments: [], ...p,
})
const paid = (amount: number, gstPaid: number, deletedAt: string | null = null) => ({ amount, gstPaid, paymentDate: '2026-12-20T00:00:00.000Z', deletedAt })

describe('proofDay', () => {
  it('is the day in India, also just after midnight', () => {
    expect(proofDay('2026-12-24T06:00:00.000Z')).toBe('2026-12-24')
    expect(proofDay('2026-12-24T19:00:00.000Z')).toBe('2026-12-25') // 00:30 on the 25th
  })
})

describe('dueForProof', () => {
  it('is all that is unpaid of that kind on the stages asked for, from the first stage it settles', () => {
    const done = stage({ status: 'PARTIALLY_PAID', payments: [paid(100000, 0)] })
    const part = stage({ status: 'PARTIALLY_PAID', payments: [paid(40000, 0), paid(10000, 0, '2026-12-21T00:00:00.000Z')] })
    const later = stage({ status: 'UPCOMING', demandGeneratedDate: null })
    expect(dueForProof('PRINCIPAL', SENT, [done, part, later], on)).toEqual({ scheduleId: part.id, amount: 60000 })
    expect(dueForProof('GST', SENT, [done, part, later], on)).toEqual({ scheduleId: done.id, amount: 10000 })
  })

  it('leaves out a stage asked for after the upload, and stamp duty', () => {
    const first = stage()
    const after = stage({ demandGeneratedDate: '2026-12-26T06:00:00.000Z' })
    const duty = stage({ description: STAMP_DUTY_LABEL })
    expect(dueForProof('PRINCIPAL', SENT, [duty, first, after], on)).toEqual({ scheduleId: first.id, amount: 100000 })
    expect(dueForProof('PRINCIPAL', '2026-12-26T18:00:00.000Z', [first, after], on)?.amount).toBe(200000) // sent the same day it was asked for
  })

  it('is null when nothing of that kind is owed, so the other kind is never filled in its place', () => {
    expect(dueForProof('GST', SENT, [stage({ payments: [paid(0, 5000)] })], on)).toBeNull()
    expect(dueForProof('PRINCIPAL', SENT, [stage({ status: 'UPCOMING' })], on)).toBeNull()
  })

  it('is to the paisa what the portal asked the buyer to transfer, late interest with the principal', () => {
    const stages = [
      stage({ status: 'OVERDUE', principalAmount: '333333.33', gstAmount: '16666.67', dueDate: '2026-11-01T00:00:00.000Z', demandGeneratedDate: '2026-10-18T00:00:00.000Z', interestPolicy }),
      stage({ principalAmount: '250000.55', gstAmount: '12500.03', interestPolicy }),
      stage({ status: 'UPCOMING', demandGeneratedDate: null, interestPolicy }),
    ]
    const portal = portalHomeSummary(stages.map((s) => ({
      id: s.id, description: s.description, status: s.status, principalAmount: Number(s.principalAmount), gstAmount: Number(s.gstAmount),
      interestAmount: standingOfSchedule(s, interestPolicy, new Date(SENT)).outstanding,
      dueDate: new Date(s.dueDate!), demandGeneratedDate: null, autoRaise: false, raiseOn: null, payments: [],
    })), new Date(SENT))
    expect(portal.payNow.interest).toBeGreaterThan(0)
    expect(dueForProof('PRINCIPAL', SENT, stages, on)?.amount).toBe(portal.payNow.byKind.PRINCIPAL.exact)
    expect(dueForProof('GST', SENT, stages, on)?.amount).toBe(portal.payNow.byKind.GST.exact)
  })
})
