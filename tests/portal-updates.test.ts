import { describe, expect, it } from 'vitest'
import { formatMonthYearLong } from '@/lib/format'
import { STAMP_DUTY_LABEL } from '@/lib/payment-plans'
import { phoneLinks, whatsappLink } from '@/lib/phone'
import { completionToShow, portalUpdates, type PortalUpdatesInput, UPDATES_SHOWN } from '@/lib/portal/updates'

const asOf = new Date('2026-12-24T06:00:00Z')
const day = (n: number) => new Date(asOf.getTime() + n * 86_400_000)
const input = (p: Partial<PortalUpdatesInput>): PortalUpdatesInput => ({ saleStatus: 'IN_PROGRESS', bookingDate: day(-100), receipts: [], demands: [], milestones: [], documents: [], proofs: [], ...p })
const doc = (id: string, type: string, n: number, hasFile = true) => ({ id, type, label: type, createdAt: day(n), hasFile })

describe('portalUpdates', () => {
  it('lists the newest things first, whatever they are', () => {
    const u = portalUpdates(input({
      receipts: [{ id: 'r', paymentDate: day(-2).toISOString(), totalAmount: 105000, descriptions: ['Booking', 'Plinth'], isTds: false }],
      demands: [{ id: 'd', description: '1st Slab', status: 'DUE', demandGeneratedDate: day(-1) }],
      milestones: [{ id: 'm', name: '1st Slab', status: 'COMPLETED', completedDate: day(-3).toISOString() }],
      documents: [doc('a', 'SALE_AGREEMENT', -4)],
    }), asOf)
    expect(u.map((x) => x.kind)).toEqual(['REQUEST', 'PAYMENT', 'STAGE', 'DOCUMENT'])
    expect(u[1]).toMatchObject({ subject: 'Booking, Plinth', amount: 105000, tab: 'payments' })
  })

  it('leaves out what is not the buyer\'s news: before the booking, in the future, not asked for yet, stamp duty', () => {
    expect(portalUpdates(input({
      milestones: [
        { id: 'old', name: 'Plinth', status: 'COMPLETED', completedDate: day(-101).toISOString() },
        { id: 'next', name: '2nd Slab', status: 'PENDING', completedDate: null },
      ],
      demands: [
        { id: 'u', description: '2nd Slab', status: 'UPCOMING', demandGeneratedDate: day(-1) },
        { id: 'f', description: '3rd Slab', status: 'DUE', demandGeneratedDate: day(2) },
        { id: 's', description: STAMP_DUTY_LABEL, status: 'PAID', demandGeneratedDate: day(-1) },
      ],
    }), asOf)).toEqual([])
  })

  it('shows a document once, only when it can be opened, and possession papers only when the sale is fully paid', () => {
    const documents = [doc('p', 'POSSESSION_LETTER', -1), doc('b', 'SALE_AGREEMENT', -2), doc('a', 'SALE_AGREEMENT', -5), doc('x', 'ALLOTMENT_LETTER', -3, false)]
    expect(portalUpdates(input({ documents }), asOf).map((u) => u.id)).toEqual(['doc:b'])
    expect(portalUpdates(input({ documents, saleStatus: 'ALL_PAID' }), asOf).map((u) => u.id)).toEqual(['doc:p', 'doc:b'])
  })

  it('tells the buyer a payment proof was sent, and when it was not accepted', () => {
    const proofs = [
      { id: 'a', kind: 'GST', status: 'SENT', createdAt: day(-1), checkedAt: null },
      { id: 'b', kind: 'PRINCIPAL', status: 'REJECTED', createdAt: day(-5), checkedAt: day(-2) },
    ]
    const u = portalUpdates(input({ proofs }), asOf)
    expect(u.map((x) => x.kind).slice(0, 2)).toEqual(['PROOF', 'PROOF_REJECTED'])
    expect(u[0]).toMatchObject({ subject: 'GST', tab: 'payments' })
  })

  it('stops at a handful', () => {
    const milestones = Array.from({ length: 9 }, (_, i) => ({ id: `m${i}`, name: `Slab ${i}`, status: 'COMPLETED', completedDate: day(-i).toISOString() }))
    expect(portalUpdates(input({ milestones }), asOf)).toHaveLength(UPDATES_SHOWN)
  })
})

describe('completionToShow', () => {
  const project = { expectedCompletion: day(300), status: 'UNDER_CONSTRUCTION' }
  it('is shown only while it still means something', () => {
    expect(completionToShow(project, null, asOf)).toBe(day(300).toISOString())
    expect(completionToShow({ ...project, expectedCompletion: null }, null, asOf)).toBeNull()
    expect(completionToShow({ ...project, expectedCompletion: day(-1) }, null, asOf)).toBeNull()
    expect(completionToShow({ ...project, status: 'READY' }, null, asOf)).toBeNull()
    expect(completionToShow(project, day(-1), asOf)).toBeNull()
  })
  it('names the month in full, so it cannot be read as a day', () => expect(formatMonthYearLong(new Date('2027-12-15T00:00:00Z'))).toBe('December 2027'))
})

describe('phoneLinks', () => {
  it('makes a call link of every saved number, Indian or not', () => {
    expect(phoneLinks('9876543210, +14155550123')).toEqual([
      { label: '+91 9876543210', tel: 'tel:+919876543210', digits: '919876543210' },
      { label: '+14155550123', tel: 'tel:+14155550123', digits: '14155550123' },
    ])
    expect(phoneLinks(null)).toEqual([])
    expect(phoneLinks(' , ')).toEqual([])
  })
  it('writes the message into the WhatsApp link safely', () => expect(whatsappLink('919876543210', 'Flat A-1 & more')).toBe('https://wa.me/919876543210?text=Flat%20A-1%20%26%20more'))
})
