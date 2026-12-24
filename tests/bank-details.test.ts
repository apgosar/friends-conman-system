import { describe, expect, it } from 'vitest'
import { bankDetailsOf, BankDetailsSchema, NO_BANK_DETAILS } from '@/lib/bank-details'

const good = { bankAccountName: ' Neev Heights RERA A/c ', bankName: 'HDFC Bank, Fort', bankAccountNumber: '5010 0123-4567 89', bankIfsc: 'hdfc0001234 ' }
const problems = (patch: Partial<typeof good>) => {
  const r = BankDetailsSchema.safeParse({ ...good, ...patch })
  return r.success ? [] : r.error.issues.map((i) => i.path[0])
}

describe('bank details', () => {
  it('tidies what was typed: spaces out of the number, IFSC in capitals', () => {
    expect(BankDetailsSchema.parse(good)).toEqual({ bankAccountName: 'Neev Heights RERA A/c', bankName: 'HDFC Bank, Fort', bankAccountNumber: '50100123456789', bankIfsc: 'HDFC0001234' })
  })
  it('refuses a wrong account number or IFSC, and a half-filled account', () => {
    expect(problems({ bankAccountNumber: '12345678' })).toEqual(['bankAccountNumber'])
    expect(problems({ bankAccountNumber: '12345678X' })).toEqual(['bankAccountNumber'])
    expect(problems({ bankIfsc: 'HDFC1001234' })).toEqual(['bankIfsc']) // the fifth character is always zero
    expect(problems({ bankIfsc: '' })).toEqual(['bankIfsc'])
    expect(problems({ bankAccountName: '  ', bankName: '' })).toEqual(['bankAccountName', 'bankName'])
  })
  it('can be cleared', () => expect(BankDetailsSchema.parse(NO_BANK_DETAILS)).toEqual(NO_BANK_DETAILS))
  it('shows buyers an account only when it is complete', () => {
    expect(bankDetailsOf({ ...good, bankIfsc: null })).toBeNull()
    expect(bankDetailsOf(good)).toEqual(good)
  })
})
