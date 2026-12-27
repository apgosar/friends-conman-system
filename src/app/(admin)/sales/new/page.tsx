import { redirect } from 'next/navigation'
import { prisma } from '@/lib/db'
import { auth } from '@/lib/auth'
import { FALLBACK_PATH, can } from '@/lib/authz'
import TopNav from '@/components/layout/TopNav'
import NewSaleForm from '@/components/sales/NewSaleForm'
import { loadSaleFormProjects } from '@/lib/sales/form-projects'
import { OPEN_REQUEST } from '@/lib/sales/holds'

/** Enter a new sale: an administrator for any project, anyone else on the staff for the projects whose new sales wait for approval. */
export default async function NewSalePage(props: PageProps<'/sales/new'>) {
  const session = await auth()
  const admin = can(session?.user?.role, 'admin')
  const projectData = can(session?.user?.role, 'staff') ? await loadSaleFormProjects({ approvalOnly: !admin }) : []
  if (!admin && projectData.length === 0) redirect(FALLBACK_PATH)
  const listed = (projectId: string) => projectData.some((p) => p.id === projectId)

  const { inquiryId, unitId } = await props.searchParams
  const inquiry = typeof inquiryId === 'string'
    ? await prisma.inquiry.findUnique({
        where: { id: inquiryId },
        include: { unit: { include: { floor: { include: { wing: true } } } } },
      })
    : null
  // Only an open inquiry on a unit that has no sale yet can be converted
  const convertible = inquiry && inquiry.status === 'OPEN' && listed(inquiry.unit.floor.wing.projectId) ? inquiry : null

  const prefill = convertible
    ? {
        inquiryId: convertible.id,
        projectId: convertible.unit.floor.wing.projectId,
        unitId: convertible.unitId,
        agreementValue: convertible.agreementValue,
        carParking: convertible.parkingIncluded,
        buyerName: convertible.customerName,
        mobileNumber: convertible.mobileNumber,
      }
    : null

  // From a unit on the project page: start with its project and the unit already chosen (only while it is still unsold)
  const chosenUnit = !prefill && typeof unitId === 'string'
    ? await prisma.unit.findFirst({
        where: { id: unitId, status: { in: ['AVAILABLE', 'INQUIRY_RECEIVED'] }, requests: { none: OPEN_REQUEST } },
        select: { id: true, floor: { select: { wing: { select: { projectId: true } } } } },
      })
    : null
  const preselect = chosenUnit && listed(chosenUnit.floor.wing.projectId) ? { projectId: chosenUnit.floor.wing.projectId, unitId: chosenUnit.id } : null

  return (
    <>
      <TopNav title="New Sale" subtitle={prefill ? `Converting inquiry from ${convertible!.customerName}` : 'Create a fresh or redevelopment sale'} />
      <div className="admin-content">
        <NewSaleForm projects={projectData} prefill={prefill} preselect={preselect} admin={admin} />
      </div>
    </>
  )
}
