import { auth } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { OUTSTANDING_SCHEDULE_STATUSES } from '@/lib/status'
import { formatCurrency } from '@/lib/format'
import { inProject } from '@/lib/dashboard/links'
import { dueDateText, isOfflineCharge } from '@/lib/payment-plans'
import { chooseProject } from '@/lib/project-choice'
import ProjectFilter from '@/components/projects/ProjectFilter'
import TopNav from '@/components/layout/TopNav'
import { redirect } from 'next/navigation'
import { activeSale } from '@/lib/soft-delete'
import { agingBucket, AGING_BUCKETS, AGING_LABEL, daysOverdue, outstandingAmount, outstandingOf, OUTSTANDING_PAYMENTS } from '@/lib/receivables'
import { sumRupees } from '@/lib/money'
import { BackLink, Badge, ButtonLink, Card, CardHeader, EmptyState, PageHeader, Table, Td } from '@/components/ui'

export default async function ReceivablesPage(props: PageProps<'/receivables'>) {
  const session = await auth()
  if (!session) redirect('/login')
  const { bucket: rawBucket, project } = await props.searchParams // searchParams is a promise in this version of Next.js
  const bucket = AGING_BUCKETS.find((b) => b === rawBucket)
  const { projects, projectId } = await chooseProject(project)
  const now = new Date()

  // 1. Fetch all unpaid schedules (stamp duty and registration are paid outside this application: never outstanding here)
  const allSchedules = (await prisma.paymentSchedule.findMany({
    where: { status: { in: OUTSTANDING_SCHEDULE_STATUSES }, sale: { ...activeSale, projectId } },
    include: {
      payments: OUTSTANDING_PAYMENTS,
      sale: {
        include: {
          unit: { select: { unitNumber: true } },
          buyers: { where: { isPrimary: true }, take: 1 },
          project: { select: { name: true } },
        }
      },
      milestone: { select: { name: true } }
    },
    orderBy: { dueDate: 'asc' }
  })).filter((s) => !isOfflineCharge(s.description) && outstandingOf(s).total > 0)

  // 2. Filter by bucket logic
  const filtered = bucket ? allSchedules.filter((s) => agingBucket(daysOverdue(s, now)) === bucket) : allSchedules
  const pageTitle = bucket ? `Receivables: ${AGING_LABEL[bucket]}` : 'All Receivables'

  // 3. Compute total
  const totalAmount = sumRupees(filtered.map(outstandingAmount))

  return (
    <>
      <TopNav title={pageTitle} subtitle={`${filtered.length} pending demands`} />
      <div className="admin-content">
        <PageHeader actions={<><ProjectFilter projects={projects} /><BackLink href={inProject('/dashboard', projectId)}>Back to Dashboard</BackLink></>} />

        <Card flush>
          <div className="p-5 pb-0">
            <CardHeader title="Demands" actions={<span className="font-semibold text-brand">Total: {formatCurrency(totalAmount)}</span>} />
          </div>

          {filtered.length === 0 ? (
            <EmptyState>{bucket ? 'No payments in this group' : 'Nothing to collect right now'}</EmptyState>
          ) : (
            <Table flush stack>
              <thead>
                <tr><th>Project</th><th>Unit</th><th>Buyer</th><th>Description</th><th>Due Date</th><th>Days Overdue</th><th className="text-right">Outstanding</th><th>Action</th></tr>
              </thead>
              <tbody>
                {filtered.map(s => {
                  const daysPast = daysOverdue(s, now)
                  const amt = outstandingAmount(s)
                  const lateness = daysPast > 30 ? 'danger' : daysPast > 15 ? 'orange' : 'warning'
                  return (
                    <tr key={s.id}>
                      <Td label="Project">{s.sale?.project?.name}</Td>
                      <Td label="Unit" className="font-medium">{s.sale?.unit?.unitNumber}</Td>
                      <Td label="Buyer">{s.sale?.buyers[0]?.fullName || '-'}</Td>
                      <Td label="Description" className="text-secondary">{s.description || s.milestone?.name}</Td>
                      <Td label="Due date" className="text-muted">{dueDateText(s)}</Td>
                      <Td label="Overdue">{daysPast > 0 ? <Badge variant={lateness}>{daysPast} {daysPast === 1 ? 'day' : 'days'}</Badge> : <Badge variant="success">Not late</Badge>}</Td>
                      <Td label="Outstanding" className="text-right font-semibold">{formatCurrency(amt)}</Td>
                      <Td label=""><ButtonLink href={`/sales/${s.saleId}`} variant="primary" size="sm">View Sale</ButtonLink></Td>
                    </tr>
                  )
                })}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </>
  )
}
