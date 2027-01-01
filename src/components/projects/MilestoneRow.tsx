'use client'

import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { Alert, Button, ButtonLink, Modal, StatusBadge, Td, useToast } from '@/components/ui'
import { errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'
import { formatDate } from '@/lib/format'
import { can, canOpenFile } from '@/lib/authz'

export default function MilestoneRow({ m }: { m: any }) {
  const router = useRouter()
  const toast = useToast()
  const { data: session } = useSession()
  const isSuperAdmin = can(session?.user?.role, 'superadmin')
  const canComplete = can(session?.user?.role, 'admin')

  const [loading, setLoading] = useState(false)
  const [showComplete, setShowComplete] = useState(false)
  const [showUncomplete, setShowUncomplete] = useState(false)
  const [showDelete, setShowDelete] = useState(false)
  const [certificateFile, setCertificateFile] = useState<File | null>(null)
  /** Set once the milestone is complete: how many demand letters are being sent in the background */
  const [sending, setSending] = useState<number | null>(null)

  const handleDelete = async () => {
    setLoading(true)
    try {
      await fetchJson(`/api/milestones/${m.id}`, { method: 'DELETE' })
      setShowDelete(false)
      toast.success('Milestone deleted')
      router.refresh()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  const handleUncomplete = async () => {
    setLoading(true)
    try {
      await fetchJson(`/api/milestones/${m.id}/uncomplete`, { method: 'POST' })
      setShowUncomplete(false)
      toast.success('Milestone is no longer marked complete')
      router.refresh()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  const handleComplete = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!certificateFile) return toast.error('Choose the architect completion certificate')
    setLoading(true)
    try {
      const formData = new FormData()
      formData.append('file', certificateFile)
      const upload = await fetchJson('/api/upload', { method: 'POST', body: formData })
      const done = await fetchJson(`/api/milestones/${m.id}/complete`, jsonRequest('POST', { architectCertificateUrl: upload.url }))
      router.refresh()
      if (done.messages > 0) {
        setSending(done.messages) // the dialog says the letters are on their way and where to follow them
      } else {
        setShowComplete(false)
        toast.success('Milestone marked complete')
      }
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  return (
    <tr>
      <Td label="#" className="font-semibold">{m.sequence}</Td>
      <Td label="Milestone" className="font-medium">{m.name}</Td>
      <Td label="Status">
        <StatusBadge kind="milestone" status={m.status} />
      </Td>
      <Td label="Planned" className="text-muted">{m.plannedDate ? formatDate(m.plannedDate) : '—'}</Td>
      <Td label="Actual" className="text-muted">{m.actualDate ? formatDate(m.actualDate) : '—'}</Td>
      <Td label="">
        <div className="milestone-actions">
          {m.architectCertificateUrl ? canOpenFile(session?.user?.role, m.architectCertificateUrl) && (
            <a href={m.architectCertificateUrl} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">View certificate</a>
          ) : (
            <span className="text-muted text-sm milestone-actions-note">No certificate</span>
          )}
          {m.status !== 'COMPLETED' && canComplete ? <Button size="sm" onClick={() => setShowComplete(true)}>Mark Complete</Button> : m.status === 'COMPLETED' && isSuperAdmin ? <Button size="sm" onClick={() => setShowUncomplete(true)}>Uncomplete</Button> : <span />}
          {isSuperAdmin ? <Button size="sm" variant="danger" onClick={() => setShowDelete(true)}><Trash2 /> Delete</Button> : <span />}
        </div>

        {showComplete && sending !== null && (
          <Modal
            title="Milestone marked complete"
            subtitle={m.name}
            onClose={() => { setShowComplete(false); setSending(null) }}
            footer={
              <>
                <Button onClick={() => { setShowComplete(false); setSending(null) }}>Close</Button>
                <ButtonLink href="/communications" variant="primary">Open Communications</ButtonLink>
              </>
            }
          >
            <Alert variant="success">
              {sending === 1 ? '1 demand letter is' : `${sending} demand letters are`} being sent to the buyers. You can check their status in Communications.
            </Alert>
          </Modal>
        )}
        {showComplete && sending === null && (
          <Modal
            title="Complete milestone"
            subtitle={m.name}
            dismissible={!loading}
            onClose={() => setShowComplete(false)}
            footer={
              <>
                <Button onClick={() => setShowComplete(false)} disabled={loading}>Cancel</Button>
                <Button type="submit" form="complete-milestone-form" variant="primary" loading={loading} disabled={!certificateFile}>Submit and complete</Button>
              </>
            }
          >
            <form id="complete-milestone-form" onSubmit={handleComplete} className="form-group form-group-static">
              <label className="form-label" htmlFor="certificate-file">Architect completion certificate (PDF or image)<span className="form-required" aria-hidden="true">*</span></label>
              <input id="certificate-file" type="file" required accept=".pdf,image/*" className="form-input" onChange={(e) => setCertificateFile(e.target.files?.[0] ?? null)} />
              <span className="form-hint">Upload the signed completion certificate from the architect.</span>
            </form>
          </Modal>
        )}

        {showUncomplete && (
          <Modal
            title="Uncomplete milestone"
            subtitle={m.name}
            dismissible={!loading}
            onClose={() => setShowUncomplete(false)}
            footer={
              <>
                <Button onClick={() => setShowUncomplete(false)} disabled={loading}>Cancel</Button>
                <Button variant="danger" loading={loading} onClick={handleUncomplete}>Uncomplete milestone</Button>
              </>
            }
          >
            <p className="mb-4">Take this milestone back from Completed?</p>
            <Alert variant="warning">
              The demands raised for this milestone go back to not yet raised, and the architect certificate is cleared. Demand letters already sent to buyers cannot be taken back. If payments have been recorded against any of these demands, this is blocked.
            </Alert>
          </Modal>
        )}

        {showDelete && (
          <Modal
            title="Delete milestone"
            subtitle={m.name}
            dismissible={!loading}
            onClose={() => setShowDelete(false)}
            footer={
              <>
                <Button onClick={() => setShowDelete(false)} disabled={loading}>Cancel</Button>
                <Button variant="danger" loading={loading} onClick={handleDelete}>Delete milestone</Button>
              </>
            }
          >
            <p className="mb-4">Delete this milestone?</p>
            <Alert variant="warning">
              This also deletes all <strong>pending payment schedules (demand letters)</strong> generated for this milestone across all sales. If payments have already been recorded against them, the delete is blocked to keep the financial records intact.
            </Alert>
          </Modal>
        )}
      </Td>
    </tr>
  )
}
