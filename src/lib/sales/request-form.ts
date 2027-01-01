import { randomUUID } from 'node:crypto'
import { z } from '@/lib/validate'
import { fail } from '@/lib/errors'
import { toPaise } from '@/lib/money'
import { decryptPii, encryptPii } from '@/lib/pii'
import { SaleCreateSchema, requirePrimaryContact, type SaleCreateInput } from '@/lib/sales/create-sale'
import { EditBuyerSchema } from '@/lib/sales/edit-sale'

/** The New Sale form as a request keeps it: each buyer has an id of its own, so that a later change can say whose PAN stays as it is. */
export type StoredForm = Omit<SaleCreateInput, 'buyers'> & { buyers: (SaleCreateInput['buyers'][number] & { id: string })[] }

export const toStored = (input: SaleCreateInput): StoredForm => ({ ...input, buyers: input.buyers.map((b) => ({ ...b, id: randomUUID() })) })

/** Encrypted as a whole: it holds the buyers' PAN, Aadhaar, phone and address. */
export const sealForm = (form: StoredForm): string => encryptPii(JSON.stringify(form))

export function openForm(sealed: string | null): StoredForm {
  try {
    return JSON.parse(decryptPii(sealed ?? '')) as StoredForm
  } catch {
    throw fail('conflict', 'The details of this sale cannot be read any more. Withdraw or reject it, then enter the sale again')
  }
}

/** The form sent again after it was corrected. A saved buyer's PAN and Aadhaar are never sent to the screen, so left blank they stay. */
export const RequestChangeSchema = SaleCreateSchema.omit({ projectId: true, inquiryId: true }).extend({
  buyers: z.array(EditBuyerSchema).min(1, 'At least one buyer is required').superRefine(requirePrimaryContact),
  version: z.number().int().positive(),
})
export type RequestChangeInput = z.infer<typeof RequestChangeSchema>
export type FormChangeInput = Omit<RequestChangeInput, 'version'>

/** The saved form with a correction put over it. The project, and the inquiry it came from, stay. */
export function applyChange(saved: StoredForm, change: FormChangeInput): StoredForm {
  const { buyers, ...rest } = change
  const old = new Map(saved.buyers.map((b) => [b.id, b]))
  return {
    ...rest,
    projectId: saved.projectId,
    inquiryId: rest.unitId === saved.unitId ? saved.inquiryId : null, // the inquiry was for that unit
    buyers: buyers.map(({ id, panNumber, aadhaarNumber, ...b }) => {
      const was = id ? old.get(id) : undefined
      if (id && !was) throw fail('conflict', 'The buyers of this sale have changed since the screen was opened. Open it again')
      const pan = panNumber || was?.panNumber
      if (!pan) throw fail('invalid', 'Enter the PAN number')
      return { ...b, id: id ?? randomUUID(), panNumber: pan, aadhaarNumber: aadhaarNumber || was?.aadhaarNumber || '' }
    }),
  }
}

export const isSameMoney = (a: number | null | undefined, b: number | null | undefined) => toPaise(a ?? 0) === toPaise(b ?? 0)
