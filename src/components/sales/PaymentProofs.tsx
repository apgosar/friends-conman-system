'use client'

import { Eye } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { type FormEvent, useState } from 'react'
import { Alert, Button, ButtonLink, Card, CardHeader, Modal, StatusBadge, Table, Td, TextareaField, useConfirm, useToast } from '@/components/ui'
import { errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'
import { formatDate } from '@/lib/format'
import type { ProofDecision } from '@/lib/payment-proofs'
import { PAYMENT_KIND_LABEL, type PaymentKind } from '@/lib/status'
import { RecordPaymentDialog } from './RecordPaymentModal'

export interface ProofRow { id: string; kind: PaymentKind; status: string; fileUrl: string; buyerName: string | null; sentOn: string; reason: string | null; receiptNumber: string | null }

const answer = (id: string, decision: ProofDecision) => fetchJson(`/api/payment-proofs/${id}`, jsonRequest('PATCH', decision))

/**
 * The proofs of payment the buyers of a sale sent from the Customer Portal. Look at the file, then record the payment from
 * it, say it is recorded already, or do not accept it with a reason (which the buyer sees). A proof changes no amount by itself.
 */
export default function PaymentProofs({ proofs, schedules, saleId, canRecord }: { proofs: ProofRow[]; schedules: any[]; saleId: string; canRecord: boolean }) {
  const router = useRouter()
  const toast = useToast()
  const confirm = useConfirm()
  const [recording, setRecording] = useState<ProofRow | null>(null)
  const [refusing, setRefusing] = useState<ProofRow | null>(null)
  const waiting = proofs.filter((p) => p.status === 'SENT').length

  const alreadyRecorded = async (p: ProofRow) => {
    if (!(await confirm({ title: 'Is this payment recorded already?', message: 'The buyer will see this proof as received. No payment is recorded now.', confirmLabel: 'Yes, already recorded' }))) return
    try {
      await answer(p.id, { status: 'RECORDED' })
      toast.success('Payment proof marked as recorded')
      router.refresh()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  return (
    <Card className="mb-6">
      <CardHeader title={waiting > 0 ? `Payment proofs from buyers (${waiting} ${canRecord ? 'to check' : 'waiting for an administrator'})` : 'Payment proofs from buyers'} />
      <Table flush stack="tablet">
        <thead><tr><th>Sent on</th><th>Buyer</th><th>For</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>
          {proofs.map((p) => (
            <tr key={p.id}>
              <Td label="Sent on" className="nowrap">{formatDate(p.sentOn)}</Td>
              <Td label="Buyer">{p.buyerName ?? '—'}</Td>
              <Td label="For">{PAYMENT_KIND_LABEL[p.kind]}</Td>
              <Td label="Status">
                <StatusBadge kind="proof" status={p.status} />
                {(p.reason || p.receiptNumber) && <div className="text-sm text-muted mt-1">{p.reason ?? p.receiptNumber}</div>}
              </Td>
              <Td label="">
                <div className="row">
                  <ButtonLink href={p.fileUrl} target="_blank" rel="noreferrer" size="sm"><Eye aria-hidden="true" /> View</ButtonLink>
                  {canRecord && p.status === 'SENT' && (
                    <>
                      <Button size="sm" variant="primary" onClick={() => setRecording(p)}>Record Payment</Button>
                      <Button size="sm" variant="ghost" onClick={() => void alreadyRecorded(p)}>Already recorded</Button>
                      <Button size="sm" variant="ghost" className="text-danger" onClick={() => setRefusing(p)}>Do not accept</Button>
                    </>
                  )}
                </div>
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
      {recording && <RecordPaymentDialog schedules={schedules} saleId={saleId} proof={recording} onClose={() => setRecording(null)} />}
      {refusing && <RefuseDialog proof={refusing} onClose={() => setRefusing(null)} />}
    </Card>
  )
}

function RefuseDialog({ proof, onClose }: { proof: ProofRow; onClose: () => void }) {
  const router = useRouter()
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (reason.trim().length < 3) return setError('Write the reason. The buyer sees it')
    setLoading(true)
    setError('')
    try {
      await answer(proof.id, { status: 'REJECTED', reason })
      toast.success('Payment proof not accepted. The buyer can see the reason')
      onClose()
      router.refresh()
    } catch (err) {
      setError(errorMessage(err))
      setLoading(false)
    }
  }

  return (
    <Modal
      title="Do not accept this proof"
      onClose={onClose}
      dismissible={!loading}
      footer={<><Button onClick={onClose} disabled={loading}>Cancel</Button><Button type="submit" form="refuse-proof-form" variant="danger" loading={loading}>Do not accept</Button></>}
    >
      <form id="refuse-proof-form" className="stack" onSubmit={submit}>
        <TextareaField label="Reason" value={reason} maxLength={300} onChange={(e) => { setReason(e.target.value); setError('') }} placeholder="e.g. The bank reference cannot be read. Please send it again" hint="The buyer sees this in the Customer Portal" />
        {error && <Alert variant="danger">{error}</Alert>}
      </form>
    </Modal>
  )
}
