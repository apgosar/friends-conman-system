'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Alert, Button, Card, CardHeader, TextField, useConfirm, useToast } from '@/components/ui'
import { type BankDetails, BankDetailsSchema } from '@/lib/bank-details'
import { errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'
import { scrollToFirstInvalid } from '@/lib/client/forms'

/** The account the buyers of this project pay into. The number is typed twice: a slip here would send their money elsewhere. */
export default function BankDetailsPanel({ projectId, initial }: { projectId: string; initial: BankDetails }) {
  const router = useRouter()
  const toast = useToast()
  const confirm = useConfirm()
  const [f, setF] = useState(initial)
  const [again, setAgain] = useState(initial.bankAccountNumber)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const set = (patch: Partial<BankDetails>) => { setF((p) => ({ ...p, ...patch })); setErrors({}) }

  const save = async () => {
    setError('')
    const next: Record<string, string> = {}
    const parsed = BankDetailsSchema.safeParse(f)
    if (!parsed.success) for (const issue of parsed.error.issues) next[String(issue.path[0])] ??= issue.message
    if (again.replace(/[\s-]/g, '') !== f.bankAccountNumber.replace(/[\s-]/g, '')) next.again = 'The two account numbers are not the same'
    if (!parsed.success || next.again) {
      setErrors(next)
      scrollToFirstInvalid()
      return
    }
    const { bankAccountName, bankAccountNumber, bankIfsc } = parsed.data
    const ok = await confirm(bankAccountNumber
      ? { title: 'Show this account to buyers?', message: `Every buyer of this project will be told to pay into ${bankAccountName}, account ${bankAccountNumber}, IFSC ${bankIfsc}. Check it against the bank's own papers.`, confirmLabel: 'Yes, it is correct' }
      : { title: 'Remove the bank account?', message: 'Buyers will be told to ask the office how to pay.', confirmLabel: 'Remove' })
    if (!ok) return
    setSaving(true)
    try {
      await fetchJson(`/api/projects/${projectId}/bank-details`, jsonRequest('PUT', f))
      toast.success(bankAccountNumber ? 'Bank account saved' : 'Bank account removed')
      router.refresh()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="mb-6">
      <CardHeader title="Bank account for payments" />
      <p className="form-hint mb-4">
        Shown to the buyers of this project under How to pay in the Customer Portal. Only a Super Admin can change it, and every change is kept in the audit log.
        Leave all the boxes empty to show nothing.
      </p>
      {error && <Alert variant="danger" className="mb-4">{error}</Alert>}
      <div className="grid grid-2 gap-4 mb-4">
        <TextField label="Name on the account" value={f.bankAccountName} error={errors.bankAccountName} autoComplete="off" onChange={(e) => set({ bankAccountName: e.target.value })} />
        <TextField label="Bank and branch" value={f.bankName} error={errors.bankName} autoComplete="off" onChange={(e) => set({ bankName: e.target.value })} />
        <TextField label="Account number" inputMode="numeric" value={f.bankAccountNumber} error={errors.bankAccountNumber} autoComplete="off" onChange={(e) => set({ bankAccountNumber: e.target.value })} />
        <TextField label="Account number again" inputMode="numeric" value={again} error={errors.again} autoComplete="off" onChange={(e) => { setAgain(e.target.value); setErrors({}) }} />
        <TextField label="IFSC" value={f.bankIfsc} error={errors.bankIfsc} autoComplete="off" onChange={(e) => set({ bankIfsc: e.target.value })} />
      </div>
      <div className="flex justify-end">
        <Button variant="primary" loading={saving} onClick={save}>Save bank account</Button>
      </div>
    </Card>
  )
}
