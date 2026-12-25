'use client'

import { Upload } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { type FormEvent, useState } from 'react'
import { Alert, Button, Input, Modal, RadioGroupField, useToast } from '@/components/ui'
import { errorMessage, fetchJson } from '@/lib/client/api'
import { PROOF_ACCEPT, PROOF_MAX_BYTES, PROOF_TOO_LARGE } from '@/lib/payment-proofs'
import type { PortalHomeSummary } from '@/lib/portal/home-summary'
import { PAYMENT_KIND_LABEL, PAYMENT_KINDS, type PaymentKind } from '@/lib/status'
import type { PortalDashboardProps } from './PortalDashboard'

interface UploadProofProps { sale: PortalDashboardProps['sale']; payNow: PortalHomeSummary['payNow'] }

/** The button on the Payments tab. How to pay opens the same dialog. */
export default function UploadProof(props: UploadProofProps) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button onClick={() => setOpen(true)}><Upload aria-hidden="true" /> Upload payment proof</Button>
      {open && <UploadProofModal {...props} onClose={() => setOpen(false)} />}
    </>
  )
}

/** A file, and whether it is for the principal or the GST: nothing else is asked. */
export function UploadProofModal({ sale, payNow, onClose }: UploadProofProps & { onClose: () => void }) {
  const router = useRouter()
  const toast = useToast()
  const due = PAYMENT_KINDS.filter((k) => payNow.byKind[k].exact > 0)
  // Chosen already only when there is one thing to pay: a guess here would send the office to the wrong account
  const [kind, setKind] = useState<PaymentKind | ''>(due.length === 1 ? due[0] : '')
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!kind) return setError('Choose whether this is for principal or GST')
    if (!file) return setError('Choose the file to send')
    if (file.size > PROOF_MAX_BYTES) return setError(PROOF_TOO_LARGE)
    setError('')
    setSending(true)
    try {
      const body = new FormData()
      body.append('kind', kind)
      body.append('file', file)
      await fetchJson(`/api/portal/sales/${sale.id}/payment-proofs`, { method: 'POST', body })
      toast.success('Payment proof sent. The office will check it')
      onClose()
      router.refresh()
    } catch (err) {
      setError(errorMessage(err))
      setSending(false)
    }
  }

  return (
    <Modal
      title="Upload payment proof"
      onClose={onClose}
      dismissible={!sending}
      footer={
        <>
          <Button onClick={onClose} disabled={sending}>Cancel</Button>
          <Button type="submit" form="payment-proof-form" variant="primary" loading={sending}>Send to office</Button>
        </>
      }
    >
      <form id="payment-proof-form" className="stack" onSubmit={submit}>
        <RadioGroupField
          label="What is this payment for?"
          name="proof-kind"
          wrapperClassName="form-group-static"
          value={kind}
          onChange={(v) => { setKind(v as PaymentKind); setError('') }}
          options={PAYMENT_KINDS.map((k) => ({ value: k, label: PAYMENT_KIND_LABEL[k] }))}
          hint="If you paid both, send one proof for each"
        />
        <div className="form-group form-group-static">
          <label className="form-label" htmlFor="payment-proof-file">Screenshot, photo or PDF of the payment</label>
          <Input id="payment-proof-file" type="file" accept={PROOF_ACCEPT} onChange={(e) => { setFile(e.target.files?.[0] ?? null); setError('') }} />
          <span className="form-hint">Up to 8 MB. Make sure the amount and the bank reference (UTR) can be read</span>
        </div>
        {error && <Alert variant="danger">{error}</Alert>}
      </form>
    </Modal>
  )
}
