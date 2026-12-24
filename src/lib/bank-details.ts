import { z } from 'zod'

/**
 * The bank account the buyers of a project pay into (Edit project > Bank account), shown to them under How to pay in the
 * Customer Portal. Client-safe: the screen and the API check the same rules. All four are filled in, or none.
 */
export interface BankDetails { bankAccountName: string; bankName: string; bankAccountNumber: string; bankIfsc: string }

export const NO_BANK_DETAILS: BankDetails = { bankAccountName: '', bankName: '', bankAccountNumber: '', bankIfsc: '' }

const text = (max: number, label: string) => z.string().trim().max(max, `${label} is too long (maximum ${max} characters)`)

export const BankDetailsSchema = z.object({
  bankAccountName: text(120, 'The account name'),
  bankName: text(160, 'The bank and branch'),
  bankAccountNumber: z.string().transform((s) => s.replace(/[\s-]/g, '')),
  bankIfsc: z.string().transform((s) => s.replace(/\s/g, '').toUpperCase()),
}).superRefine((b, ctx) => {
  if (Object.values(b).every((v) => v === '')) return // cleared: nothing is shown to buyers
  const problem = (field: keyof BankDetails, message: string) => ctx.addIssue({ code: 'custom', path: [field], message })
  if (!b.bankAccountName) problem('bankAccountName', 'Enter the name on the account')
  if (!b.bankName) problem('bankName', 'Enter the bank and branch')
  if (!/^\d{9,18}$/.test(b.bankAccountNumber)) problem('bankAccountNumber', 'Enter the account number, 9 to 18 digits')
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(b.bankIfsc)) problem('bankIfsc', 'Enter the 11-character IFSC, for example HDFC0001234')
})

/** The project's bank account when it is complete, else null (buyers are then told to ask the office). */
export function bankDetailsOf(p: { [K in keyof BankDetails]: string | null }): BankDetails | null {
  const { bankAccountName, bankName, bankAccountNumber, bankIfsc } = p
  return bankAccountName && bankName && bankAccountNumber && bankIfsc ? { bankAccountName, bankName, bankAccountNumber, bankIfsc } : null
}
