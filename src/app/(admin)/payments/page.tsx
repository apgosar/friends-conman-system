import { ReceiptText } from 'lucide-react'
import { prisma } from '@/lib/db'
import { auth } from '@/lib/auth'
import { can } from '@/lib/authz'
import TopNav from '@/components/layout/TopNav'
import { formatCurrency, formatDate } from '@/lib/format'
import { activeSale } from '@/lib/soft-delete'
import { chooseProject } from '@/lib/project-choice'
import ProjectFilter from '@/components/projects/ProjectFilter'
import { Badge, ButtonLink, Card, CardHeader, EmptyRow, PageHeader, Table, Td } from '@/components/ui'
import { PAYMENT_KIND_LABEL, type PaymentKind, paymentKindLabel, paymentModeLabel } from '@/lib/status'
import { MONEY_RECEIVED, RECEIVED_PARTS, receivedOf } from '@/lib/payments/received'

async function getPayments(projectId?: string) {
  return prisma.payment.findMany({
    where: { ...MONEY_RECEIVED, sale: { ...activeSale, projectId } },
    orderBy: { paymentDate: 'desc' },
    take: 100,
    include: {
      schedule: { select: { description: true } },
      sale: {
        include: {
          project: { select: { name: true } },
          unit: { select: { unitNumber: true } },
          buyers: { where: { isPrimary: true }, take: 1 },
        },
      },
      tdsRecord: true,
    },
  })
}

/** Oldest first: the buyer who has waited longest is checked first. */
async function getProofsToCheck(projectId?: string) {
  return prisma.paymentProof.findMany({
    where: { status: 'SENT', sale: { ...activeSale, projectId } },
    orderBy: { createdAt: 'asc' },
    include: { buyer: { select: { fullName: true } }, sale: { select: { id: true, project: { select: { name: true } }, unit: { select: { unitNumber: true } } } } },
  })
}

export default async function PaymentsPage(props: PageProps<'/payments'>) {
  const { projects, projectId } = await chooseProject((await props.searchParams).project)
  const canSeeProofs = can((await auth())?.user?.role, 'staff')
  const [payments, proofs, totals] = await Promise.all([
    getPayments(projectId),
    canSeeProofs ? getProofsToCheck(projectId) : [],
    prisma.payment.aggregate({ where: { ...MONEY_RECEIVED, sale: { ...activeSale, projectId } }, _sum: RECEIVED_PARTS, _count: true }),
  ])
  const totalCollected = receivedOf(totals._sum) // across every payment, not just the latest ones listed below

  return (
    <>
      <TopNav title="Payments" subtitle={<><strong>{formatCurrency(totalCollected)}</strong> in {totals._count} {totals._count === 1 ? 'payment' : 'payments'}{totals._count > payments.length && ` · showing the latest ${payments.length}`}</>} />
      <div className="admin-content">
        {projects.length > 1 && <PageHeader actions={<ProjectFilter projects={projects} />} />}
        {proofs.length > 0 && (
          <Card className="mb-6">
            <CardHeader title={`Payment proofs to check (${proofs.length})`} />
            <Table flush stack>
              <thead><tr><th>Sent on</th><th>Project</th><th>Unit</th><th>Buyer</th><th>For</th><th></th></tr></thead>
              <tbody>
                {proofs.map((p) => (
                  <tr key={p.id}>
                    <Td label="Sent on">{formatDate(p.createdAt)}</Td>
                    <Td label="Project" className="font-medium">{p.sale.project.name}</Td>
                    <Td label="Unit">{p.sale.unit.unitNumber}</Td>
                    <Td label="Buyer">{p.buyer?.fullName ?? '—'}</Td>
                    <Td label="For">{PAYMENT_KIND_LABEL[p.kind as PaymentKind]}</Td>
                    <Td label=""><ButtonLink href={`/sales/${p.sale.id}/payments`} size="sm">Check</ButtonLink></Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}

        <Card flush>
          <Table flush stack>
            <thead>
              <tr>
                <th>Receipt #</th><th>Project</th><th>Unit</th><th>Buyer</th>
                <th>Description</th><th>For</th><th>Mode</th><th>Reference</th>
                <th>Date</th><th>Amount</th><th>TDS</th><th></th>
              </tr>
            </thead>
            <tbody>
              {payments.length === 0 ? (
                <EmptyRow colSpan={12}>No payments recorded</EmptyRow>
              ) : payments.map((p) => (
                <tr key={p.id}>
                  <Td label="Receipt #"><Badge variant="primary">{p.receiptNumber}</Badge></Td>
                  <Td label="Project" className="font-medium">{p.sale?.project?.name}</Td>
                  <Td label="Unit">{p.sale?.unit?.unitNumber}</Td>
                  <Td label="Buyer">{p.sale?.buyers?.[0]?.fullName ?? '—'}</Td>
                  <Td label="Description" className="text-secondary">{p.schedule?.description}</Td>
                  <Td label="For">{paymentKindLabel(p)}</Td>
                  <Td label="Mode"><Badge>{paymentModeLabel(p.mode)}</Badge></Td>
                  <Td label="Reference" className="text-muted text-sm">{p.referenceNumber ?? '—'}</Td>
                  <Td label="Date" className="text-muted">{formatDate(p.paymentDate)}</Td>
                  <Td label="Amount" className="font-bold text-success">{formatCurrency(receivedOf(p))}</Td>
                  <Td label="TDS">
                    {p.tdsRecord ? (
                      <Badge variant={p.tdsRecord.status === 'CERTIFICATE_RECEIVED' ? 'success' : p.tdsRecord.status === 'DEPOSITED' ? 'info' : 'warning'}>
                        TDS {p.tdsRecord.status.replace(/_/g, ' ')}
                      </Badge>
                    ) : '—'}
                  </Td>
                  <Td label="">
                    {p.receiptPdfUrl ? (
                      <a href={p.receiptPdfUrl} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm"><ReceiptText /> Receipt</a>
                    ) : (
                      <ButtonLink href={`/sales/${p.saleId}/payments`} variant="ghost" size="sm">View</ButtonLink>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      </div>
    </>
  )
}
