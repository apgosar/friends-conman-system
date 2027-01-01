'use client'

import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Alert, Button, Card, CardHeader, SelectField, TextField, useConfirm, useToast } from '@/components/ui'
import { ACCOUNT_USES, accountUseLabel, type AccountUse, type BankAccount, BankAccountSchema, kindsPaidInto, plainAccountNumber, repeatedUse } from '@/lib/bank-accounts'
import { errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'
import { scrollToFirstInvalid } from '@/lib/client/forms'
import { PAYMENT_KIND_LABEL, PAYMENT_KINDS } from '@/lib/status'

type Row = BankAccount & { again: string }

/** What no account is used for yet. */
const uncovered = (rows: { paidInto: AccountUse }[]) => PAYMENT_KINDS.filter((k) => !rows.some((r) => kindsPaidInto(r.paidInto).includes(k)))

/** The accounts the buyers of this project pay into. Each number is typed twice: a slip here would send their money elsewhere. */
export default function BankAccountsPanel({ projectId, initial }: { projectId: string; initial: BankAccount[] }) {
  const router = useRouter()
  const toast = useToast()
  const confirm = useConfirm()
  const [rows, setRows] = useState<Row[]>(initial.map((a) => ({ ...a, again: a.accountNumber })))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const change = (i: number, patch: Partial<Row>) => { setRows((r) => r.map((row, k) => (k === i ? { ...row, ...patch } : row))); setErrors({}) }
  const remove = (i: number) => { setRows((r) => r.filter((_, k) => k !== i)); setErrors({}) }
  const add = () => setRows((r) => [...r, { paidInto: uncovered(r)[0] ?? 'GST', accountName: '', bankName: '', accountNumber: '', ifsc: '', again: '' }])

  const save = async () => {
    setError('')
    const next: Record<string, string> = {}
    const accounts: BankAccount[] = []
    rows.forEach((row, i) => {
      const parsed = BankAccountSchema.safeParse(row)
      if (parsed.success) accounts.push(parsed.data)
      else for (const issue of parsed.error.issues) next[`${i}-${String(issue.path[0])}`] ??= issue.message
      if (plainAccountNumber(row.again) !== plainAccountNumber(row.accountNumber)) next[`${i}-again`] = 'The two account numbers are not the same'
    })
    const repeated = repeatedUse(rows)
    if (repeated) next[`${repeated.index}-paidInto`] = repeated.message
    setErrors(next)
    if (Object.keys(next).length > 0) { scrollToFirstInvalid(); return }

    const missing = uncovered(accounts)
    const ok = await confirm(accounts.length > 0
      ? {
        title: accounts.length === 1 ? 'Show this account to buyers?' : `Show these ${accounts.length} accounts to buyers?`,
        message: <>
          {accounts.map((a) => <p key={a.accountNumber} className="mb-2"><strong>{accountUseLabel(a.paidInto)}</strong>: {a.accountName}, account {a.accountNumber}, IFSC {a.ifsc}</p>)}
          {missing.length > 0 && <p className="mb-2">There is no account for {missing.map((k) => PAYMENT_KIND_LABEL[k]).join(' and ')}: buyers will be told to ask the office.</p>}
          <p>Check each one against the bank&apos;s own papers.</p>
        </>,
        confirmLabel: 'Yes, they are correct',
      }
      : { title: 'Remove all bank accounts?', message: 'Buyers will be told to ask the office how to pay.', confirmLabel: 'Remove' })
    if (!ok) return
    setSaving(true)
    try {
      await fetchJson(`/api/projects/${projectId}/bank-accounts`, jsonRequest('PUT', { accounts }))
      toast.success(accounts.length > 0 ? 'Bank accounts saved' : 'Bank accounts removed')
      router.refresh()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="mb-6">
      <CardHeader title="Bank accounts for payments" actions={<Button size="sm" onClick={add}><Plus /> Add account</Button>} />
      <p className="form-hint mb-4">
        Shown to the buyers of this project under How to pay in the Customer Portal. Add one account for the principal and one for the GST, or one used for both.
        Only an App Developer can change them, and every change is kept in the audit log.
      </p>
      {error && <Alert variant="danger" className="mb-4">{error}</Alert>}
      {rows.length === 0 && <p className="text-muted mb-4">No bank accounts yet. Buyers are told to ask the office how to pay.</p>}

      <div className="flex dir-col gap-4 mb-4">
        {rows.map((row, i) => (
          <div key={i} className="panel">
            <div className="grid grid-2 gap-4 mb-3">
              <SelectField label="Used for" value={row.paidInto} error={errors[`${i}-paidInto`]} onChange={(e) => change(i, { paidInto: e.target.value as AccountUse })}>
                {ACCOUNT_USES.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
              </SelectField>
              <TextField label="Name on the account" value={row.accountName} error={errors[`${i}-accountName`]} autoComplete="off" onChange={(e) => change(i, { accountName: e.target.value })} />
              <TextField label="Account number" inputMode="numeric" value={row.accountNumber} error={errors[`${i}-accountNumber`]} autoComplete="off" onChange={(e) => change(i, { accountNumber: e.target.value })} />
              <TextField label="Account number again" inputMode="numeric" value={row.again} error={errors[`${i}-again`]} autoComplete="off" onChange={(e) => change(i, { again: e.target.value })} />
              <TextField label="IFSC" value={row.ifsc} error={errors[`${i}-ifsc`]} autoComplete="off" onChange={(e) => change(i, { ifsc: e.target.value })} />
              <TextField label="Bank and branch" value={row.bankName} error={errors[`${i}-bankName`]} autoComplete="off" onChange={(e) => change(i, { bankName: e.target.value })} />
            </div>
            <div className="flex justify-end">
              <Button size="sm" variant="ghost" className="text-danger" onClick={() => remove(i)}>Remove</Button>
            </div>
          </div>
        ))}
      </div>

      <div className="flex justify-end">
        <Button variant="primary" loading={saving} onClick={save}>Save bank accounts</Button>
      </div>
    </Card>
  )
}
