import { notFound, redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { can } from '@/lib/authz'
import TopNav from '@/components/layout/TopNav'
import NewSaleForm from '@/components/sales/NewSaleForm'
import { editingRequest } from '@/lib/sales/editing-sale'
import { loadSaleFormProjects } from '@/lib/sales/form-projects'
import { loadRequest } from '@/lib/sales/request-view'

/** Correct a new sale that waits for approval: the New Sale screens with what was entered. Its own unit and parking can be kept. */
export default async function CorrectSalePage(props: PageProps<'/sales/approvals/[id]/edit'>) {
  const [session, { id }] = await Promise.all([auth(), props.params])
  const user = session?.user
  const loaded = user && can(user.role, 'staff') ? await loadRequest(id, user) : null
  if (!user || !loaded) notFound()
  const { request, sale } = loaded
  if (!sale) redirect(`/sales/approvals/${id}`) // decided meanwhile: there is nothing to correct any more

  const projects = await loadSaleFormProjects({ projectId: request.projectId, unitId: request.unitId, requestId: id })
  return (
    <>
      <TopNav title="Correct New Sale" subtitle={`${request.project.name} · ${request.unit.unitNumber}`} />
      <div className="admin-content">
        <NewSaleForm projects={projects} editing={editingRequest(request, sale.form, sale.charges, request.project.gstRatePercent)} admin={can(user.role, 'admin')} />
      </div>
    </>
  )
}
