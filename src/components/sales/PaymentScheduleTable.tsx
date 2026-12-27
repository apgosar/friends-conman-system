'use client'

import { TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { StatusBadge, Table } from '@/components/ui'
import { formatCurrency } from '@/lib/format'
import { sumRupees } from '@/lib/money'
import { dueDateText, isOfflineCharge } from '@/lib/payment-plans'
import { OFFLINE_CHARGE_SHORT_NOTE, offlinePaid } from '@/lib/sale-summary'
import PaymentDetailsModal from './PaymentDetailsModal'

/**
 * A sale's demands with what has been paid on each, and their totals (the same total as the Sale Details and the Payment
 * Summary). Stamp duty and registration are paid outside the app: once the agreement is registered they show as paid.
 * Click a row for the receipts.
 */
export default function PaymentScheduleTable({ schedules, canWaive = false, canReverse = false }: { schedules: any[]; canWaive?: boolean; canReverse?: boolean }) {
  const [selected, setSelected] = useState<any | null>(null)
  const paidOf = (s: any) => {
    if (offlinePaid(s)) return { principal: Number(s.principalAmount), gst: Number(s.gstAmount ?? 0) }
    const live = (s.payments ?? []).filter((p: any) => !p.deletedAt)
    return { principal: sumRupees(live.map((p: any) => p.amount)), gst: sumRupees(live.map((p: any) => p.gstPaid)) }
  }
  const paidRows = schedules.map(paidOf)
  const totals = {
    principal: sumRupees(schedules.map((s) => s.principalAmount)),
    gst: sumRupees(schedules.map((s) => s.gstAmount)),
    interest: sumRupees(schedules.map((s) => s.interestAmount)),
    principalPaid: sumRupees(paidRows.map((p) => p.principal)),
    gstPaid: sumRupees(paidRows.map((p) => p.gst)),
  }
  const saleTotal = sumRupees([totals.principal, totals.gst])

  return (
    <>
      <Table flush>
        <thead>
          <tr>
            <th>Description</th><th>Principal</th><th>GST</th>
            <th>Interest</th><th>Due Date</th><th>Status</th><th>Principal Paid</th><th>GST Paid</th>
          </tr>
        </thead>
        <tbody>
          {schedules.map((s) => {
            const { principal: paid, gst: gstPaid } = paidOf(s)
            const isOverdue = s.dueDate && new Date(s.dueDate) < new Date() && s.status !== 'PAID' && s.status !== 'CLOSED'

            return (
              <tr key={s.id} className={isOverdue ? 'row-overdue cursor-pointer' : 'cursor-pointer'} onClick={() => setSelected(s)}>
                <td className="font-medium">
                  {s.description}
                  {isOfflineCharge(s.description) && <div className="text-sm text-muted font-normal">{OFFLINE_CHARGE_SHORT_NOTE}</div>}
                </td>
                <td>{formatCurrency(Number(s.principalAmount))}</td>
                <td>{formatCurrency(Number(s.gstAmount))}</td>
                <td className={Number(s.interestAmount) > 0 ? 'text-danger' : 'text-muted'}>
                  {Number(s.interestAmount) > 0 ? formatCurrency(Number(s.interestAmount)) : '—'}
                </td>
                <td className={isOverdue ? 'text-danger font-bold' : 'text-muted'}>
                  {dueDateText(s)} {isOverdue && <TriangleAlert aria-label="Overdue" />}
                </td>
                <td><StatusBadge kind="schedule" status={s.status} /></td>
                <td className="text-success font-semibold">{paid > 0 ? formatCurrency(paid) : '—'}</td>
                <td className="text-success font-semibold">{gstPaid > 0 ? formatCurrency(gstPaid) : '—'}</td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr className="font-bold">
            <td>Total</td>
            <td>{formatCurrency(totals.principal)}</td>
            <td>{formatCurrency(totals.gst)}</td>
            <td className={totals.interest > 0 ? 'text-danger' : 'text-muted'}>{totals.interest > 0 ? formatCurrency(totals.interest) : '—'}</td>
            <td colSpan={2} className="text-muted font-normal">Sale total {formatCurrency(saleTotal)}</td>
            <td className="text-success">{formatCurrency(totals.principalPaid)}</td>
            <td className="text-success">{formatCurrency(totals.gstPaid)}</td>
          </tr>
        </tfoot>
      </Table>

      {selected && <PaymentDetailsModal schedule={selected} allSchedules={schedules} canWaive={canWaive} canReverse={canReverse} onClose={() => setSelected(null)} />}
    </>
  )
}
