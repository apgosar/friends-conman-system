'use client'

import { ClipboardCheck } from 'lucide-react'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardHeader, SwitchField, useToast } from '@/components/ui'
import { errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'

export interface ApprovalProject { id: string; name: string; saleApproval: boolean; waiting: number }

/** Which projects ask for every new sale to be approved by an administrator. Off for a new project. */
export default function SaleApprovalCard({ projects }: { projects: ApprovalProject[] }) {
  const router = useRouter()
  const toast = useToast()
  const [rows, setRows] = useState(projects)
  const [busy, setBusy] = useState<string | null>(null)

  if (rows.length === 0) return null

  const set = async (project: ApprovalProject, enabled: boolean) => {
    const show = (saleApproval: boolean) => setRows((prev) => prev.map((p) => (p.id === project.id ? { ...p, saleApproval } : p)))
    setBusy(project.id)
    show(enabled)
    try {
      await fetchJson(`/api/projects/${project.id}/sale-approval`, jsonRequest('PUT', { enabled }))
      toast.success(enabled ? `New sales of ${project.name} now wait for approval` : `New sales of ${project.name} no longer need approval`)
      router.refresh() // the menu shows Approvals only when a project uses it
    } catch (err) {
      show(!enabled)
      toast.error(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card>
      <CardHeader title={<><ClipboardCheck /> Sale Approval</>} />
      <p className="text-secondary mb-4">
        When it is on for a project, every new sale waits until an administrator has checked and approved it, and people with a Sales login can enter new sales too.
        The unit is on hold meanwhile, and nothing is sent to the buyers.
      </p>
      <div className="flex dir-col gap-2">
        {rows.map((p) => (
          <div key={p.id} className="detail-tile flex items-center justify-between gap-3 wrap">
            <div>
              <div className="font-medium">{p.name}</div>
              {p.waiting > 0 && !p.saleApproval && <div className="text-sm text-muted">{p.waiting === 1 ? '1 sale entered earlier still waits' : `${p.waiting} sales entered earlier still wait`} for approval</div>}
            </div>
            <SwitchField onLabel="Approval needed" offLabel="No approval" aria-label={`Approval of new sales in ${p.name}`} checked={p.saleApproval} disabled={busy === p.id} onChange={(e) => set(p, e.target.checked)} />
          </div>
        ))}
      </div>
    </Card>
  )
}
