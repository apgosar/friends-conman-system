'use client'

import { useState, type ReactNode } from 'react'
import { Alert, Button, Modal, TextField } from '@/components/ui'
import { errorMessage } from '@/lib/client/api'

export interface ReasonDialogProps {
  title: string
  subtitle?: ReactNode
  /** What happens when it is confirmed */
  warning: ReactNode
  placeholder: string
  /** What to say when no reason was given: "Give the reason for ..." */
  missing: string
  confirmLabel: string
  /** Does the work with the reason. What it throws is shown in the dialog, which stays open */
  onConfirm: (reason: string) => Promise<void>
  onClose: () => void
}

/** Before money that was recorded is taken back: what will happen, and the reason, which goes into the audit log. */
export default function ReasonDialog({ title, subtitle, warning, placeholder, missing, confirmLabel, onConfirm, onClose }: ReasonDialogProps) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (reason.trim().length < 3) return setError(missing)
    setLoading(true)
    try {
      await onConfirm(reason)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      dismissible={!loading}
      footer={<><Button onClick={onClose} disabled={loading}>Cancel</Button><Button type="submit" form="reason-form" variant="danger" loading={loading}>{confirmLabel}</Button></>}
    >
      <form id="reason-form" className="stack" onSubmit={submit}>
        <Alert variant="warning">{warning}</Alert>
        <TextField label="Reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder={placeholder} />
        {error && <Alert variant="danger">{error}</Alert>}
      </form>
    </Modal>
  )
}
