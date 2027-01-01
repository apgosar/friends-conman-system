'use client'

import { Ban } from 'lucide-react'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Alert, Button, Input, MenuItem, Modal, SelectField, Table, Td, TextField, TextareaField, useToast } from '@/components/ui'
import { errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'
import { highlightField } from '@/lib/client/forms'
import { formatCurrency } from '@/lib/format'
import { sumRupees, toPaise } from '@/lib/money'
import { CANCEL_REASONS, closureReasonLabel, shareOfPrice, type PaidOnSale } from '@/lib/sales/closing'

const today = () => new Date().toISOString().split('T')[0]

export interface CancelSaleProps {
  saleId: string
  saleNumber: string
  unitNumber: string
  /** The agreement value, to say what share of it is kept */
  price: number
  paid: PaidOnSale
}

/**
 * End a sale because the buyer backs out or cannot pay: when, why, and how much of what they paid goes back to them. The refund is left
 * empty on purpose: it is agreed here once and cannot be changed afterwards, so it has to be typed. The refunds are recorded as they
 * are paid (SaleClosureCard).
 */
function CancelSaleDialog({ saleId, saleNumber, unitNumber, price, paid, onClose }: CancelSaleProps & { onClose: () => void }) {
  const router = useRouter()
  const toast = useToast()
  const [date, setDate] = useState(today)
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [refund, setRefund] = useState({ principal: '', gst: '' })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const lines = ([['principal', 'Principal', paid.principal], ['gst', 'GST', paid.gst]] as const).map(([key, label, received]) => ({
    key, label, received, typed: received === 0 || refund[key].trim() !== '', toRefund: received === 0 ? 0 : Number(refund[key]) || 0,
  }))
  const kept = sumRupees(lines.map((l) => l.received - l.toRefund))
  const allTyped = lines.every((l) => l.typed)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const wrong = (id: string, message: string) => { highlightField(id); setError(message) }
    if (!date) return wrong('cancel-date', 'Enter the date of the cancellation')
    if (!reason) return wrong('cancel-reason', 'Choose the reason')
    if (reason === 'OTHER' && !note.trim()) return wrong('cancel-note', 'Say why the sale is cancelled')
    for (const l of lines) {
      if (!l.typed) return wrong(`refund-${l.key}`, `Enter how much of the ${l.key === 'gst' ? 'GST' : 'principal'} goes back to the buyer, or 0`)
      if (l.toRefund < 0) return wrong(`refund-${l.key}`, 'The refund cannot be less than zero')
      if (toPaise(l.toRefund) > toPaise(l.received)) return wrong(`refund-${l.key}`, `The refund is more than the ${formatCurrency(l.received)} received`)
    }
    setLoading(true)
    setError('')
    try {
      await fetchJson(`/api/sales/${saleId}/cancel`, jsonRequest('POST', { date, reason, note: note.trim() || undefined, refundPrincipal: lines[0].toRefund, refundGst: lines[1].toRefund }))
      toast.success(`Sale ${saleNumber} is cancelled. ${unitNumber} is available again`)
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
      title={`Cancel sale ${saleNumber} (${unitNumber})`}
      onClose={onClose}
      dismissible={!loading}
      size="lg"
      footer={
        <>
          <Button onClick={onClose} disabled={loading}>Keep the sale</Button>
          <Button type="submit" form="cancel-sale-form" variant="danger" loading={loading}>Cancel sale</Button>
        </>
      }
    >
      <form id="cancel-sale-form" className="stack" onSubmit={submit}>
        <Alert variant="warning">
          The unit and its parking go back on sale, and demands, interest and reminders stop. The receipts and documents stay on record. Nothing is sent to the buyer. This cannot be undone.
        </Alert>
        <div className="grid grid-2 gap-4">
          <TextField id="cancel-date" label="Date" type="date" required max={today()} value={date} onChange={(e) => setDate(e.target.value)} />
          <SelectField id="cancel-reason" label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">Choose the reason</option>
            {CANCEL_REASONS.map((r) => <option key={r} value={r}>{closureReasonLabel(r)}</option>)}
          </SelectField>
        </div>
        <TextareaField id="cancel-note" label="Note" rows={2} required={reason === 'OTHER'} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Asked by phone to cancel, letter received" />

        {paid.total > 0 ? (
          <>
            <Table stack="narrow" flush>
              <thead><tr><th>Part</th><th className="text-right">Received</th><th className="text-right">To refund (₹)</th></tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.key}>
                    <Td className="font-medium">{l.label}</Td>
                    <Td label="Received" className="text-right nowrap">{formatCurrency(l.received)}</Td>
                    <Td label="To refund (₹)" className="text-right">
                      {l.received > 0 ? (
                        <Input
                          id={`refund-${l.key}`} small type="number" inputMode="decimal" min="0" step="0.01" className="amount-input text-right"
                          aria-label={`${l.label} to refund`} value={refund[l.key]} onChange={(e) => { setRefund((r) => ({ ...r, [l.key]: e.target.value })); setError('') }}
                        />
                      ) : formatCurrency(0)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <div className="kv-row card-flat py-2">
              <span className="text-secondary">You keep</span>
              <span className="font-bold">{allTyped ? <>{formatCurrency(kept)} <span className="text-sm text-muted font-normal">{shareOfPrice(kept, price)}</span></> : '—'}</span>
            </div>
          </>
        ) : <p className="text-secondary mb-0">Nothing was received on this sale, so there is nothing to refund.</p>}
        {paid.tds > 0 && <p className="text-sm text-muted mb-0">{formatCurrency(paid.tds)} of TDS is not part of the refund: the buyer paid it to the government</p>}

        {error && <Alert variant="danger">{error}</Alert>}
      </form>
    </Modal>
  )
}

/** "Cancel Sale" in the Manage Sale menu of a sale's page, with its dialog. */
export default function CancelSaleButton(props: CancelSaleProps) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <MenuItem icon={<Ban />} onClick={() => setOpen(true)}>Cancel Sale</MenuItem>
      {open && <CancelSaleDialog {...props} onClose={() => setOpen(false)} />}
    </>
  )
}
