import { describe, expect, it } from 'vitest'
import { accountsByKind, BankAccountSchema, BankAccountsSchema } from '@/lib/bank-accounts'

const good = { paidInto: 'PRINCIPAL' as const, accountName: ' Neev Heights RERA A/c ', bankName: 'HDFC Bank, Fort', accountNumber: '5010 0123-4567 89', ifsc: 'hdfc0001234 ' }
const gst = { ...good, paidInto: 'GST' as const, accountNumber: '60200123456789' }
const problems = (patch: Record<string, string>) => {
  const r = BankAccountSchema.safeParse({ ...good, ...patch })
  return r.success ? [] : r.error.issues.map((i) => i.path[0])
}

describe('bank accounts', () => {
  it('tidies what was typed: spaces out of the number, IFSC in capitals', () => {
    expect(BankAccountSchema.parse(good)).toEqual({ paidInto: 'PRINCIPAL', accountName: 'Neev Heights RERA A/c', bankName: 'HDFC Bank, Fort', accountNumber: '50100123456789', ifsc: 'HDFC0001234' })
  })

  it('refuses a wrong account number or IFSC, and a half-filled account', () => {
    expect(problems({ accountNumber: '12345678' })).toEqual(['accountNumber'])
    expect(problems({ accountNumber: '12345678X' })).toEqual(['accountNumber'])
    expect(problems({ ifsc: 'HDFC1001234' })).toEqual(['ifsc']) // the fifth character is always zero
    expect(problems({ accountName: '  ', bankName: '' })).toEqual(['accountName', 'bankName'])
    expect(problems({ paidInto: 'OTHER' })).toEqual(['paidInto'])
  })

  it('takes one account for principal and one for GST, one for both, or none', () => {
    expect(BankAccountsSchema.safeParse({ accounts: [good, gst] }).success).toBe(true)
    expect(BankAccountsSchema.safeParse({ accounts: [{ ...good, paidInto: 'BOTH' }] }).success).toBe(true)
    expect(BankAccountsSchema.safeParse({ accounts: [] }).success).toBe(true)
  })

  it('never lets a buyer be shown two accounts for the same thing', () => {
    for (const accounts of [[gst, gst], [{ ...good, paidInto: 'BOTH' }, gst], [good, gst, good]]) {
      const r = BankAccountsSchema.safeParse({ accounts })
      expect(r.error?.issues.map((i) => i.path)).toEqual([['accounts', accounts.length - 1, 'paidInto']])
    }
  })

  it('finds the account for each kind of payment, and none where the office has not filled one in', () => {
    const two = accountsByKind([gst, good])
    expect([two.PRINCIPAL?.accountNumber, two.GST?.accountNumber]).toEqual([good.accountNumber, gst.accountNumber])
    const both = accountsByKind([{ ...good, paidInto: 'BOTH' }])
    expect(both.PRINCIPAL).toEqual(both.GST)
    expect(accountsByKind([good]).GST).toBeNull()
  })
})
