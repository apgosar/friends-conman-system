import { apiError, apiServerError } from '@/lib/api-error'
import { floorLabel } from '@/lib/building-structure'
import { NextRequest } from 'next/server'
import { requireRole } from '@/lib/guard'
import { prisma } from '@/lib/db'
import { activeSale } from '@/lib/soft-delete'
import { formatDate } from '@/lib/format'
import { MONEY_RECEIVED, receivedOf } from '@/lib/payments/received'
import { byUnitNumber } from '@/lib/sort'
import { fromPaise, toPaise } from '@/lib/money'
import { closureReasonLabel, paidOnSale, refundStanding, shownSaleStatus } from '@/lib/sales/closing'
import { SALE_STATUS } from '@/lib/status'

function escapeCsv(val: any): string {
  if (val === null || val === undefined) return ''
  const str = String(val)
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

function toCsv(headers: string[], rows: string[][]): string {
  return [headers.map(escapeCsv).join(','), ...rows.map(r => r.map(escapeCsv).join(','))].join('\n')
}

// GET /api/reports/export?type=sales|payments|inventory|refunds
export async function GET(req: NextRequest) {
  const guard = await requireRole('admin')
  if ('error' in guard) return guard.error

  const type = new URL(req.url).searchParams.get('type') ?? 'sales'

  try {
    let csv = ''
    let filename = ''

    if (type === 'sales') {
      filename = 'sales_book.csv'
      const sales = await prisma.sale.findMany({
        where: activeSale,
        include: {
          project: { select: { name: true } },
          unit: { select: { unitNumber: true, configuration: true } },
          buyers: { where: { isPrimary: true }, take: 1 },
        },
        orderBy: { createdAt: 'desc' },
      })
      const headers = ['Sale #', 'Date', 'Project', 'Unit', 'Configuration', 'Buyer Name', 'Buyer Email', 'Buyer Phone', 'Agreement Value', 'GST', 'Total', 'Booking Amount', 'Status']
      const rows = sales.map(s => [
        s.saleNumber,
        formatDate(s.createdAt),
        s.project.name,
        s.unit?.unitNumber ?? '',
        s.unit?.configuration ?? '',
        s.buyers[0]?.fullName ?? '',
        s.buyers[0]?.email ?? '',
        s.buyers[0]?.whatsappNumber ?? '',
        String(s.agreementValue ?? 0),
        String(s.gstAmount ?? 0),
        String((s.agreementValue ?? 0) + (s.gstAmount ?? 0)),
        String(s.bookingAmount ?? 0),
        s.status,
      ])
      csv = toCsv(headers, rows)
    }

    else if (type === 'payments') {
      filename = 'payment_ledger.csv'
      // Payment model has: scheduleId, saleId, amount, gstPaid, mode, referenceNumber, bankName, remark, paymentDate, receiptNumber
      // We join with sale and schedule via separate queries for simplicity
      const payments = await prisma.payment.findMany({
        where: MONEY_RECEIVED,
        include: {
          sale: {
            include: {
              project: { select: { name: true } },
              unit: { select: { unitNumber: true } },
              buyers: { where: { isPrimary: true }, take: 1 },
            },
          },
          schedule: { select: { description: true } },
        },
        orderBy: { paymentDate: 'desc' },
      })
      const headers = ['Receipt #', 'Payment Date', 'Project', 'Unit', 'Buyer', 'Milestone', 'Principal', 'GST Paid', 'Interest Paid', 'Total', 'Mode', 'Reference #', 'Bank']
      const rows = payments.map(p => [
        p.receiptNumber ?? '',
        formatDate(p.paymentDate),
        p.sale.project.name,
        p.sale.unit?.unitNumber ?? '',
        p.sale.buyers[0]?.fullName ?? '',
        p.schedule?.description ?? '',
        String(p.amount),
        String(p.gstPaid ?? 0),
        String(p.interestPaid ?? 0),
        String(receivedOf(p)),
        p.mode ?? '',
        p.referenceNumber ?? '',
        p.bankName ?? '',
      ])
      csv = toCsv(headers, rows)
    }

    else if (type === 'inventory') {
      filename = 'inventory_list.csv'
      const units = await prisma.unit.findMany({
        include: {
          floor: {
            include: {
              wing: {
                include: { project: { select: { name: true, singleWing: true } } }
              }
            }
          }
        },
        orderBy: { unitNumber: 'asc' },
      })
      units.sort(byUnitNumber)
      const headers = ['Project', 'Wing', 'Floor', 'Unit #', 'Configuration', 'Carpet Area (sqft)', 'Built-up Area (sqft)', 'Base Price/sqft', 'Total Value', 'Status']
      const rows = units.map(u => {
        const wing = u.floor.wing
        const project = wing.project
        const totalValue = (u.carpetAreaSqft ?? 0) * (u.basePricePerSqft ?? 0)
        return [
          project.name,
          project.singleWing ? '' : wing.name, // a single-wing project has no wings
          floorLabel(u.floor.floorNumber),
          u.unitNumber,
          u.configuration,
          String(u.carpetAreaSqft ?? ''),
          String(u.builtupAreaSqft ?? ''),
          String(u.basePricePerSqft ?? ''),
          String(totalValue),
          u.status,
        ]
      })
      csv = toCsv(headers, rows)
    }

    else if (type === 'refunds') {
      filename = 'cancellations_and_refunds.csv'
      const sales = await prisma.sale.findMany({
        where: { deletedAt: null, closure: { isNot: null } },
        include: {
          project: { select: { name: true } },
          unit: { select: { unitNumber: true } },
          buyers: { where: { isPrimary: true }, take: 1 },
          payments: { where: { deletedAt: null } },
          closure: { include: { newSale: { select: { saleNumber: true, unit: { select: { unitNumber: true } } } } } },
          refunds: true,
        },
        orderBy: { closure: { closedOn: 'desc' } },
      })
      const headers = ['Sale #', 'Project', 'Unit', 'Buyer', 'Status', 'Closed On', 'Reason', 'Note', 'New Sale #', 'New Unit', 'Received', 'Kept', 'Moved to New Unit', 'To Refund', 'Refunded', 'Left to Refund', 'TDS']
      const rows = sales.map((s) => {
        const closure = s.closure!
        const paid = paidOnSale(s.payments)
        const standing = refundStanding(closure, s.refunds)
        const stays = fromPaise(toPaise(paid.total) - toPaise(standing.agreed))
        const switched = closure.kind === 'SWITCHED'
        return [
          s.saleNumber,
          s.project.name,
          s.unit.unitNumber,
          s.buyers[0]?.fullName ?? '',
          SALE_STATUS[shownSaleStatus(s)].label,
          formatDate(closure.closedOn),
          closureReasonLabel(closure.reason),
          closure.note ?? '',
          closure.newSale?.saleNumber ?? '',
          closure.newSale?.unit.unitNumber ?? '',
          String(paid.total),
          String(switched ? 0 : stays),
          String(switched ? stays : 0),
          String(standing.agreed),
          String(standing.paid),
          String(standing.left),
          String(paid.tds),
        ]
      })
      csv = toCsv(headers, rows)
    }

    else {
      return apiError('invalid', 'Unknown export type')
    }

    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    })
  } catch (err) {
    return apiServerError(err, 'reports/export')
  }
}
