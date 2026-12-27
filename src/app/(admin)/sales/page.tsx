import { Plus } from 'lucide-react'
import { prisma } from '@/lib/db'
import { auth } from '@/lib/auth'
import { mayEnterSale } from '@/lib/authz'
import { RECEIVED_PAYMENTS, receiptCount } from '@/lib/payments/receipt-count'
import TopNav from '@/components/layout/TopNav'
import { formatCurrency, formatDate } from '@/lib/format'
import ClickableRow from '@/components/sales/ClickableRow'
import SalesFilters from '@/components/sales/SalesFilters'
import { shownSaleStatus } from '@/lib/sales/closing'
import { activeSale } from '@/lib/soft-delete'
import type { Prisma } from '@prisma/client'
import { Badge, ButtonLink, Card, EmptyRow, PageHeader, StatusBadge, Table, Td } from '@/components/ui'

/** ?status=… in the address: the sales that go on, and the two ways a sale ends. */
const STATUS_FILTER: Record<string, Prisma.SaleWhereInput> = {
  active: activeSale,
  cancelled: { status: 'CANCELLED', closure: { isNot: { kind: 'SWITCHED' } } },
  switched: { closure: { is: { kind: 'SWITCHED' } } },
}

/**
 * The sales to list: all of them, or those whose flat number, sale number or any buyer's name contains the search
 * (ignoring case), and/or in one project, and/or active, cancelled or switched.
 */
async function getSales(q: string, projectId: string, status: string) {
  const where: Prisma.SaleWhereInput = { ...STATUS_FILTER[status], deletedAt: null }
  if (projectId) where.projectId = projectId
  if (q) {
    where.OR = [
      { unit: { unitNumber: { contains: q, mode: 'insensitive' } } },
      { saleNumber: { contains: q, mode: 'insensitive' } },
      { buyers: { some: { fullName: { contains: q, mode: 'insensitive' } } } },
    ]
  }
  return prisma.sale.findMany({
    where,
    include: {
      project: { select: { name: true } },
      unit: { select: { unitNumber: true, configuration: true } },
      buyers: { where: { isPrimary: true }, take: 1 },
      payments: RECEIVED_PAYMENTS,
      closure: { select: { kind: true } },
    },
    orderBy: { createdAt: 'desc' },
  })
}

export default async function SalesPage(props: PageProps<'/sales'>) {
  const { q: rawQ, project: rawProject, status: rawStatus } = await props.searchParams // a promise in this version of Next.js
  const q = (typeof rawQ === 'string' ? rawQ : '').trim().slice(0, 100)
  const projectId = typeof rawProject === 'string' ? rawProject : ''
  const status = typeof rawStatus === 'string' && rawStatus in STATUS_FILTER ? rawStatus : ''
  const [session, approval, sales, total, projects] = await Promise.all([
    auth(),
    prisma.project.count({ where: { saleApproval: true } }),
    getSales(q, projectId, status),
    prisma.sale.count({ where: { deletedAt: null } }),
    prisma.project.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ])
  const filtered = !!(q || projectId || status)

  return (
    <>
      <TopNav title="All Sales" subtitle={filtered ? `${sales.length} of ${total} sales` : `${total} sale${total !== 1 ? 's' : ''}`} />
      <div className="admin-content">
        <PageHeader
          actions={mayEnterSale(session?.user?.role, approval > 0) && <ButtonLink href="/sales/new" variant="primary" id="new-sale-btn"><Plus /> New Sale</ButtonLink>}
        />
        <SalesFilters projects={projects} />
        <Card flush>
          <Table flush stack>
            <thead>
              <tr>
                <th>Sale #</th><th>Project</th><th>Unit</th><th>Buyer</th>
                <th>Type</th><th>Agreement Value</th><th>Status</th>
                <th>Booking Date</th><th>Payments</th>
              </tr>
            </thead>
            <tbody>
              {sales.length === 0 ? (
                <EmptyRow colSpan={9}>{filtered ? 'No sales match the search' : 'No sales yet'}</EmptyRow>
              ) : sales.map((sale) => (
                <ClickableRow key={sale.id} href={`/sales/${sale.id}`}>
                  <Td label="Sale #"><Badge>{sale.saleNumber}</Badge></Td>
                  <Td label="Project" className="font-medium">{sale.project.name}</Td>
                  <Td label="Unit"><span>{sale.unit.unitNumber} <span className="text-muted text-xs">({sale.unit.configuration})</span></span></Td>
                  <Td label="Buyer">{sale.buyers[0]?.fullName ?? '—'}</Td>
                  <Td label="Type"><Badge variant={sale.saleType === 'FRESH' ? 'primary' : 'orange'}>{sale.saleType}</Badge></Td>
                  <Td label="Agreement value" className="font-semibold">{formatCurrency(Number(sale.agreementValue))}</Td>
                  <Td label="Status"><StatusBadge kind="sale" status={shownSaleStatus(sale)} /></Td>
                  <Td label="Booked" className="text-muted">{formatDate(sale.bookingDate)}</Td>
                  <Td label="Payments" className="text-center">{receiptCount(sale.payments)}</Td>
                </ClickableRow>
              ))}
            </tbody>
          </Table>
        </Card>
      </div>
    </>
  )
}
