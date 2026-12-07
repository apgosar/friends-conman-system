'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Alert, Button, Modal, StatusBadge, TextField, useToast } from '@/components/ui'
import { errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'
import { standingOfSchedule } from '@/lib/interest'
import { amountInWords, formatCurrency, formatDate } from '@/lib/format'
import { dueDateText, isOfflineCharge } from '@/lib/payment-plans'
import { OFFLINE_CHARGE_NOTE, offlinePaid } from '@/lib/sale-summary'
import { isTdsPayment, paymentKindLabel, paymentModeLabel } from '@/lib/status'
import { pdfViewUrl } from '@/lib/comms-content'

type Money = { amount: unknown; gstPaid?: unknown; interestPaid?: unknown }
type PaymentRow = Money & { id: string; mode?: string | null; receiptNumber: string; receiptTotal?: number }
type ScheduleWithPayments = { id: string; description: string; payments?: (PaymentRow & { deletedAt?: unknown })[] }

/** Admin and Super Admin: forgive some or all of the interest owed on a demand, with the reason. */
function WaiveInterestDialog({ scheduleId, owed, onClose }: { scheduleId: string; owed: number; onClose: () => void }) {
  const router = useRouter()
  const toast = useToast()
  const [amount, setAmount] = useState(String(owed))
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!(Number(amount) > 0)) return setError('Enter the amount of interest to waive')
    if (Number(amount) > owed) return setError(`The interest owed is ${formatCurrency(owed)}, so that is the most that can be waived`)
    if (reason.trim().length < 3) return setError('Give the reason for the waiver')
    setLoading(true)
    try {
      await fetchJson(`/api/schedules/${scheduleId}/interest-waiver`, jsonRequest('POST', { amount: Number(amount), reason }))
      toast.success('Interest waived')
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
      title="Waive interest"
      subtitle={`Interest owed: ${formatCurrency(owed)}`}
      onClose={onClose}
      dismissible={!loading}
      footer={<><Button onClick={onClose} disabled={loading}>Cancel</Button><Button type="submit" form="waive-interest-form" variant="primary" loading={loading}>Waive interest</Button></>}
    >
      <form id="waive-interest-form" className="stack" onSubmit={submit}>
        <TextField label="Amount to waive (₹)" type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} hint={amountInWords(amount) || undefined} />
        <TextField label="Reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Delay was due to the builder's side" />
        {error && <Alert variant="danger">{error}</Alert>}
      </form>
    </Modal>
  )
}

/** Super Admin: take back a payment entered by mistake, with the reason. The demand, its interest and the sale are put right by the server. */
function ReversePaymentDialog({ payment, onClose, onDone }: { payment: PaymentRow; onClose: () => void; onDone: () => void }) {
  const router = useRouter()
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const total = payment.receiptTotal ?? Number(payment.amount) + Number(payment.gstPaid ?? 0) + Number(payment.interestPaid ?? 0)
  const tds = isTdsPayment(payment)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (reason.trim().length < 3) return setError('Give the reason for reversing the payment')
    setLoading(true)
    try {
      await fetchJson(`/api/payments/${payment.id}/reverse`, jsonRequest('POST', { reason }))
      toast.success(tds ? 'TDS credit reversed' : 'Payment reversed')
      onDone()
      router.refresh()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal
      title={tds ? 'Reverse TDS credit' : 'Reverse payment'}
      subtitle={`${formatCurrency(total)}${tds ? '' : ` · Receipt ${payment.receiptNumber}`}`}
      onClose={onClose}
      dismissible={!loading}
      footer={<><Button onClick={onClose} disabled={loading}>Cancel</Button><Button type="submit" form="reverse-payment-form" variant="danger" loading={loading}>Reverse payment</Button></>}
    >
      <form id="reverse-payment-form" className="stack" onSubmit={submit}>
        <Alert variant="warning">The amount is taken back from the demand (every demand the receipt covers, when it covers more than one) and its status and interest are recalculated. The record is kept and marked as reversed. {!tds && 'A receipt that was already sent to the buyer cannot be recalled'}</Alert>
        <TextField label="Reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Entered the wrong amount" />
        {error && <Alert variant="danger">{error}</Alert>}
      </form>
    </Modal>
  )
}

