'use client'

import { useState, type ComponentProps, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { Alert, Button, ButtonLink, Modal } from '@/components/ui'
import { formatCurrency, formatDate } from '@/lib/format'
import { sumRupees } from '@/lib/money'
import { bookingDemandOf } from '@/lib/payment-plans'
import { receiptsForAgreement } from '@/lib/payments/agreement-payments'
import { RecordPaymentDialog, outstandingOf, takesPayments } from './RecordPaymentModal'

const LISTED = 4

/** A sale's demands with their payments, as the payment dialog takes them */
export type Demands = ComponentProps<typeof RecordPaymentDialog>['schedules']

/**
 * Payment first, then the agreement: an agreement lists the payments recorded before it is made, so one made too early names the
 * booking amount with no receipt behind it. This says what the agreement would list (`notice`), asks before one is made with no
 * payment (`beforeAgreement(make)`), and records the payment (`dialogs`, put once on the page). A reminder, never a block, and only
 * where a payment can still be recorded. `active`: an administrator (nobody else records payments) and a sale that is not closed.
 */
export function useAgreementPayments({ saleId, schedules, active, onRecorded }: { saleId: string; schedules: Demands; active: boolean; onRecorded: () => void }) {
  const [recording, setRecording] = useState(false)
  const [make, setMake] = useState<(() => void) | null>(null)
  const receipts = receiptsForAgreement(schedules)
  const canRecord = active && schedules.filter(takesPayments).some((s) => { const o = outstandingOf(s); return o.principal + o.gst + o.interest > 0.005 })
  const needed = canRecord && receipts.length === 0

  const beforeAgreement = (generate: () => void) => (needed ? setMake(() => generate) : generate())
  const record = () => { setMake(null); setRecording(true) }

  let notice: ReactNode = null
  if (needed) {
    notice = (
      <Alert variant="warning" title="Record the payment first, so the draft agreement includes it">
        No payment is recorded for this sale yet.
        <div className="mt-3"><Button size="sm" variant="primary" onClick={record}>Record payment</Button></div>
      </Alert>
    )
  } else if (active && receipts.length > 0) {
    const hidden = receipts.length - LISTED
    notice = (
      <Alert variant="success" title={`The agreement will list ${receipts.length === 1 ? 'this payment' : `${receipts.length} payments, ${formatCurrency(sumRupees(receipts.map((r) => r.amount)))} in all`}`}>
        <ul className="charge-list">
          {receipts.slice(0, LISTED).map((r) => (
            <li key={r.id} className="flex-wrap"><span>{r.kind}<span className="block text-xs">{[formatDate(r.date), r.mode, r.bank].filter(Boolean).join(' · ')}</span></span><span className="nowrap">{formatCurrency(r.amount)}</span></li>
          ))}
        </ul>
        {hidden > 0 && <div className="text-sm mt-2">and {hidden} more</div>}
        {canRecord && <div className="mt-3"><Button size="sm" onClick={record}><Plus /> Record another</Button></div>}
      </Alert>
    )
  }

  const dialogs = (
    <>
      {make && (
        <Modal
          title="No payment is recorded yet"
          onClose={() => setMake(null)}
          footer={
            <>
              <Button onClick={() => { const generate = make; setMake(null); generate() }}>Generate without payment</Button>
              <Button variant="primary" onClick={record}>Record payment</Button>
            </>
          }
        >
          <p className="mb-0">The agreement lists the payments recorded before it is made. If you record the booking payment first, the draft will include it.</p>
        </Modal>
      )}
      {recording && (
        <RecordPaymentDialog schedules={schedules} saleId={saleId} initialScheduleId={bookingDemandOf(schedules)?.id} onClose={() => setRecording(false)} onSaved={onRecorded} />
      )}
    </>
  )
  return { needed, notice, beforeAgreement, dialogs }
}

/** The reminder on the page of a sale with no payment and no agreement. Once a payment is recorded from it, it leads on to the agreement. */
export default function AgreementPaymentReminder({ saleId, schedules }: { saleId: string; schedules: Demands }) {
  const router = useRouter()
  const [recorded, setRecorded] = useState(false)
  const { needed, notice, dialogs } = useAgreementPayments({ saleId, schedules, active: true, onRecorded: () => { setRecorded(true); router.refresh() } })
  if (!needed && !recorded) return null
  return (
    <div className="mb-6">
      {notice}
      {!needed && <div className="mt-3"><ButtonLink href={`/sales/${saleId}/documents`} variant="primary">Make the agreement</ButtonLink></div>}
      {dialogs}
    </div>
  )
}
