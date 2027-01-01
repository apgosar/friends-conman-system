import { prisma } from '@/lib/db'
import { notFound } from 'next/navigation'
import TopNav from '@/components/layout/TopNav'
import PaymentProofs from '@/components/sales/PaymentProofs'
import PaymentScheduleRow from '@/components/sales/PaymentScheduleRow'
import { plain } from '@/lib/plain'
import { auth } from '@/lib/auth'
import { can } from '@/lib/authz'
import { withInterestPolicy } from '@/lib/interest'
import { SCHEDULE_ORDER } from '@/lib/payment-plans'
import { MOVED_FROM } from '@/lib/payments/move-payments'
import { demandsOfClosedSale } from '@/lib/sales/closing'
import type { PaymentKind } from '@/lib/status'
import { BackLink, Card, EmptyState, PageHeader, Table } from '@/components/ui'

export default async function SalePaymentsPage(props: PageProps<'/sales/[id]/payments'>) {
  const { id } = await props.params
  const role = (await auth())?.user?.role
  const canRecord = can(role, 'admin')
  const canReverse = can(role, 'superadmin')
  const canSeeProofs = can(role, 'staff') // as the files themselves (/api/files)
  const sale = await prisma.sale.findUnique({
    where: { id },
    include: {
      unit: true,
      project: true,
      paymentSchedules: {
        include: { milestone: true, payments: { include: { movedFrom: MOVED_FROM } }, interestWaivers: true },
        orderBy: SCHEDULE_ORDER
      },
      paymentProofs: { orderBy: { createdAt: 'desc' }, include: { buyer: { select: { fullName: true } } } },
    }
  })
  
  if (!sale) notFound()
  const closed = sale.status === 'CANCELLED' || !!sale.deletedAt
  const demands = plain(sale.paymentSchedules)
  const schedulesWithPolicy = closed ? demandsOfClosedSale(demands) : withInterestPolicy(demands, sale.project)

  return (
    <>
      <TopNav title={`Payments: ${sale.saleNumber}`} subtitle={`Unit ${sale.unit.unitNumber}`} />
      <div className="admin-content">
        <PageHeader subtitle="Track demands and receipts" actions={<BackLink href={`/sales/${id}`}>Back to Sale</BackLink>} />

        {canSeeProofs && sale.paymentProofs.length > 0 && (
          <PaymentProofs
            proofs={sale.paymentProofs.map((p) => ({ id: p.id, kind: p.kind as PaymentKind, status: p.status, fileUrl: p.fileUrl, buyerName: p.buyer?.fullName ?? null, sentOn: p.createdAt.toISOString(), reason: p.reason, receiptNumber: p.receiptNumber }))}
            schedules={schedulesWithPolicy}
            saleId={sale.id}
            canRecord={canRecord}
          />
        )}

        <Card flush>
          {sale.paymentSchedules.length === 0 ? (
            <EmptyState>No payment schedule defined</EmptyState>
          ) : (
            <Table flush stack>
              <thead>
                <tr><th>Description</th><th>Status</th><th>Due Date</th><th>Principal Due</th><th>GST Due</th><th>Total Received</th>{canRecord && <th>Actions</th>}</tr>
              </thead>
              <tbody>
                {schedulesWithPolicy.map((schedule) => <PaymentScheduleRow key={schedule.id} schedule={schedule} allSchedules={schedulesWithPolicy} saleId={sale.id} canRecord={canRecord} canWaive={canRecord && !closed} canReverse={canReverse && !closed} />)}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </>
  )
}