/** What was due and what was received for one demand, with a link to each receipt. Used on both payment screens. */
export default function PaymentDetailsModal({ schedule, onClose, allSchedules, canWaive = false, canReverse = false }: { schedule: any; onClose: () => void; allSchedules?: ScheduleWithPayments[]; canWaive?: boolean; canReverse?: boolean }) {
  const [reversing, setReversing] = useState<PaymentRow | null>(null)
  // One receipt can cover several demands (an excess went to the next ones): its whole amount, and what went to each demand
  const receiptOf = (pmt: PaymentRow) => {
    const amountOf = (p: Money) => Number(p.amount) + Number(p.gstPaid ?? 0) + Number(p.interestPaid ?? 0)
    const lines = (allSchedules ?? [schedule as ScheduleWithPayments]).flatMap((s) => (s.payments ?? []).filter((p) => !p.deletedAt && !isTdsPayment(p) && p.receiptNumber === pmt.receiptNumber).map((p) => ({ id: s.id, description: s.description, amount: amountOf(p) })))
    const mine = amountOf(pmt)
    return { total: lines.length > 1 ? lines.reduce((t, l) => t + l.amount, 0) : mine, mine, others: isTdsPayment(pmt) ? [] : lines.filter((l) => l.id !== schedule.id) }
  }
  const [waiving, setWaiving] = useState(false)
  const live = (schedule.payments ?? []).filter((p: any) => !p.deletedAt)
  // Stamp duty and registration are paid at the registration office: once the agreement is registered, the whole row counts as received
  const paidOutside = offlinePaid(schedule)
  const principalReceived = paidOutside ? Number(schedule.principalAmount) : live.reduce((a: number, p: Money) => a + Number(p.amount), 0)
  const gstReceived = paidOutside ? Number(schedule.gstAmount ?? 0) : live.reduce((a: number, p: Money) => a + Number(p.gstPaid ?? 0), 0)
  const interestReceived = live.reduce((a: number, p: Money) => a + Number(p.interestPaid ?? 0), 0)
  const received = principalReceived + gstReceived + interestReceived
  const interest = schedule.interestPolicy ? standingOfSchedule(schedule, schedule.interestPolicy) : null
  const showInterest = !!interest && (interest.accrued > 0 || interest.paid > 0 || interest.waived > 0)
  const principalBalance = Math.max(Number(schedule.principalAmount) - principalReceived, 0)
  const gstBalance = Math.max(Number(schedule.gstAmount ?? 0) - gstReceived, 0)

  return (
    <Modal title="Payment Details" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      {isOfflineCharge(schedule.description) && <Alert variant="info" className="mb-4">{OFFLINE_CHARGE_NOTE}</Alert>}
      <div className="kv-list mb-6">
        <div className="kv-row"><span className="kv-label">Description</span><span className="kv-value">{schedule.description}</span></div>
        <div className="kv-row"><span className="kv-label">Status</span><StatusBadge kind="schedule" status={schedule.status} /></div>
        <div className="kv-row"><span className="kv-label">Due Date</span><span className="kv-value font-medium">{dueDateText(schedule)}</span></div>
        <div className="kv-row"><span className="kv-label">Principal Amount</span><span className="kv-value font-medium">{formatCurrency(Number(schedule.principalAmount))}</span></div>
        <div className="kv-row"><span className="kv-label">GST Amount</span><span className="kv-value font-medium">{formatCurrency(Number(schedule.gstAmount ?? 0))}</span></div>
        <div className="kv-row"><span className="kv-label">Principal Received</span><span className="kv-value text-success">{formatCurrency(principalReceived)}</span></div>
        <div className="kv-row"><span className="kv-label">GST Received</span><span className="kv-value text-success">{formatCurrency(gstReceived)}</span></div>
        {showInterest && <div className="kv-row"><span className="kv-label">Interest Received</span><span className="kv-value text-success">{formatCurrency(interestReceived)}</span></div>}
        <div className="kv-row"><span className="kv-label">Total Received</span><span className="kv-value text-success">{formatCurrency(received)}</span></div>
        <div className="kv-row"><span className="kv-label">Principal Balance</span><span className={principalBalance > 0 ? 'kv-value font-medium text-danger' : 'kv-value font-medium'}>{formatCurrency(principalBalance)}</span></div>
        <div className="kv-row"><span className="kv-label">GST Balance</span><span className={gstBalance > 0 ? 'kv-value font-medium text-danger' : 'kv-value font-medium'}>{formatCurrency(gstBalance)}</span></div>
        <div className="kv-row"><span className="kv-label">Total Balance</span><span className={principalBalance + gstBalance > 0 ? 'kv-value font-bold text-danger' : 'kv-value font-bold'}>{formatCurrency(principalBalance + gstBalance)}</span></div>
      </div>

      {showInterest && interest && (
        <div className="mb-6">
          <h4 className="section-label mb-3">Interest on late payment</h4>
          <div className="kv-list">
            <div className="kv-row"><span className="kv-label">Accrued so far</span><span className="kv-value font-medium">{formatCurrency(interest.accrued)}</span></div>
            <div className="kv-row"><span className="kv-label">Paid</span><span className="kv-value text-success">{formatCurrency(interest.paid)}</span></div>
            {interest.waived > 0 && <div className="kv-row"><span className="kv-label">Waived</span><span className="kv-value">{formatCurrency(interest.waived)}</span></div>}
            <div className="kv-row"><span className="kv-label">Interest Outstanding</span><span className={interest.outstanding > 0 ? 'kv-value font-bold text-danger' : 'kv-value font-bold'}>{formatCurrency(interest.outstanding)}</span></div>
          </div>
          {canWaive && interest.outstanding > 0 && <div className="mt-3"><Button size="sm" onClick={() => setWaiving(true)}>Waive interest</Button></div>}
        </div>
      )}

      {live.length > 0 && (
        <div>
          <h4 className="section-label mb-3">Receipts</h4>
          <div className="stack">
            {live.map((pmt: any) => { const receipt = receiptOf(pmt); return (
              <div key={pmt.id} className="card-flat text-sm">
                <div className="flex justify-between items-center gap-3 wrap mb-1">
                  <span className="font-semibold">{formatCurrency(receipt.total)}{receipt.others.length > 0 && <span className="text-muted font-normal"> received in all</span>}</span>
                  <span className="row">
                    <span className="text-muted">{formatDate(pmt.paymentDate)}</span>
                    {!isTdsPayment(pmt) && <a href={pdfViewUrl(`/api/documents/preview/receipt?paymentId=${pmt.id}`)} target="_blank" rel="noreferrer" className="btn btn-secondary btn-xs">View Receipt</a>}
                  </span>
                </div>
                <div className="text-muted">
                  {paymentModeLabel(pmt.mode)}{pmt.referenceNumber ? ` · Ref: ${pmt.referenceNumber}` : ''}{isTdsPayment(pmt) ? ' · deducted by the buyer, no receipt' : ` · Receipt ${pmt.receiptNumber}`}
                </div>
                <div className="text-muted">{paymentKindLabel(pmt)}</div>
                {receipt.others.length > 0 && (
                  <ul className="charge-list mt-2">
                    <li><span>Adjusted against this milestone</span><span className="nowrap font-medium">{formatCurrency(receipt.mine)}</span></li>
                    {receipt.others.map((o) => <li key={o.id}><span>Adjusted against {o.description}</span><span className="nowrap font-medium">{formatCurrency(o.amount)}</span></li>)}
                  </ul>
                )}
                {Number(pmt.interestPaid ?? 0) > 0 && <div className="text-muted">of which interest {formatCurrency(Number(pmt.interestPaid))}</div>}
                {pmt.remark && <div className="italic text-secondary mt-2">&ldquo;{pmt.remark}&rdquo;</div>}
                {canReverse && <div className="mt-2"><Button size="sm" variant="danger" onClick={() => setReversing({ ...pmt, receiptTotal: receipt.total })}>Reverse</Button></div>}
              </div>
            )})}
          </div>
        </div>
      )}
      {reversing && <ReversePaymentDialog payment={reversing} onClose={() => setReversing(null)} onDone={() => { setReversing(null); onClose() }} />}
      {waiving && interest && <WaiveInterestDialog scheduleId={schedule.id} owed={interest.outstanding} onClose={() => setWaiving(false)} />}
    </Modal>
  )
}
