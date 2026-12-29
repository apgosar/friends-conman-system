'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, CornerUpLeft, PenLine, X } from 'lucide-react'
import { Alert, Button, ButtonLink, Modal, TextareaField, useConfirm, useToast } from '@/components/ui'
import { errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'

export interface RequestActionsProps {
  id: string
  /** The version on the screen: if it changed since, approving is refused */
  version: number
  unit: string
  waiting: boolean
  /** An administrator, who may decide */
  canDecide: boolean
  /** The person who entered it */
  isOwn: boolean
}

type Asking = 'SEND_BACK' | 'REJECT'
const ASK: Record<Asking, { title: string; intro: string; label: string; button: string; done: string }> = {
  SEND_BACK: { title: 'Send back', intro: 'The person who entered it is told what to fix. The unit and parking stay on hold.', label: 'What needs to be fixed?', button: 'Send back', done: 'Sent back' },
  REJECT: { title: 'Reject this sale', intro: 'No sale is made, the unit and parking are free again, and the buyers’ details are removed. This cannot be undone.', label: 'Why is it rejected?', button: 'Reject sale', done: 'Rejected. The unit is available again' },
}

/** What can be done with a new sale that waits for approval, for the person looking at it. */
export default function RequestActions({ id, version, unit, waiting, canDecide, isOwn }: RequestActionsProps) {
  const router = useRouter()
  const toast = useToast()
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [noteError, setNoteError] = useState('')

  const act = async <T,>(work: () => Promise<T>, done: (result: T) => void, failed: (message: string) => void) => {
    setBusy(true)
    try {
      done(await work())
    } catch (err) {
      failed(errorMessage(err))
      router.refresh() // it may have been changed or decided by someone else meanwhile
    } finally {
      setBusy(false)
    }
  }

  const approve = async () => {
    const ok = await confirm({
      title: `Approve the sale of ${unit}?`,
      message: `The sale is made now and the unit becomes Booked. Nothing is sent to the buyers until you turn communication on.${isOwn ? ' You entered this sale yourself, and the record will say so.' : ''}`,
      confirmLabel: 'Approve',
    })
    if (!ok) return
    await act(
      () => fetchJson<{ data: { saleId: string; saleNumber: string } }>(`/api/sale-requests/${id}/decision`, jsonRequest('POST', { decision: 'APPROVE', version })),
      ({ data }) => { toast.success(`Approved. Sale ${data.saleNumber} is made`); router.push(`/sales/${data.saleId}`); router.refresh() },
      toast.error,
    )
  }

  const answer = async () => {
    if (!asking) return
    if (note.trim().length < 3) { setNoteError(asking === 'REJECT' ? 'Say why the sale is rejected' : 'Say what needs to be fixed'); return }
    await act(
      () => fetchJson(`/api/sale-requests/${id}/decision`, jsonRequest('POST', { decision: asking, note: note.trim() })),
      () => { toast.success(ASK[asking].done); setAsking(null); router.push('/sales/approvals'); router.refresh() },
      setError,
    )
  }

  const withdraw = async () => {
    const ok = await confirm({ title: 'Withdraw this sale?', message: 'It is no longer sent for approval, the unit and parking are free again, and the buyers’ details are removed.', confirmLabel: 'Withdraw', danger: true })
    if (!ok) return
    await act(() => fetchJson(`/api/sale-requests/${id}/withdraw`, jsonRequest('POST', {})), () => { toast.success('Withdrawn. The unit is available again'); router.push('/sales/approvals'); router.refresh() }, toast.error)
  }

  const open = (what: Asking) => { setNote(''); setError(''); setNoteError(''); setAsking(what) }
  const ask = asking && ASK[asking]
  return (
    <>
      {canDecide && waiting && <Button variant="primary" loading={busy && !asking} onClick={approve}><Check /> Approve</Button>}
      {(canDecide || isOwn) && <ButtonLink href={`/sales/approvals/${id}/edit`} variant={canDecide && waiting ? 'secondary' : 'primary'}><PenLine /> {isOwn && !waiting ? 'Fix and send again' : 'Correct'}</ButtonLink>}
      {canDecide && waiting && <Button disabled={busy} onClick={() => open('SEND_BACK')}><CornerUpLeft /> Send back</Button>}
      {canDecide && <Button variant="ghost" className="text-danger" disabled={busy} onClick={() => open('REJECT')}><X /> Reject</Button>}
      {isOwn && !canDecide && <Button variant="ghost" className="text-danger" disabled={busy} onClick={withdraw}><X /> Withdraw</Button>}

      {ask && (
        <Modal
          title={ask.title}
          subtitle={`Unit ${unit}`}
          onClose={() => setAsking(null)}
          dismissible={!busy}
          footer={<><Button disabled={busy} onClick={() => setAsking(null)}>Cancel</Button><Button variant={asking === 'REJECT' ? 'danger' : 'primary'} loading={busy} onClick={answer}>{ask.button}</Button></>}
        >
          {error && <Alert variant="danger" className="mb-4">{error}</Alert>}
          <p className="text-secondary mb-4">{ask.intro}</p>
          <TextareaField label={ask.label} required rows={3} maxLength={500} value={note} error={noteError || undefined} onChange={(e) => { setNote(e.target.value); setNoteError('') }} />
        </Modal>
      )}
    </>
  )
}
