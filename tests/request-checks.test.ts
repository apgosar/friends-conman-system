import { describe, it, expect } from 'vitest'
import { pointsToCheck } from '@/lib/sales/request-checks'

type Sale = Parameters<typeof pointsToCheck>[0]
const plain: Sale = {
  agreementValue: 10_000_000, lowPrice: [],
  buyers: [{ fullName: 'Asha Rao', whatsappNumber: '+919876543210', email: 'asha@example.com' }],
  charges: { overrides: {}, carParking: false, parkingIncluded: false, parkingCharge: 0, standardParking: 0 },
  quotation: null, others: [], duplicates: [],
}
const texts = (over: Partial<Sale>) => pointsToCheck({ ...plain, ...over }).map((p) => p.text)

describe('what deserves a second look before a sale is approved', () => {
  it('is nothing for a sale at the standard charges and the quoted price', () => {
    expect(texts({})).toEqual([])
    expect(texts({ quotation: { customerName: 'Asha', agreementValue: 10_000_000, createdAt: new Date('2026-12-03') } })).toEqual([])
    expect(texts({ quotation: { customerName: 'Asha', agreementValue: 9_000_000, createdAt: new Date('2026-12-03') } })).toEqual([]) // above it is fine
  })
  it('points out a price below the quotation, and charges that are not the standard', () => {
    expect(texts({ quotation: { customerName: 'Asha', agreementValue: 10_500_000, createdAt: new Date('2026-12-03T10:00:00Z') } })[0]).toBe('The price is ₹5,00,000 below the quotation given to Asha on 03/12/2026 (₹1,05,00,000)')
    expect(texts({ charges: { ...plain.charges, overrides: { stampDuty: { standard: 600_000, used: 500_000 } } } })).toEqual(["Stamp duty is ₹5,00,000. The project's standard is ₹6,00,000"])
  })
  it('puts a price below the minimum first', () => {
    const low = "₹11,250 per sq ft is below this project's residential minimum of ₹11,500"
    expect(texts({ lowPrice: [low], charges: { ...plain.charges, overrides: { stampDuty: { standard: 600_000, used: 500_000 } } } })[0]).toBe(low)
  })
  it('compares parking only when it is charged apart', () => {
    const parking = { ...plain.charges, carParking: true, parkingCharge: 300_000, standardParking: 500_000 }
    expect(texts({ charges: parking })).toEqual(["Parking is ₹3,00,000. The project's standard is ₹5,00,000"])
    expect(texts({ charges: { ...parking, parkingIncluded: true, parkingCharge: 0 } })).toEqual([])
  })
  it('names the other sale of a buyer with the same mobile number or email, and links to it', () => {
    const other = { saleId: 's9', saleNumber: 'NC-009', unit: 'B-201', project: 'Neev Court', buyer: 'A Rao', whatsappNumber: '+919876543210', email: null }
    expect(pointsToCheck({ ...plain, others: [other] })).toEqual([{ text: 'Asha Rao has the same mobile number as A Rao, a buyer in sale NC-009 (B-201, Neev Court)', href: '/sales/s9' }])
    expect(texts({ others: [{ ...other, whatsappNumber: null, email: 'ASHA@example.com' }] })[0]).toContain('the same email as')
  })
  it('says when two buyers would get every message twice', () => {
    expect(texts({ duplicates: [{ buyerId: 'b', name: 'Ravi', sameAs: 'Asha', mobile: true, email: false }] })).toEqual(['Ravi has the same mobile number as Asha, so messages would reach them twice'])
  })
})
