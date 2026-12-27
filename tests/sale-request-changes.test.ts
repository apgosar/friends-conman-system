import { describe, it, expect } from 'vitest'
import { formChanges } from '@/lib/sales/request-changes'
import { applyChange, openForm, sealForm, toStored, type StoredForm } from '@/lib/sales/request-form'
import { SaleCreateSchema } from '@/lib/sales/create-sale'

const buyer = { fullName: 'Asha Rao', email: 'asha@example.com', whatsappNumber: '9876543210', panNumber: 'ABCDE1234F', aadhaarNumber: '123456789012', address: 'Pune' }
const form = (over: Record<string, unknown> = {}): StoredForm => toStored(SaleCreateSchema.parse({ projectId: 'p', unitId: 'u1', inquiryId: 'q1', agreementValue: 10_000_000, bookingDate: '2026-10-01', buyers: [buyer], ...over }))

describe('what was corrected in a sale waiting for approval', () => {
  it('gives figures before and after, and says nothing when nothing changed', () => {
    const a = form()
    expect(formChanges(a, a)).toEqual([])
    expect(formChanges(a, { ...a, agreementValue: 9_500_000, stampDuty: 500_000 })).toEqual([
      { what: 'Agreement value', from: '₹1,00,00,000.00', to: '₹95,00,000.00' },
      { what: 'Stamp duty', from: 'Not entered', to: '₹5,00,000.00' },
    ])
  })
  it('names a buyer’s changed details but never shows them', () => {
    const a = form()
    const changes = formChanges(a, { ...a, buyers: [{ ...a.buyers[0], fullName: 'Asha R', panNumber: 'ZZZZZ9999Z' }, { ...a.buyers[0], id: 'new', fullName: 'Second Person' }] })
    expect(changes).toEqual([{ what: 'Buyer 1: name, PAN' }, { what: 'Buyer 2 added' }])
    expect(JSON.stringify(changes)).not.toMatch(/Asha|ZZZZZ|Second/)
  })
})

describe('the saved form', () => {
  it('is unreadable where it is kept, and opens again as it was', () => {
    const a = form()
    const sealed = sealForm(a)
    expect(sealed).not.toMatch(/Asha|ABCDE1234F/)
    expect(openForm(sealed)).toEqual(JSON.parse(JSON.stringify(a)))
    for (const bad of [null, '', 'not a form']) expect(() => openForm(bad)).toThrow('cannot be read any more')
  })
  it('keeps a buyer’s PAN when it is left blank, and needs one for a new buyer', () => {
    const a = form()
    const change = (buyers: object[], over = {}) => applyChange(a, { ...a, buyers, ...over } as never)
    const blank = { ...a.buyers[0], panNumber: '', aadhaarNumber: '' }
    expect(change([blank]).buyers[0]).toMatchObject({ panNumber: 'ABCDE1234F', aadhaarNumber: '123456789012' })
    expect(() => change([blank, { ...blank, id: undefined }])).toThrow('Enter the PAN number')
    expect(() => change([{ ...blank, id: 'someone else' }])).toThrow('Open it again')
  })
  it('lets go of the inquiry when another unit is chosen', () => {
    const a = form()
    const change = (unitId: string) => applyChange(a, { ...a, unitId } as never)
    expect([change('u1').inquiryId, change('u2').inquiryId, change('u2').projectId]).toEqual(['q1', null, 'p'])
  })
})
