import { ArrowLeftRight, ChevronRight, Eye, Pencil } from 'lucide-react'
import { prisma } from '@/lib/db'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import TopNav from '@/components/layout/TopNav'
import { formatDate, formatCurrency, formatNumber, formatRupees } from '@/lib/format'
import { ratePerSqft } from '@/lib/minimum-price'
import { auth } from '@/lib/auth'
import { can, canAccessPath } from '@/lib/authz'
import CancelSaleButton from '@/components/sales/CancelSaleButton'
import DeleteSaleButton from '@/components/sales/DeleteSaleButton'
import SaleClosureCard from '@/components/sales/SaleClosureCard'
import SaleCommsSwitch, { CommsOffNotice } from '@/components/sales/SaleCommsSwitch'
import PaymentScheduleTable from '@/components/sales/PaymentScheduleTable'
import RecordPaymentModal from '@/components/sales/RecordPaymentModal'
import AgreementPaymentReminder from '@/components/sales/AgreementPayments'
import RecordTdsModal from '@/components/sales/RecordTdsModal'
import { tdsLimitOf } from '@/lib/payments/record-tds'
import { isTdsPayment } from '@/lib/status'
import CommunicationLogTable from '@/components/sales/CommunicationLogTable'
import SaleLifecycleCard from '@/components/sales/SaleLifecycleCard'

import { plain } from '@/lib/plain'
import { maskedAadhaar, maskedPan } from '@/lib/pii'
import { isAnonymized } from '@/lib/dpdp-compliance'
import { duplicateContacts } from '@/lib/buyers'
import DuplicateContactsAlert from '@/components/sales/DuplicateContactsAlert'
import AnonymizeBuyerButton from '@/components/sales/AnonymizeBuyerButton'
import BuyerCard from '@/components/sales/BuyerCard'
import { SCHEDULE_ORDER } from '@/lib/payment-plans'
import { MOVED_FROM } from '@/lib/payments/move-payments'
import { demandsOfClosedSale, paidOnSale, shownSaleStatus } from '@/lib/sales/closing'
import { NIL_TEXT, type ChargeItem } from '@/lib/other-charges'
import { OFFLINE_CHARGE_NOTE, salePaymentSummary, salePrice } from '@/lib/sale-summary'
import { floorLabel } from '@/lib/building-structure'
import { slotDetailLabel, type ParkingValues } from '@/lib/parking'
import { interestPolicyOf, standingOfSchedule, withInterestPolicy } from '@/lib/interest'
import { ActionMenu, Alert, Badge, ButtonLink, Card, CardHeader, MenuLink, PageHeader, StatusBadge, Table, Td } from '@/components/ui'
import { namesPartners } from '@/lib/companies'
import { documentFileUrl, documentTitle, latestDocuments } from '@/lib/documents/file-name'

async function getSale(id: string) {
  return prisma.sale.findUnique({
    where: { id },
    include: {
      project: { include: { parkingFields: { orderBy: { sequence: 'asc' } } } },
      parkingSlots: { orderBy: { sequence: 'asc' } },
      unit: { include: { floor: { include: { wing: true } } } },
      buyers: { orderBy: { sequence: 'asc' } },
      paymentSchedules: {
        include: { milestone: true, payments: { include: { movedFrom: MOVED_FROM } }, interestWaivers: true },
        orderBy: SCHEDULE_ORDER,
      },
      documents: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, include: { template: { select: { name: true } } } }, // deleted ones are gone from the list, as on the Documents page
      communicationLogs: {
        orderBy: { createdAt: 'desc' },
        take: 40,
        include: { buyer: { select: { fullName: true } } },
      },
      loans: { include: { disbursements: true } },
      tenant: true,
      request: true, // the approval it came from, when the project asks for one
      closure: { include: { newSale: { select: { id: true, saleNumber: true, unit: { select: { unitNumber: true } } } } } },
      switchedFrom: { select: { sale: { select: { id: true, saleNumber: true, unit: { select: { unitNumber: true } } } } } }, // the sale this buyer had before
      refunds: { orderBy: [{ refundDate: 'asc' }, { createdAt: 'asc' }] },
    },
  })
}

