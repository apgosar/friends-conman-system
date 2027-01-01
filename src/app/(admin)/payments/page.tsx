import { ReceiptText } from 'lucide-react'
import { prisma } from '@/lib/db'
import { auth } from '@/lib/auth'
import { can, canOpenFile } from '@/lib/authz'
import TopNav from '@/components/layout/TopNav'
import { formatCurrency, formatDate } from '@/lib/format'
import { activeSale } from '@/lib/soft-delete'
import { chooseProject } from '@/lib/project-choice'
import ProjectFilter from '@/components/projects/ProjectFilter'
import { Badge, ButtonLink, Card, CardHeader, EmptyRow, PageHeader, Table, Td } from '@/components/ui'
import { PAYMENT_KIND_LABEL, type PaymentKind, paymentKindLabel, paymentModeLabel } from '@/lib/status'
import { moneyReceivedIn, RECEIVED_PARTS, receivedOf, refundsPaidIn } from '@/lib/payments/received'
import { refundsToPay } from '@/lib/payments/refund'

const LATEST_REFUNDS = 10

async function getPayments(projectId?: string) {
  return prisma.payment.findMany({
    where: moneyReceivedIn(projectId),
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

const getRefunds = (projectId?: string) => prisma.refund.findMany({
  where: refundsPaidIn(projectId),
  orderBy: [{ refundDate: 'desc' }, { createdAt: 'desc' }],
  take: LATEST_REFUNDS,
  include: { sale: { select: { project: { select: { name: true } }, unit: { select: { unitNumber: true } }, buyers: { where: { isPrimary: true }, take: 1, select: { fullName: true } } } } },
})

export default async function PaymentsPage(props: PageProps<'/payments'>) {
  const { projects, projectId } = await chooseProject((await props.searchParams).project)
  const role = (await auth())?.user?.role
  const canSeeProofs = can(role, 'staff')
  const canRecord = can(role, 'admin')
  const [payments, proofs, totals, toRefund, refunds, refunded] = await Promise.all([
    getPayments(projectId),
    canSeeProofs ? getProofsToCheck(projectId) : [],
    prisma.payment.aggregate({ where: moneyReceivedIn(projectId), _sum: RECEIVED_PARTS, _count: true }),
    refundsToPay(projectId),
    getRefunds(projectId),
    prisma.refund.aggregate({ where: refundsPaidIn(projectId), _sum: { amount: true }, _count: true }),
  ])
  const totalRefunded = Number(refunded._sum.amount ?? 0)
  const totalCollected = receivedOf(totals._sum) // across every payment, not just the latest ones listed below

  return (
    <>
      <TopNav title="Payments" subtitle={<><strong>{formatCurrency(totalCollected)}</strong> in {totals._count} {totals._count === 1 ? 'payment' : 'payments'}{totals._count > payments.length && ` · showing the latest ${payments.length}`}</>} />
      <div className="admin-content">
        {projects.length > 1 && <PageHeader actions={<ProjectFilter projects={projects} />} />}
        {proofs.length > 0 && (
          <Card className="mb-6">
            <CardHeader title={`Payment proofs ${canRecord ? 'to check' : 'waiting for an administrator'} (${proofs.length})`} />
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
                    <Td label=""><ButtonLink href={`/sales/${p.sale.id}/payments`} size="sm">{canRecord ? 'Check' : 'View'}</ButtonLink></Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}

        {toRefund.length > 0 && (
          <Card className="mb-6">
            <CardHeader title={`Refunds to pay (${toRefund.length})`} />
            <Table flush stack>
              <thead><tr><th>Closed on</th><th>Project</th><th>Unit</th><th>Buyer</th><th className="text-right">To refund</th><th className="text-right">Refunded</th><th className="text-right">Still to refund</th><th></th></tr></thead>
              <tbody>
                {toRefund.map((r) => (
                  <tr key={r.saleId}>
                    <Td label="Closed on">{formatDate(r.closedOn)}</Td>
                    <Td label="Project" className="font-medium">{r.sale.project.name}</Td>
                    <Td label="Unit">{r.sale.unit.unitNumber}</Td>
                    <Td label="Buyer">{r.sale.buyers[0]?.fullName ?? '—'}</Td>
                    <Td label="To refund" className="text-right nowrap">{formatCurrency(r.standing.agreed)}</Td>
                    <Td label="Refunded" className="text-right nowrap">{formatCurrency(r.standing.paid)}</Td>
                    <Td label="Still to refund" className="text-right nowrap font-semibold text-danger">{formatCurrency(r.standing.left)}</Td>
                    <Td label=""><ButtonLink href={`/sales/${r.saleId}`} size="sm">Open</ButtonLink></Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}

        {refunds.length > 0 && (
          <Card className="mb-6">
            <CardHeader title={refunded._count > refunds.length ? `Refunds paid (latest ${refunds.length} of ${refunded._count})` : `Refunds paid (${refunded._count})`} actions={<span className="text-sm"><strong>{formatCurrency(totalRefunded)}</strong> in all</span>} />
            <Table flush stack>
              <thead><tr><th>Refund #</th><th>Project</th><th>Unit</th><th>Buyer</th><th>For</th><th>Mode</th><th>Reference</th><th>Date</th><th className="text-right">Amount</th><th></th></tr></thead>
              <tbody>
                {refunds.map((r) => (
                  <tr key={r.id}>
                    <Td label="Refund #"><Badge>{r.refundNumber}</Badge></Td>
                    <Td label="Project" className="font-medium">{r.sale.project.name}</Td>
                    <Td label="Unit">{r.sale.unit.unitNumber}</Td>
                    <Td label="Buyer">{r.sale.buyers[0]?.fullName ?? '—'}</Td>
                    <Td label="For">{PAYMENT_KIND_LABEL[r.kind as PaymentKind]}</Td>
                    <Td label="Mode"><Badge>{paymentModeLabel(r.mode)}</Badge></Td>
                    <Td label="Reference" className="text-muted text-sm">{r.referenceNumber ?? '—'}</Td>
                    <Td label="Date" className="text-muted">{formatDate(r.refundDate)}</Td>
                    <Td label="Amount" className="text-right nowrap font-bold">{formatCurrency(Number(r.amount))}</Td>
                    <Td label=""><ButtonLink href={`/sales/${r.saleId}`} variant="ghost" size="sm">View</ButtonLink></Td>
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
                    {p.receiptPdfUrl && canOpenFile(role, p.receiptPdfUrl) ? (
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
