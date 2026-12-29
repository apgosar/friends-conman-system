import { prisma } from '@/lib/db'
import { auth } from '@/lib/auth'
import { can } from '@/lib/authz'
import type { BankAccount } from '@/lib/bank-accounts'
import { notFound } from 'next/navigation'
import TopNav from '@/components/layout/TopNav'
import EditProjectForm from '@/components/projects/EditProjectForm'
import EditProjectTabs from '@/components/projects/EditProjectTabs'
import BackToProject from '@/components/projects/BackToProject'
import { PageHeader } from '@/components/ui'
import OtherChargesPanel from '@/components/projects/OtherChargesPanel'
import InterestPanel from '@/components/projects/InterestPanel'
import ParkingFieldsPanel from '@/components/projects/ParkingFieldsPanel'
import BankAccountsPanel from '@/components/projects/BankAccountsPanel'
import ElevationPanel from '@/components/projects/ElevationPanel'
import { plain } from '@/lib/plain'

export default async function EditProjectPage(props: PageProps<'/projects/[id]/edit'>) {
  const { id } = await props.params
  const project = await prisma.project.findUnique({ where: { id } })
  if (!project) notFound()
  const charges = await prisma.projectCharge.findMany({ where: { projectId: id }, orderBy: { sequence: 'asc' } })
  // The configurations of the project's units (1BHK, 2BHK...): a charge can be for one of them only
  const configurations = (await prisma.unit.findMany({ where: { floor: { wing: { projectId: id } }, category: { not: 'COMMON' } }, distinct: ['configuration'], select: { configuration: true }, orderBy: { configuration: 'asc' } })).map((u) => u.configuration)
  const parkingFields = await prisma.parkingField.findMany({ where: { projectId: id }, orderBy: { sequence: 'asc' } })
  const companies = await prisma.company.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, contactNumbers: true } })

  const canEditBank = can((await auth())?.user?.role, 'superadmin')
  const bankAccounts = canEditBank ? await prisma.projectBankAccount.findMany({ where: { projectId: id }, orderBy: { sequence: 'asc' }, select: { paidInto: true, accountName: true, bankName: true, accountNumber: true, ifsc: true } }) : []

  return (
    <>
      <TopNav title="Edit Project" subtitle={project.name} />
      <div className="admin-content">
        <PageHeader actions={<BackToProject projectId={id} />} />
        <EditProjectTabs
          details={<EditProjectForm project={plain(project)} companies={companies} />}
          parking={<ParkingFieldsPanel projectId={id} initial={parkingFields.map((f) => ({ name: f.name, key: f.key }))} />}
          interest={
            <InterestPanel
              projectId={id}
              initial={{ interestEnabled: project.interestEnabled, interestRatePercent: project.interestRatePercent, interestGraceDays: project.interestGraceDays, interestDefaultOrder: project.interestDefaultOrder, interestOnDemand: project.interestOnDemand }}
            />
          }
          charges={
            <OtherChargesPanel
              projectId={id}
              initial={charges.map((c) => ({ name: c.name, amountType: c.amountType as 'FIXED' | 'PER_SQFT' | 'AS_DETERMINED', amount: c.amountType === 'AS_DETERMINED' ? '' : String(c.amount), appliesTo: c.appliesTo as 'BOTH' | 'RESIDENTIAL' | 'COMMERCIAL', configuration: c.configuration ?? '', gstPercent: c.gstPercent ? String(c.gstPercent) : '' }))}
              configurations={configurations}
            />
          }
          bank={canEditBank ? <BankAccountsPanel projectId={id} initial={bankAccounts as BankAccount[]} /> : undefined}
          elevation={
            <ElevationPanel
              projectId={id}
              initialUrl={project.elevationImageUrl}
              initialPlinthPercent={project.elevationPlinthPercent}
              initialRoofPercent={project.elevationRoofPercent}
            />
          }
        />
      </div>
    </>
  )
}