export default async function SaleDetailPage(props: PageProps<'/sales/[id]'>) {
  const { id } = await props.params
  const sale = await getSale(id)
  if (!sale) notFound()

  const session = await auth()
  const isSuperAdmin = can(session?.user?.role, 'superadmin')
  const canEditSale = can(session?.user?.role, 'admin')
  const canOpenDocuments = canAccessPath(session?.user?.role, `/sales/${id}/documents`)
  const closed = sale.status === 'CANCELLED' || !!sale.deletedAt
  const mayEdit = canEditSale && !closed
  const mayDelete = isSuperAdmin && !sale.closure && !sale.switchedFrom
  const canClose = mayEdit && !sale.possessionDate // once handed over a sale can no longer be cancelled or switched

  const tdsLimit = tdsLimitOf(Number(sale.agreementValue), sale.project.tdsRatePercent)
  // Where the car parks are: the spaces taken from the project's list, else what was typed when the sale was made
  const parkingLines: string[] = sale.parkingSlots.length > 0
    ? sale.parkingSlots.map((s) => slotDetailLabel(sale.project.parkingFields, (s.values ?? {}) as ParkingValues, s.type))
    : [[sale.parkingPodiumLevel, sale.parkingFloor, sale.parkingNumber].filter(Boolean).join(' · ') || `${sale.carParkingCount} car ${sale.carParkingCount === 1 ? 'park' : 'parks'}`]
  // Every part of the sale, due / paid / outstanding, from the same rows as the Payment Schedule, so the totals agree
  const summary = salePaymentSummary(sale.paymentSchedules)
  const hasOffline = summary.lines.some((l) => l.part === 'OFFLINE')
  const { other: otherCharges, parking: parkingCharges, total: detailsTotal } = salePrice(sale)
  const otherChargeItems = ((Array.isArray(sale.otherCharges) ? sale.otherCharges : []) as unknown as ChargeItem[]).filter((c) => c.text !== NIL_TEXT)
  // Interest on late demands, worked out today under the project's settings (not part of the sale's total)
  const interestPolicy = interestPolicyOf(sale.project)
  const interestStandings = sale.paymentSchedules.map((s) => standingOfSchedule(s, interestPolicy, sale.closure?.closedOn)) // it stops when the sale is closed
  const interestAccrued = interestStandings.reduce((a, s) => a + s.accrued, 0)
  const interestOutstanding = interestStandings.reduce((a, s) => a + s.outstanding, 0)
  const interestWaived = interestStandings.reduce((a, s) => a + s.waived, 0)
  const interestPaid = sale.paymentSchedules
    .flatMap((s) => s.payments.filter((p) => !p.deletedAt && !isTdsPayment(p)))
    .reduce((a, p) => a + Number(p.interestPaid ?? 0), 0)
  const approval = sale.request && {
    entered: await prisma.user.findUnique({ where: { id: sale.request.createdById }, select: { name: true } }),
    checked: sale.request.checkedById ? await prisma.user.findUnique({ where: { id: sale.request.checkedById }, select: { name: true } }) : null,
    mayOpen: canEditSale || sale.request.createdById === session?.user?.id,
  }
  const proofsToCheck = can(session?.user?.role, 'staff') ? await prisma.paymentProof.count({ where: { saleId: id, status: 'SENT' } }) : 0
  const closedBy = sale.closure && (await prisma.user.findUnique({ where: { id: sale.closure.closedById }, select: { name: true } }))
  const allPayments = sale.paymentSchedules.flatMap((s) => s.payments)
  const demands = plain(sale.paymentSchedules)
  const schedulesForScreen = closed ? demandsOfClosedSale(demands) : withInterestPolicy(demands, sale.project)
  // The rate this sale was actually charged at (the project's rate may have changed since)
  const rate = ratePerSqft(Number(sale.agreementValue), sale.unit, sale.saleType)
  const gstRateLabel = Number(sale.agreementValue) > 0 ? `${formatNumber((Number(sale.gstAmount) / Number(sale.agreementValue)) * 100)}%` : '—'
  // Only the newest of each kind of document (a sale agreement generated three times shows once); the Documents page keeps them all
  const latestDocs = latestDocuments(sale.documents)
  const olderDocs = sale.documents.length - latestDocs.length
  const docNaming = { projectName: sale.project.name, unitNumber: sale.unit.unitNumber, buyers: sale.buyers }
  const detailRow = (label: string, value: React.ReactNode, rowClass?: string) => (
    <div className={rowClass ? `kv-row ${rowClass}` : 'kv-row'}><span className="kv-label">{label}</span><span className="kv-value">{value}</span></div>
  )

  return (
    <>
      <TopNav
        title={`Sale ${sale.saleNumber}`}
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
          subtitle={`${sale.project.singleWing ? '' : `${sale.unit.floor.wing.name} Wing, `}Floor ${floorLabel(sale.unit.floor.floorNumber)} · ${sale.unit.configuration} · ${sale.unit.carpetAreaSqft.toString()} sqft`}
          actions={
            <>
              {canOpenDocuments && <ButtonLink href={`/sales/${id}/documents`}>Documents</ButtonLink>}
              <ButtonLink href="#payment-schedule" variant="primary">Payments</ButtonLink>
              <ButtonLink href="#communication-log">Communication</ButtonLink>
              {(mayEdit || mayDelete) && (
                <ActionMenu label="Manage Sale">
                  {mayEdit && <MenuLink href={`/sales/${id}/edit`} icon={<Pencil />}>Edit Sale</MenuLink>}
                  {canClose && <MenuLink href={`/sales/${id}/switch`} icon={<ArrowLeftRight />}>Switch Unit</MenuLink>}
                  {canClose && <CancelSaleButton saleId={id} saleNumber={sale.saleNumber} unitNumber={sale.unit.unitNumber} price={Number(sale.agreementValue)} paid={paidOnSale(allPayments)} />}
                  {mayDelete && <DeleteSaleButton saleId={id} />}
                </ActionMenu>
              )}
            </>
          }
        />

        {sale.closure && (
          <SaleClosureCard
            saleId={id} closure={sale.closure} refunds={sale.refunds} payments={allPayments} price={Number(sale.agreementValue)}
            closedBy={closedBy?.name ?? null} canRecord={canEditSale} canReverse={isSuperAdmin}
          />
        )}

        {canEditSale && !closed && !sale.agreementDate && !sale.documents.some((d) => namesPartners(d.type)) && (
          <AgreementPaymentReminder saleId={id} schedules={schedulesForScreen} />
        )}

        <Card className="mb-6">
          <CardHeader title={`Buyers (${sale.buyers.length})`} actions={!closed ? <SaleCommsSwitch saleId={id} enabled={sale.commsEnabled} canEdit={canEditSale} /> : undefined} />
          {!sale.commsEnabled && !closed && <CommsOffNotice canEdit={canEditSale} />}
          {!closed && <DuplicateContactsAlert duplicates={duplicateContacts(sale.buyers)} canEdit={canEditSale} />}
          <div className="grid grid-auto gap-4">
            {sale.buyers.map((buyer) => (
              <BuyerCard
                key={buyer.id}
                closed={closed}
                canEdit={canEditSale && !isAnonymized(buyer.fullName)}
                buyer={{
                  id: buyer.id, fullName: buyer.fullName, email: buyer.email, whatsappNumber: buyer.whatsappNumber, address: buyer.address,
                  isPrimary: buyer.isPrimary, receiveComms: buyer.receiveComms,
                  maskedPan: buyer.panNumber ? maskedPan(buyer.panNumber) : null, maskedAadhaar: buyer.aadhaarNumber ? maskedAadhaar(buyer.aadhaarNumber) : null,
                }}
                footer={isSuperAdmin && !isAnonymized(buyer.fullName) ? <AnonymizeBuyerButton buyerId={buyer.id} buyerName={buyer.fullName} /> : undefined}
              />
            ))}
          </div>
        </Card>

        <div className="grid grid-2 gap-6 mb-6">
          <Card>
            <CardHeader title="Sale Details" />
            <div className="kv-list">
              {detailRow('Agreement Value', formatCurrency(Number(sale.agreementValue)))}
              {rate !== null && detailRow('Per sq ft (carpet)', formatRupees(rate))}
              {detailRow(`GST (${gstRateLabel})`, formatCurrency(Number(sale.gstAmount)))}
              {otherCharges > 0 && (
                <details className="kv-expand">
                  <summary>
                    <span className="kv-label"><ChevronRight className="kv-expand-icon" aria-hidden /> Other Charges</span>
                    <span className="kv-value">{formatCurrency(otherCharges)}</span>
                  </summary>
                  {otherChargeItems.length > 0 ? (
                    <ul className="charge-list kv-expand-list">
                      {otherChargeItems.map((c, i) => <li key={i}><span>{c.name}</span><span className="nowrap">{c.amount != null ? `${formatCurrency(c.amount)}${c.gst ? ` + GST ${formatCurrency(c.gst)}` : ''}` : c.text}</span></li>)}
                    </ul>
                  ) : <p className="kv-expand-list mb-0">The list of charges was not kept for this sale</p>}
                </details>
              )}
              {parkingCharges > 0 && detailRow('Car Parking', formatCurrency(parkingCharges))}
              {detailRow('Stamp Duty', sale.stampDuty ? formatCurrency(Number(sale.stampDuty)) : '—')}
              {detailRow('Reg. Charges', sale.registrationCharges ? formatCurrency(Number(sale.registrationCharges)) : '—')}
              {detailRow('Total', formatCurrency(detailsTotal), 'kv-row-total')}
              {sale.carParkingCount > 0 && detailRow('Parking', <>{parkingLines.map((l) => <div key={l}>{l}</div>)}</>)}
              {sale.switchedFrom && detailRow('Switched from', <Link href={`/sales/${sale.switchedFrom.sale.id}`}>{sale.switchedFrom.sale.unit.unitNumber} ({sale.switchedFrom.sale.saleNumber})</Link>)}
              {approval && detailRow('Entered by', approval.entered?.name ?? '—')}
              {approval && detailRow('Approved by', <>{approval.checked?.name ?? '—'}{sale.request?.checkedAt && ` on ${formatDate(sale.request.checkedAt)}`}{approval.mayOpen && <> · <Link href={`/sales/approvals/${sale.request!.id}`}>What happened</Link></>}</>)}
              {detailRow('Booking Date', formatDate(sale.bookingDate))}
              {detailRow('Agreement Date', sale.agreementDate ? formatDate(sale.agreementDate) : 'Pending')}
              {detailRow('Handover Date', sale.possessionDate ? formatDate(sale.possessionDate) : 'Pending')}
            </div>
          </Card>

          <Card>
            <CardHeader title="Payment Summary" />
            <Table stack="narrow" flush className="mb-3">
              <thead>
                <tr><th>Part</th><th className="text-right">Due</th><th className="text-right">Paid</th>{!closed && <th className="text-right">Outstanding</th>}</tr>
              </thead>
              <tbody>
                {summary.lines.map((l) => (
                  <tr key={l.part}>
                    <Td className="font-medium">{l.label}{l.part === 'OFFLINE' && ' *'}</Td>
                    <Td label="Due" className="text-right nowrap">{formatCurrency(l.due)}</Td>
                    <Td label="Paid" className="text-right nowrap text-success">{formatCurrency(l.paid)}</Td>
                    {!closed && <Td label="Outstanding" className={`text-right nowrap ${l.outstanding > 0 ? 'text-danger' : ''}`}>{formatCurrency(l.outstanding)}</Td>}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-bold">
                  <Td>Total</Td>
                  <Td label="Due" className="text-right nowrap">{formatCurrency(summary.total.due)}</Td>
                  <Td label="Paid" className="text-right nowrap text-success">{formatCurrency(summary.total.paid)}</Td>
                  {!closed && <Td label="Outstanding" className={`text-right nowrap ${summary.total.outstanding > 0 ? 'text-danger' : 'text-success'}`}>{formatCurrency(summary.total.outstanding)}</Td>}
                </tr>
                {interestAccrued > 0 && (
                  <tr>
                    <Td className="font-medium">Late payment interest</Td>
                    <Td label="Due" className="text-right nowrap">{formatCurrency(interestAccrued)}</Td>
                    <Td label="Paid" className="text-right nowrap text-success">{formatCurrency(interestPaid)}</Td>
                    {!closed && <Td label="Outstanding" className={`text-right nowrap ${interestOutstanding > 0 ? 'text-danger' : ''}`}>{formatCurrency(interestOutstanding)}</Td>}
                  </tr>
                )}
              </tfoot>
            </Table>
            <div className="kv-list mb-3">
              {!closed && summary.notYetDue > 0 && detailRow('Not yet due', formatCurrency(summary.notYetDue))}
              {detailRow('Sale total', formatCurrency(summary.saleTotal))}
            </div>
            {!closed && <><div className="progress-bar" role="progressbar" aria-valuenow={summary.paidPercent} aria-valuemin={0} aria-valuemax={100} aria-label="Share of the amount due that is paid">
              <div className="progress-fill" style={{ width: `${summary.paidPercent}%` }} />
            </div>
            <div className="text-right text-sm text-muted mt-1">{summary.paidPercent}% of the amount due is paid</div></>}
            {(hasOffline || summary.tdsAdjusted > 0 || interestWaived > 0) && (
              <div className="flex dir-col gap-1 text-sm text-muted mt-3">
                {hasOffline && <div>* {OFFLINE_CHARGE_NOTE}</div>}
                {summary.tdsAdjusted > 0 && <div>Paid includes {formatCurrency(summary.tdsAdjusted)} of TDS deducted by the buyer</div>}
                {interestWaived > 0 && <div>{formatCurrency(interestWaived)} of interest was waived</div>}
              </div>
            )}
          </Card>
        </div>

        {/* Lifecycle: a closed sale has none; its card at the top says how it ended */}
        {!sale.closure && (
          <SaleLifecycleCard
            saleId={id}
            status={sale.status}
            agreementDate={sale.agreementDate ? sale.agreementDate.toISOString() : null}
            possessionDate={sale.possessionDate ? sale.possessionDate.toISOString() : null}
            canEdit={can(session?.user?.role, 'admin')}
          />
        )}

        {sale.tenant && (
          <Card className="mb-6">
            <CardHeader title="Redevelopment Details" />
            <div className="grid grid-4 gap-4">
              {[
                ['Old Flat #', sale.tenant.oldFlatNumber],
                ['Old Area', `${sale.tenant.oldAreaSqft} sqft`],
                ['New Flat #', sale.unit.unitNumber],
                ['Extra Area', `${sale.tenant.extraAreaSqft} sqft`],
              ].map(([label, value]) => (
                <div key={label} className="detail-tile">
                  <div className="label-caps">{label}</div>
                  <div className="font-bold mt-1">{value}</div>
                </div>
              ))}
            </div>
          </Card>
        )}

        <Card className="mb-6 anchor-target" id="payment-schedule">
          <CardHeader
            title="Payment Schedule"
            actions={
              <div className="row">
                <ButtonLink href={`/sales/${id}/ledger`} size="sm">View Ledger</ButtonLink>
                {canEditSale && !closed && <RecordTdsModal schedules={schedulesForScreen} saleId={id} tdsLimit={tdsLimit} tdsRatePercent={sale.project.tdsRatePercent ?? 1} />}
                {canEditSale && !closed && <RecordPaymentModal schedules={schedulesForScreen} saleId={id} />}
              </div>
            }
          />
          {proofsToCheck > 0 && (
            <Alert variant="info" className="mb-4">
              {proofsToCheck === 1 ? 'A buyer sent a payment proof.' : `The buyers sent ${proofsToCheck} payment proofs.`} {canEditSale ? <Link href={`/sales/${id}/payments`}>Check and record</Link> : <>Ask an administrator to check and record {proofsToCheck === 1 ? 'it' : 'them'}. <Link href={`/sales/${id}/payments`}>View</Link></>}
            </Alert>
          )}
          <PaymentScheduleTable schedules={schedulesForScreen} canWaive={canEditSale && !closed} canReverse={isSuperAdmin && !closed} />
        </Card>

        {latestDocs.length > 0 && (
          <Card className="mb-6">
            <CardHeader title={`Documents (${latestDocs.length})`} actions={canOpenDocuments && <ButtonLink href={`/sales/${id}/documents`} variant="ghost" size="sm">{canEditSale ? 'Manage' : 'View'}</ButtonLink>} />
            <div className="flex dir-col gap-2">
              {latestDocs.map((doc) => {
                const fileUrl = documentFileUrl(doc, docNaming)
                return (
                  <div key={doc.id} className="detail-tile flex items-center justify-between gap-3 wrap">
                    <div className="flex items-center gap-2 wrap">
                      <span className="font-medium text-base">{documentTitle(doc)}</span>
                      <StatusBadge kind="document" status={doc.status} />
                      <span className="text-xs text-muted">{formatDate(doc.createdAt)}</span>
                    </div>
                    {fileUrl && canAccessPath(session?.user?.role, '/documents/preview') && (
                      <a href={`/documents/preview?url=${encodeURIComponent(fileUrl)}`} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm"><Eye /> Preview</a>
                    )}
                  </div>
                )
              })}
            </div>
            {olderDocs > 0 && <p className="mt-3 mb-0 text-sm text-muted">Showing the latest of each document. {olderDocs} older version{olderDocs === 1 ? ' is' : 's are'}{canOpenDocuments ? ' on the Documents page' : ' not shown'}.</p>}
          </Card>
        )}

        <Card className="anchor-target" id="communication-log">
          <CardHeader title="Communication Log" />
          <CommunicationLogTable logs={plain(sale.communicationLogs)} />
        </Card>
      </div>
    </>
  )
}
