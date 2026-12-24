import { z } from 'zod'
import { PAYMENT_KIND_LABEL, PAYMENT_KINDS, type PaymentKind } from '@/lib/status'

/**
 * The bank accounts the buyers of a project pay into (Edit project > Bank accounts), shown to them under How to pay in the
 * Customer Portal. Principal and GST usually go into different accounts, so each account says what is paid into it, and
 * each of the two has one account at most: a buyer never has to choose. Client-safe: the screen and the API check the same rules.
 */
export const ACCOUNT_USES = [
  { value: 'PRINCIPAL', label: PAYMENT_KIND_LABEL.PRINCIPAL },
  { value: 'GST', label: PAYMENT_KIND_LABEL.GST },
  { value: 'BOTH', label: 'Principal and GST' },
] as const
export type AccountUse = (typeof ACCOUNT_USES)[number]['value']
export const accountUseLabel = (use: AccountUse) => ACCOUNT_USES.find((u) => u.value === use)!.label

export interface BankAccount { paidInto: AccountUse; accountName: string; bankName: string; accountNumber: string; ifsc: string }

const text = (max: number, empty: string, label: string) => z.string().trim().min(1, empty).max(max, `${label} is too long (maximum ${max} characters)`)

/** The account number as it is kept: digits only. */
export const plainAccountNumber = (s: string) => s.replace(/[\s-]/g, '')

export const BankAccountSchema = z.object({
  paidInto: z.enum(['PRINCIPAL', 'GST', 'BOTH'], { message: 'Choose what is paid into this account' }),
  accountName: text(120, 'Enter the name on the account', 'The account name'),
  bankName: text(160, 'Enter the bank and branch', 'The bank and branch'),
  accountNumber: z.string().transform(plainAccountNumber).pipe(z.string().regex(/^\d{9,18}$/, 'Enter the account number, 9 to 18 digits')),
  ifsc: z.string().transform((s) => s.replace(/\s/g, '').toUpperCase()).pipe(z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Enter the 11-character IFSC, for example HDFC0001234')),
})

/** What a payment into this account can be. */
export const kindsPaidInto = (use: AccountUse): PaymentKind[] => (use === 'BOTH' ? [...PAYMENT_KINDS] : [use])

/** The second account for the same thing, if there is one: its place in the list and what it repeats. */
export function repeatedUse(accounts: { paidInto: AccountUse }[]): { index: number; message: string } | null {
  const seen = new Set<PaymentKind>()
  for (const [index, a] of accounts.entries()) {
    for (const kind of kindsPaidInto(a.paidInto)) {
      if (seen.has(kind)) return { index, message: `Another account is already used for ${PAYMENT_KIND_LABEL[kind]}. Buyers can be shown only one` }
      seen.add(kind)
    }
  }
  return null
}

export const BankAccountsSchema = z.object({
  accounts: z.array(BankAccountSchema).superRefine((accounts, ctx) => {
    const repeated = repeatedUse(accounts)
    if (repeated) ctx.addIssue({ code: 'custom', path: [repeated.index, 'paidInto'], message: repeated.message })
  }),
})

/** The account for each kind of payment, or null where the office has not filled one in (buyers are then told to ask). */
export type AccountsByKind = Record<PaymentKind, BankAccount | null>
export function accountsByKind(accounts: { paidInto: string; accountName: string; bankName: string; accountNumber: string; ifsc: string }[]): AccountsByKind {
  const find = (kind: PaymentKind): BankAccount | null => {
    const a = accounts.find((x) => x.paidInto === kind || x.paidInto === 'BOTH')
    return a ? { paidInto: a.paidInto as AccountUse, accountName: a.accountName, bankName: a.bankName, accountNumber: a.accountNumber, ifsc: a.ifsc } : null
  }
  return { PRINCIPAL: find('PRINCIPAL'), GST: find('GST') }
}
