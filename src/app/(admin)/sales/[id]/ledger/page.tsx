import { notFound } from 'next/navigation'
import TopNav from '@/components/layout/TopNav'
import LedgerActions from '@/components/sales/LedgerActions'
import { Alert, BackLink, Badge, Card, CardHeader, EmptyState, PageHeader, StatCard, StatusBadge, Table, Td } from '@/components/ui'
import { auth } from '@/lib/auth'
import { can, canOpenFile } from '@/lib/authz'
import { floorLabel } from '@/lib/building-structure'
import { pdfViewUrl } from '@/lib/comms-content'
import { formatCurrency, formatDate, formatRupeesCompact } from '@/lib/format'
import { OFFLINE_CHARGE_STATEMENT_NOTE } from '@/lib/sale-summary'
import { buildSaleLedger, closingCards, ledgerWhatsappRecipients } from '@/lib/ledger'
import { loadSaleForLedger } from '@/lib/ledger-pdf'
import { shownSaleStatus } from '@/lib/sales/closing'

export default async function SaleLedgerPage(props: PageProps<'/sales/[id]/ledger'>) {
  const { id } = await props.params
  const sale = await loadSaleForLedger(id)
  if (!sale) notFound()

  const session = await auth()
  const canShare = can(session?.user?.role, 'staff')
  const canOpenReceipts = canOpenFile(session?.user?.role, '/api/documents/preview/receipt')
  const isCancelled = sale.status === 'CANCELLED' || Boolean(sale.deletedAt)

  const ledger = buildSaleLedger(sale)
  const { entries, summary } = ledger
  const recipients = ledgerWhatsappRecipients(sale.buyers)
  const buyerNames = sale.buyers.map((b) => b.fullName).filter(Boolean).join(', ')
  const unitInfo = [
    sale.project.singleWing ? '' : `${sale.unit.floor.wing.name} Wing`,
    `Floor ${floorLabel(sale.unit.floor.floorNumber)}`,
    sale.unit.configuration,
    `${sale.unit.carpetAreaSqft} sqft`,
  ].filter(Boolean).join(' · ')

  const isCredit = summary.closingBalance < 0
  const balanceExact = isCredit
    ? `${formatCurrency(Math.abs(summary.closingBalance))} Cr`
    : formatCurrency(summary.closingBalance)
  const balanceCompact = isCredit
    ? `${formatRupeesCompact(Math.abs(summary.closingBalance))} Cr`
    : formatRupeesCompact(summary.closingBalance)

  const formatSignedComponent = (n: number) => (n < 0 ? `${formatCurrency(Math.abs(n))} Cr` : formatCurrency(n))
  const billedNote = [
    `Principal ${formatCurrency(summary.principalBilled)}`,
    `GST ${formatCurrency(summary.gstBilled)}`,
    summary.interestAccrued > 0 ? `Interest ${formatCurrency(summary.interestAccrued)}` : '',
  ].filter(Boolean).join(' · ')
  const receivedNote = [
    `Principal ${formatCurrency(summary.principalPaid)}`,
    `GST ${formatCurrency(summary.gstPaid)}`,
    summary.tdsAdjusted > 0 ? `TDS ${formatCurrency(summary.tdsAdjusted)}` : '',
    summary.interestPaid > 0 ? `Interest ${formatCurrency(summary.interestPaid)}` : '',
    summary.interestWaived > 0 ? `Waived ${formatCurrency(summary.interestWaived)}` : '',
  ].filter(Boolean).join(' · ')
  const balanceNote = [
    `Principal ${formatSignedComponent(summary.principalBalance)}`,
    `GST ${formatSignedComponent(summary.gstBalance)}`,
    summary.interestBalance > 0 ? `Interest ${formatCurrency(summary.interestBalance)}` : '',
  ].filter(Boolean).join(' · ')

  return (
    <>
      <TopNav
        title={`Ledger: ${sale.saleNumber}`}
        subtitle={`${sale.project.name} · ${sale.unit.unitNumber} · ${sale.unit.configuration}`}
      />
      <div className="admin-content">
        <PageHeader
          eyebrow={
            <>
              <Badge variant={sale.saleType === 'FRESH' ? 'primary' : 'orange'}>{sale.saleType}</Badge>
              <StatusBadge kind="sale" status={shownSaleStatus(sale)} />
            </>
          }
          subtitle={`${buyerNames ? `${buyerNames} · ` : ''}${unitInfo} · As of ${formatDate(summary.asOf)}`}
          actions={
            <>
              <LedgerActions
                saleId={id}
                saleNumber={sale.saleNumber}
                canShare={canShare}
                isCancelled={isCancelled}
                recipientCount={recipients.length}
              />
              <BackLink href={`/sales/${id}`}>Back to Sale</BackLink>
            </>
          }
        />

        {summary.closing ? (
          <div className="grid grid-stats gap-4 mb-6">
            {closingCards(summary.closing).map((c) => <StatCard key={c.label} label={c.label} value={formatRupeesCompact(c.amount)} exact={formatCurrency(c.amount)} note={c.note} />)}
          </div>
        ) : <div className="grid grid-stats gap-4 mb-6">
          <StatCard
            label="Total Billed"
            value={formatRupeesCompact(summary.totalDebits)}
            exact={formatCurrency(summary.totalDebits)}
            note={billedNote}
          />
          <StatCard
            label="Total Received"
            value={formatRupeesCompact(summary.totalCredits)}
            exact={formatCurrency(summary.totalCredits)}
            note={receivedNote}
          />
          <StatCard
            label={isCredit ? 'Advance Credit' : 'Balance Outstanding'}
            value={balanceCompact}
            exact={balanceExact}
            note={balanceNote}
          />
          <StatCard
            label="Upcoming Milestones"
            value={formatRupeesCompact(summary.upcomingAmount)}
            exact={formatCurrency(summary.upcomingAmount)}
            note={`Agreement value ${formatCurrency(summary.agreementValue)}`}
          />
        </div>}

        <Card>
          <CardHeader
            title="Statement of Account"
            actions={<span className="text-sm text-muted">From {formatDate(sale.bookingDate)} to {formatDate(summary.asOf)}</span>}
          />
          {entries.length === 0 ? (
            <EmptyState>No demands or payments recorded yet</EmptyState>
          ) : (
            <Table flush stack>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Particulars</th>
                  <th>Type</th>
                  <th>Reference</th>
                  <th className="text-right">Debit</th>
                  <th className="text-right">Credit</th>
                  <th className="text-right">Balance</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <Td label="Date" className="nowrap text-muted">{formatDate(entry.date)}</Td>
                    <Td label="Particulars">
                      <div className="font-medium">{entry.particulars}</div>
                      {entry.detail && <div className="text-sm text-muted">{entry.detail}</div>}
                    </Td>
                    <Td label="Type">
                      <StatusBadge kind="ledger" status={entry.kind} />
                    </Td>
                    <Td label="Reference">
                      {entry.receiptPaymentId && canOpenReceipts ? (
                        <a
                          href={pdfViewUrl(`/api/documents/preview/receipt?paymentId=${entry.receiptPaymentId}`)}
                          target="_blank"
                          rel="noreferrer"
                          className="link"
                        >
                          {entry.reference ?? 'View Receipt'}
                        </a>
                      ) : (
                        <span className="text-muted">{entry.reference ?? '—'}</span>
                      )}
                    </Td>
                    <Td label="Debit" className="text-right nowrap">
                      {entry.debit > 0 ? formatCurrency(entry.debit) : '—'}
                    </Td>
                    <Td label="Credit" className="text-right nowrap text-success font-medium">
                      {entry.credit > 0 ? formatCurrency(entry.credit) : '—'}
                    </Td>
                    <Td label="Balance" className={`text-right nowrap font-semibold ${entry.balance > 0 ? 'text-danger' : 'text-success'}`}>
                      {entry.balance < 0
                        ? `${formatCurrency(Math.abs(entry.balance))} Cr`
                        : formatCurrency(entry.balance)}
                    </Td>
                  </tr>
                ))}
                <tr>
                  <Td label="Summary" colSpan={4} className="font-bold">
                    Total as of {formatDate(summary.asOf)}
                  </Td>
                  <Td label="Total Debit" className="text-right nowrap font-bold">
                    {formatCurrency(summary.totalDebits)}
                  </Td>
                  <Td label="Total Credit" className="text-right nowrap font-bold text-success">
                    {formatCurrency(summary.totalCredits)}
                  </Td>
                  <Td label="Closing Balance" className={`text-right nowrap font-bold ${summary.closingBalance > 0 ? 'text-danger' : 'text-success'}`}>
                    {balanceExact}
                  </Td>
                </tr>
              </tbody>
            </Table>
          )}
        </Card>

        <Alert variant="info" className="mt-4">
          {OFFLINE_CHARGE_STATEMENT_NOTE}.
          {canShare && !isCancelled && recipients.length === 0 && (can(session?.user?.role, 'admin') ? ' Add a WhatsApp number with communication enabled for at least one buyer to share this ledger on WhatsApp.' : ' To share this ledger on WhatsApp, ask an administrator to add a WhatsApp number with communication enabled for at least one buyer.')}
        </Alert>
      </div>
    </>
  )
}
