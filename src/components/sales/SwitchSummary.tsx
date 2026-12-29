import { Card, CardHeader, Table, Td } from '@/components/ui'
import { formatCurrency } from '@/lib/format'
import { sumRupees } from '@/lib/money'
import type { PaidOnSale } from '@/lib/sales/closing'
import type { SwitchPreview } from '@/lib/sales/switch-preview'

/** The price of a unit, in the parts a buyer pays. `charges`: parking, other charges, stamp duty and registration. */
export interface UnitPrice { price: number; gst: number; charges: number }

/** The sale a buyer switches away from, as the switch screen needs it. Buyers and parking come beside it, as for editing a sale. */
export interface SwitchedSale {
  saleId: string
  saleNumber: string
  unitId: string
  unitNumber: string
  cost: UnitPrice
  paid: PaidOnSale
  /** Late interest that was never paid: it ends with the switch */
  unpaidInterest: number
}

/** Before a switch is confirmed: the old and the new unit side by side, and what happens to the money. */
export default function SwitchSummary({ from, unitNumber, cost, preview }: { from: SwitchedSale; unitNumber: string; cost: UnitPrice; preview: SwitchPreview }) {
  const totalOf = (c: UnitPrice) => sumRupees([c.price, c.gst, c.charges])
  const rows: [string, number, number][] = [['Agreement value', from.cost.price, cost.price], ['GST', from.cost.gst, cost.gst], ['Parking, other charges, stamp duty and registration', from.cost.charges, cost.charges]]
  const refund = sumRupees([preview.refundPrincipal, preview.refundGst])
  const money = (label: string, value: string, note?: string, strong = false) => (
    <div className="kv-row"><span className="kv-label">{label}{note && <span className="block text-sm text-muted">{note}</span>}</span><span className={strong ? 'kv-value font-bold' : 'kv-value'}>{value}</span></div>
  )
  return (
    <Card className="mb-4">
      <CardHeader title={`From ${from.unitNumber} to ${unitNumber}`} />
      <Table stack="narrow" flush className="mb-4">
        <thead><tr><th>Price</th><th className="text-right">{from.unitNumber} (now)</th><th className="text-right">{unitNumber} (new)</th></tr></thead>
        <tbody>
          {rows.map(([label, before, after]) => (
            <tr key={label}>
              <Td className="font-medium">{label}</Td>
              <Td label={`${from.unitNumber} (now)`} className="text-right nowrap">{formatCurrency(before)}</Td>
              <Td label={`${unitNumber} (new)`} className="text-right nowrap">{formatCurrency(after)}</Td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-bold">
            <Td>Total</Td>
            <Td label={`${from.unitNumber} (now)`} className="text-right nowrap">{formatCurrency(totalOf(from.cost))}</Td>
            <Td label={`${unitNumber} (new)`} className="text-right nowrap">{formatCurrency(totalOf(cost))}</Td>
          </tr>
        </tfoot>
      </Table>
      <div className="kv-list">
        {money('Payments that move across', formatCurrency(preview.moving), preview.moving > 0 ? 'With their own dates, banks and receipt numbers' : undefined, true)}
        {preview.tds > 0 && money('TDS that moves across', formatCurrency(preview.tds))}
        {refund > 0 && money('To refund to the buyer', formatCurrency(refund), `They paid more than ${unitNumber} costs: principal ${formatCurrency(preview.refundPrincipal)}, GST ${formatCurrency(preview.refundGst)}`, true)}
        {from.unpaidInterest > 0 && money(`Unpaid late interest on ${from.unitNumber}`, formatCurrency(from.unpaidInterest), 'Ends with the switch: it is not asked for any more')}
        {money('Due now on the new unit', formatCurrency(preview.dueNow), undefined, true)}
        {preview.next && money('Next to pay', formatCurrency(preview.next.amount), preview.next.description)}
        {money('Still to pay in all', formatCurrency(preview.toPay), 'Without stamp duty and registration, which are paid at the registration office')}
      </div>
    </Card>
  )
}
