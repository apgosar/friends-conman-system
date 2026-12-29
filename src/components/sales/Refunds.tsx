'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Alert, Button, Modal, RadioGroupField, SelectField, TextField, TextareaField, useToast } from '@/components/ui'
import { errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'
import { highlightField } from '@/lib/client/forms'
import { amountInWords, formatCurrency } from '@/lib/format'
import { round2, toPaise } from '@/lib/money'
import { PAYMENT_KIND_LABEL, PAYMENT_MODES, type PaymentKind } from '@/lib/status'
import type { RefundLine } from '@/lib/sales/closing'
import ReasonDialog from './ReasonDialog'

const today = () => new Date().toISOString().split('T')[0]

/**
 * Money paid back to the buyer of a closed sale. Principal and GST go out of different accounts, so each is recorded on its own. The
 * amount starts at what is still to be paid back; it can be paid in parts.
 */
function RecordRefundDialog({ saleId, lines, onClose }: { saleId: string; lines: RefundLine[]; onClose: () => void }) {
  const router = useRouter()
  const toast = useToast()
  const open = lines.filter((l) => l.left > 0)
  const [chosen, setChosen] = useState<PaymentKind>('PRINCIPAL')
  const kind = open.some((l) => l.kind === chosen) ? chosen : open[0]?.kind ?? 'PRINCIPAL'
  const left = open.find((l) => l.kind === kind)?.left ?? 0
  const [typed, setTyped] = useState<string | null>(null) // null: not typed yet, so the amount follows what is still to be paid back
  const amount = typed ?? (left > 0 ? String(round2(left)) : '')
  const [date, setDate] = useState(today)
  const [mode, setMode] = useState('NEFT')
  const [bankName, setBankName] = useState('')
  const [referenceNumber, setReferenceNumber] = useState('')
  const [remark, setRemark] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const changeKind = (next: PaymentKind) => {
    setChosen(next)
    setTyped(null)
    setError('')
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const wrong = (id: string, message: string) => { highlightField(id); setError(message) }
    const value = Number(amount) || 0
    if (value <= 0) return wrong('refund-amount', 'Enter the amount paid back')
    if (toPaise(value) > toPaise(left)) return wrong('refund-amount', `The refund is more than the ${formatCurrency(left)} still to be paid back`)
    if (!date) return wrong('refund-date', 'Enter the date of the refund')
    if (!bankName.trim()) return wrong('refund-bank', 'Enter the bank name')
    if (!referenceNumber.trim()) return wrong('refund-reference', 'Enter the reference number')
    setLoading(true)
    setError('')
    try {
      const { data } = await fetchJson<{ data: { refundNumber: string } }>(`/api/sales/${saleId}/refunds`, jsonRequest('POST', {
        kind, amount: value, date, mode, bankName: bankName.trim(), referenceNumber: referenceNumber.trim(), remark: remark.trim() || undefined,
      }))
      toast.success(`Refund ${data.refundNumber} recorded`)
      onClose()
      router.refresh()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal
      title="Record Refund"
      onClose={onClose}
      dismissible={!loading}
      footer={
        <>
          <Button onClick={onClose} disabled={loading}>Cancel</Button>
          <Button type="submit" form="record-refund-form" variant="primary" loading={loading}>Save Refund</Button>
        </>
      }
    >
      <form id="record-refund-form" className="stack" onSubmit={submit}>
        {open.length > 1 ? (
          <RadioGroupField
            label="This refund is" name="refund-kind" value={kind} onChange={(v) => changeKind(v as PaymentKind)}
            options={open.map((l) => ({ value: l.kind, label: PAYMENT_KIND_LABEL[l.kind] }))}
            hint="Principal and GST are paid from different accounts, so record each as its own refund"
          />
        ) : <div className="text-sm text-muted">{kind === 'GST' ? 'Recording a refund of GST' : 'Recording a refund of principal'}</div>}
        <TextField
          id="refund-amount" label="Amount paid back (₹)" type="number" min="0" step="0.01" required value={amount}
          onChange={(e) => { setTyped(e.target.value); setError('') }} hint={`${formatCurrency(left)} still to be paid back${amountInWords(amount) ? ` · ${amountInWords(amount)}` : ''}`}
        />
        <TextField id="refund-date" label="Refund Date" type="date" required max={today()} value={date} onChange={(e) => setDate(e.target.value)} />
        <SelectField label="Payment Mode" required value={mode} onChange={(e) => setMode(e.target.value)}>
          {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </SelectField>
        <TextField id="refund-bank" label="Bank Name" required placeholder="e.g. HDFC Bank" maxLength={100} value={bankName} onChange={(e) => setBankName(e.target.value)} />
        <TextField id="refund-reference" label="Reference Number" required placeholder="e.g. UTR / Cheque No." maxLength={100} value={referenceNumber} onChange={(e) => setReferenceNumber(e.target.value)} />
        <TextareaField label="Remark" placeholder="Optional remarks" maxLength={500} value={remark} onChange={(e) => setRemark(e.target.value)} />
        {error && <Alert variant="danger">{error}</Alert>}
      </form>
    </Modal>
  )
}

/** The "Record Refund" button of a closed sale, with its dialog. */
export function RecordRefundButton({ saleId, lines }: { saleId: string; lines: RefundLine[] }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="primary" size="sm" onClick={() => setOpen(true)}>Record Refund</Button>
      {open && <RecordRefundDialog saleId={saleId} lines={lines} onClose={() => setOpen(false)} />}
    </>
  )
}

/** Super Admin: take back a refund that was entered by mistake. */
export function ReverseRefundButton({ id, refundNumber, amount }: { id: string; refundNumber: string; amount: number }) {
  const router = useRouter()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const reverse = async (reason: string) => {
    await fetchJson(`/api/refunds/${id}/reverse`, jsonRequest('POST', { reason }))
    toast.success('Refund reversed')
    setOpen(false)
    router.refresh()
  }
  return (
    <>
      <Button size="sm" variant="danger" onClick={() => setOpen(true)}>Reverse</Button>
      {open && (
        <ReasonDialog
          title="Reverse refund"
          subtitle={`${formatCurrency(amount)} · ${refundNumber}`}
          warning="The amount is still to be paid back again. The refund stays in the audit log with the reason."
          placeholder="e.g. Entered the wrong amount"
          missing="Give the reason for reversing the refund"
          confirmLabel="Reverse refund"
          onConfirm={reverse}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}
