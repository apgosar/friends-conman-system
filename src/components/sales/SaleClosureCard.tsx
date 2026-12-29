import Link from 'next/link'
import { Card, CardHeader, Table, Td } from '@/components/ui'
import { formatCurrency, formatDate } from '@/lib/format'
import { fromPaise, sumRupees, toPaise } from '@/lib/money'
import { closureReasonLabel, paidOnSale, refundStanding, shareOfPrice, type PaidRow } from '@/lib/sales/closing'
import { PAYMENT_KIND_LABEL, paymentModeLabel, type PaymentKind } from '@/lib/status'
import { RecordRefundButton, ReverseRefundButton } from './Refunds'

interface RefundRow { id: string; refundNumber: string; kind: string; amount: unknown; refundDate: Date; mode: string; bankName: string | null; referenceNumber: string | null; remark: string | null; deletedAt: Date | null }

export interface SaleClosureCardProps {
  saleId: string
  closure: { kind: string; closedOn: Date; reason: string; note: string | null; refundPrincipal: unknown; refundGst: unknown; newSale: { id: string; saleNumber: string; unit: { unitNumber: string } } | null }
  refunds: RefundRow[]
  payments: PaidRow[]
  /** The agreement value of the sale that ended */
  price: number
  closedBy: string | null
  canRecord: boolean
  canReverse: boolean
}

/**
 * How a sale ended: cancelled, or closed because the buyer switched to another unit. When, why and by whom, where the money that was
 * received went (kept or moved, and what goes back to the buyer), and each refund that was paid.
 */
export default function SaleClosureCard({ saleId, closure, refunds, payments, price, closedBy, canRecord, canReverse }: SaleClosureCardProps) {
  const switched = closure.kind === 'SWITCHED'
  const paid = paidOnSale(payments)
  const standing = refundStanding(closure, refunds)
  const rows = standing.lines.map((l) => {
    const received = l.kind === 'GST' ? paid.gst : paid.principal
    return { ...l, received, stays: fromPaise(toPaise(received) - toPaise(l.agreed)) }
  })
  const stays = sumRupees(rows.map((r) => r.stays))
  const live = refunds.filter((r) => !r.deletedAt)
  const refunding = standing.agreed > 0
  const newUnit = closure.newSale && <Link href={`/sales/${closure.newSale.id}`}>{closure.newSale.unit.unitNumber} ({closure.newSale.saleNumber})</Link>

  return (
    <Card className="mb-6">
      <CardHeader
        title={switched ? 'Switched to another unit' : 'Sale cancelled'}
        actions={canRecord && standing.left > 0 ? <RecordRefundButton saleId={saleId} lines={standing.lines} /> : undefined}
      />
      <p className="mt-0 mb-1">
        {switched ? <>Moved to {newUnit ?? 'another unit'}</> : 'Cancelled'} on {formatDate(closure.closedOn)}{closedBy && ` by ${closedBy}`}. {switched ? 'The old unit' : 'The unit'} went back on sale.
      </p>
      {!switched && <p className="mt-0 mb-1">Reason: <strong>{closureReasonLabel(closure.reason)}</strong></p>}
      {closure.note && <p className="mt-0 mb-1 italic text-secondary">&ldquo;{closure.note}&rdquo;</p>}

      {paid.total > 0 ? (
        <Table stack={refunding ? 'tablet' : true} flush className="mt-3">
          <thead>
            <tr>
              <th>Part</th><th className="text-right">Received</th><th className="text-right">{switched ? 'Moved to the new unit' : 'Kept by you'}</th>
              {refunding && <><th className="text-right">To refund</th><th className="text-right">Refunded</th><th className="text-right">Still to refund</th></>}
            </tr>
          </thead>
          <tbody>
            {[...rows.map((r) => ({ ...r, label: PAYMENT_KIND_LABEL[r.kind], total: false })), { ...standing, label: 'Total', received: paid.total, stays, total: true }].map((r) => (
              <tr key={r.label} className={r.total ? 'font-bold' : undefined}>
                <Td className={r.total ? undefined : 'font-medium'}>{r.label}</Td>
                <Td label="Received" className="text-right nowrap">{formatCurrency(r.received)}</Td>
                <Td label={switched ? 'Moved to the new unit' : 'Kept by you'} className="text-right nowrap">{formatCurrency(r.stays)}</Td>
                {refunding && (
                  <>
                    <Td label="To refund" className="text-right nowrap">{formatCurrency(r.agreed)}</Td>
                    <Td label="Refunded" className="text-right nowrap text-success">{formatCurrency(r.paid)}</Td>
                    <Td label="Still to refund" className={`text-right nowrap ${r.left > 0 ? 'text-danger' : ''}`}>{formatCurrency(r.left)}</Td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </Table>
      ) : <p className="mt-0 mb-0 text-secondary">Nothing was received on this sale.</p>}

      <div className="flex dir-col gap-1 text-sm text-muted mt-3">
        {!switched && stays > 0 && <div>You keep {formatCurrency(stays)}, {shareOfPrice(stays, price)}</div>}
        {paid.tds > 0 && <div>{switched ? `${formatCurrency(paid.tds)} of TDS went along to the new unit` : `${formatCurrency(paid.tds)} of TDS is not part of this: the buyer paid it to the government`}</div>}
        {refunding && standing.left === 0 && <div className="text-success">Everything that was agreed has been refunded</div>}
      </div>

      {live.length > 0 && (
        <>
          <h4 className="section-label mt-4 mb-3">Refunds paid</h4>
          <Table stack flush>
            <thead><tr><th>Refund #</th><th>Date</th><th>For</th><th>Paid by</th><th className="text-right">Amount</th>{canReverse && <th aria-label="Reverse" />}</tr></thead>
            <tbody>
              {live.map((r) => (
                <tr key={r.id}>
                  <Td label="Refund #" className="font-medium">{r.refundNumber}</Td>
                  <Td label="Date">{formatDate(r.refundDate)}</Td>
                  <Td label="For">{PAYMENT_KIND_LABEL[r.kind as PaymentKind]}</Td>
                  <Td label="Paid by">
                    <div>{[paymentModeLabel(r.mode), r.bankName, r.referenceNumber && `Ref: ${r.referenceNumber}`].filter(Boolean).join(' · ')}</div>
                    {r.remark && <div className="text-sm text-muted">{r.remark}</div>}
                  </Td>
                  <Td label="Amount" className="text-right nowrap font-semibold">{formatCurrency(Number(r.amount))}</Td>
                  {canReverse && <Td label="" className="text-right"><ReverseRefundButton id={r.id} refundNumber={r.refundNumber} amount={Number(r.amount)} /></Td>}
                </tr>
              ))}
            </tbody>
          </Table>
        </>
      )}
    </Card>
  )
}
