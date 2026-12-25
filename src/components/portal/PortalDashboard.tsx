'use client'

import { Award, Building2, Eye, FileText, Home, Layers, Receipt } from 'lucide-react'
import { useState } from 'react'
import {
  Alert,
  Badge,
  ButtonLink,
  Card,
  CardHeader,
  cn,
  EmptyState,
  StatCard,
  StatusBadge,
  Table,
  Tabs,
  Td,
} from '@/components/ui'
import type { AccountsByKind } from '@/lib/bank-accounts'
import type { ConstructionProgressSummary } from '@/lib/construction-progress'
import { formatCurrency, formatDate } from '@/lib/format'
import type { SaleLedger } from '@/lib/ledger'
import { fromPaise, toPaise } from '@/lib/money'
import { isOfflineCharge } from '@/lib/payment-plans'
import { dueInWords, type PortalHomeSummary, type StageAmounts } from '@/lib/portal/home-summary'
import type { PhoneLink } from '@/lib/phone'
import type { PortalTab } from '@/lib/portal/tabs'
import type { PortalUpdate } from '@/lib/portal/updates'
import { OFFLINE_CHARGE_BUYER_NOTE, OFFLINE_CHARGE_BUYER_STATEMENT_NOTE, offlinePaid } from '@/lib/sale-summary'
import { PAYMENT_KIND_LABEL, type PaymentKind, paymentKindLabel, paymentModeLabel, possessionReady, POSSESSION_NOT_READY } from '@/lib/status'
import ConstructionProgress from './ConstructionProgress'
import HowToPay from './HowToPay'
import PortalHome from './PortalHome'
import PortalShareButtons from './PortalShareButtons'
import UploadProof from './UploadProof'
import type { PortalTowerFloor } from './portal-tower-draw'

export interface PortalDashboardProps {
  sale: {
    id: string
    saleNumber: string
    saleType: string
    status: string
    agreementValue: number
    gstAmount: number
    stampDuty: number | null
    registrationCharges: number | null
    bookingDate: string
    agreementDate: string | null
    possessionDate: string | null
    carParkingCount: number
    parkingLines: string[]
    project: {
      name: string
      reraNumber: string | null
      address: string
      city: string
      contactNumbers: string
      contacts: PhoneLink[]
      /** Where principal and GST are paid; null for one the office has not filled in */
      accounts: AccountsByKind
      /** Null when there is nothing to show (see completionToShow) */
      expectedCompletion: string | null
      companyName: string
      hasElevationImage: boolean
      elevationPlinthPercent: number
      elevationRoofPercent: number
    }
    unit: {
      id: string
      unitNumber: string
      configuration: string
      carpetAreaSqft: number
      builtupAreaSqft: number | null
      floorLabel: string
      wingTitle: string
      hasFloorPlan: boolean
      /** The plan shown is the bundled picture of a typical layout, not this unit's own */
      floorPlanIsTypical: boolean
    }
    buyers: {
      id: string
      fullName: string
      isPrimary: boolean
      maskedPan: string | null
      maskedAadhaar: string | null
      kycVerified: boolean
      kycCount: number
    }[]
    schedules: (StageAmounts & {
      id: string
      description: string
      gstAmount: number
      dueDate: string | null
      autoRaise: boolean
      raiseOn: string | null
      status: string
    })[]
    receipts: {
      id: string
      receiptNumber: string
      paymentDate: string
      mode: string
      referenceNumber: string | null
      descriptions: string[]
      totalAmount: number
      principalAmount: number
      gstAmount: number
      interestAmount: number
      isTds: boolean
    }[]
    /** Proofs of payment the buyers sent, newest first */
    proofs: { id: string; kind: PaymentKind; status: string; reason: string | null; receiptNumber: string | null; sentOn: string }[]
    documents: {
      id: string
      type: string
      label: string
      status: string
      createdAt: string
      hasFile: boolean
    }[]
  }
  buyerName: string
  home: PortalHomeSummary
  updates: PortalUpdate[]
  ledger: SaleLedger
  progress: ConstructionProgressSummary
  towerFloors: PortalTowerFloor[]
  /** The tab to open first (?tab= in the address) */
  initialTab?: PortalTab
}

export default function PortalDashboard({ sale, buyerName, home, updates, ledger, progress, towerFloors, initialTab = 'overview' }: PortalDashboardProps) {
  const [tab, setTabState] = useState<PortalTab>(initialTab)
  // A new section starts at its top (on a phone the bar is tapped at the bottom of a long page), and the address keeps
  // it, so a refresh or a shared link opens the same section
  const setTab = (next: PortalTab) => {
    setTabState(next)
    const url = new URL(window.location.href)
    if (next === 'overview') url.searchParams.delete('tab')
    else url.searchParams.set('tab', next)
    window.history.replaceState(window.history.state, '', url)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }

  const { summary } = ledger
  const isCredit = summary.closingBalance < 0
  const balance = formatCurrency(Math.abs(summary.closingBalance))
  const paidNote = [
    summary.tdsAdjusted > 0 ? `${formatCurrency(summary.tdsAdjusted)} TDS` : '',
    summary.interestWaived > 0 ? `${formatCurrency(summary.interestWaived)} interest waived` : '',
    summary.offlinePaid > 0 ? `${formatCurrency(summary.offlinePaid)} stamp duty and registration` : '',
  ].filter(Boolean).join(', ')
  // Pay now is worked out stage by stage, the balance over the whole account: what was paid ahead is the difference
  const paidAhead = fromPaise(toPaise(home.payNow.exact) - toPaise(summary.closingBalance))
  const toPayText = `${home.due.length} ${home.due.length === 1 ? 'payment' : 'payments'} to make`

  const floorPlanUrl = `/api/portal/sales/${sale.id}/documents/floor-plan/unit`
  const ledgerPdfUrl = `/api/portal/sales/${sale.id}/ledger/pdf`

  const certificateMilestones = progress.timeline.filter((m) => m.hasCertificate)
  const agreementDocs = sale.documents.filter((d) => d.type !== 'POSSESSION_LETTER' && d.hasFile)
  const possessionDocs = sale.documents.filter((d) => d.type === 'POSSESSION_LETTER' && d.hasFile)
  const canViewPossession = possessionReady(sale.status)

  return (
    <div>
      <div className="portal-hello">
        {tab === 'overview' && <h1 className="portal-hello-name">Hello, {buyerName}</h1>}
        <p className="portal-hello-flat">Flat {sale.unit.unitNumber} · {sale.unit.wingTitle} · {sale.project.name}</p>
      </div>

      {/* On a phone the sections are a bar along the bottom of the screen (Tabs bar) */}
      <div className="mb-6">
        <Tabs<PortalTab>
          label="Customer portal sections"
          active={tab}
          onChange={setTab}
          bar
          items={[
            { id: 'overview', icon: <Home aria-hidden="true" />, label: 'Home' },
            { id: 'construction', icon: <Building2 aria-hidden="true" />, label: 'Construction', shortLabel: 'Building' },
            {
              id: 'payments', icon: <Receipt aria-hidden="true" />, label: 'Payments',
              badge: home.due.length > 0 && (
                <Badge variant="danger" title={toPayText}>
                  <span aria-hidden="true">{home.due.length}</span><span className="sr-only"> {toPayText}</span>
                </Badge>
              ),
            },
            { id: 'ledger', icon: <Layers aria-hidden="true" />, label: 'Statement', shortLabel: 'Account' },
            { id: 'documents', icon: <FileText aria-hidden="true" />, label: 'Documents', shortLabel: 'Papers' },
          ]}
        />
      </div>

      {/* ── HOME TAB ───────────────────────────────────────────────────────── */}
      {tab === 'overview' && <PortalHome sale={sale} buyerName={buyerName} home={home} updates={updates} progress={progress} onOpen={setTab} />}

      {/* ── CONSTRUCTION TAB ───────────────────────────────────────────────── */}
      {tab === 'construction' && (
        <ConstructionProgress
          saleId={sale.id}
          unitNumber={sale.unit.unitNumber}
          buyerFloorLabel={sale.unit.floorLabel}
          wingTitle={sale.unit.wingTitle}
          hasElevationImage={sale.project.hasElevationImage}
          elevationPlinthPercent={sale.project.elevationPlinthPercent}
          elevationRoofPercent={sale.project.elevationRoofPercent}
          progress={progress}
          towerFloors={towerFloors}
          buyerUnitId={sale.unit.id}
        />
      )}

      {/* ── PAYMENTS TAB ───────────────────────────────────────────────────── */}
      {tab === 'payments' && (
        <div className="stack">
          <Card>
            <CardHeader title="Payment stages" actions={<div className="row">{home.payNow.exact > 0 && <HowToPay sale={sale} payNow={home.payNow} />}<UploadProof sale={sale} payNow={home.payNow} /></div>} />
            {sale.schedules.length === 0 ? (
              <EmptyState>No payment stages have been added yet</EmptyState>
            ) : (
              <Table flush stack="tablet">
                <thead>
                  <tr>
                    <th>Stage</th>
                    <th>Due</th>
                    <th className="text-right">Amount</th>
                    <th className="text-right">Paid</th>
                    <th className="text-right">To pay now</th>
                    <th>Payment letter</th>
                  </tr>
                </thead>
                <tbody>
                  {sale.schedules.map((s) => {
                    const offline = isOfflineCharge(s.description)
                    const canDownloadDemand = s.status !== 'UPCOMING' && !offline
                    const paid = offlinePaid(s) ? s.price : s.paid
                    const demandPdfUrl = `/api/portal/sales/${sale.id}/demands/${s.id}/pdf`
                    const due = home.due.find((d) => d.id === s.id)
                    // A paid stage with late interest still owed on it is not finished
                    const status = s.status === 'PAID' && s.toPay > 0 ? 'PARTIALLY_PAID' : s.status
                    return (
                      <tr key={s.id}>
                        <Td lead>
                          <div className="font-medium">{s.description}</div>
                          {offline && <div className="text-xs text-muted">{OFFLINE_CHARGE_BUYER_NOTE}</div>}
                        </Td>
                        <Td label="Due" className="nowrap">
                          <StatusBadge kind="buyerSchedule" status={status} />
                          <div className="text-sm text-muted mt-1">{s.dueDate ? formatDate(s.dueDate) : s.autoRaise && s.raiseOn ? `From ${formatDate(s.raiseOn)}` : offline ? 'At registration' : 'When reached'}</div>
                          {due && <div className={cn('text-xs', due.daysLate > 0 ? 'text-danger' : 'text-warning')}>{dueInWords(due)}</div>}
                        </Td>
                        <Td label="Amount" className="text-right nowrap">
                          <div>{formatCurrency(s.price)}</div>
                          {s.gstAmount > 0 && <div className="text-xs text-muted">{formatCurrency(s.gstAmount)} is GST</div>}
                        </Td>
                        <Td label="Paid" className="text-right nowrap text-success font-medium">
                          {paid > 0 ? formatCurrency(paid) : '—'}
                        </Td>
                        <Td label="To pay now" className="text-right font-semibold">
                          <div className="nowrap">{!offline && s.toPay > 0 ? formatCurrency(s.toPay) : '—'}</div>
                          {!offline && s.toPay > 0 && (
                            <div className="text-xs text-muted font-normal">
                              {s.principal > 0 && <div>Principal {formatCurrency(s.principal)}</div>}
                              {s.gst > 0 && <div>GST {formatCurrency(s.gst)}</div>}
                              {s.interest > 0 && <div className="text-danger">Late interest {formatCurrency(s.interest)}</div>}
                            </div>
                          )}
                        </Td>
                        <Td label="">
                          {canDownloadDemand ? (
                            <PortalShareButtons
                              saleId={sale.id}
                              kind="DEMAND"
                              targetId={s.id}
                              pdfUrl={demandPdfUrl}
                              fallbackFilename={`Demand_${sale.saleNumber}_${s.description.replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`}
                              shareTitle={`Demand Letter — ${s.description}`}
                              shareText={`Demand Letter for ${s.description} (Unit ${sale.unit.unitNumber}, ${sale.project.name}).`}
                              size="xs"
                            />
                          ) : (
                            <span className="text-xs text-muted">{offline ? 'No letter' : 'Sent when it is due'}</span>
                          )}
                        </Td>
                      </tr>
                    )
                  })}
                </tbody>
              </Table>
            )}
          </Card>

          {sale.proofs.length > 0 && (
            <Card>
              <CardHeader title="Payment proofs you sent" />
              <Table flush stack="tablet">
                <thead><tr><th>Sent on</th><th>For</th><th>Status</th><th>File</th></tr></thead>
                <tbody>
                  {sale.proofs.map((p) => (
                    <tr key={p.id}>
                      <Td label="Sent on">{formatDate(p.sentOn)}</Td>
                      <Td label="For">{PAYMENT_KIND_LABEL[p.kind]}</Td>
                      <Td label="Status">
                        <StatusBadge kind="buyerProof" status={p.status} />
                        {p.reason && <div className="text-sm text-muted mt-1">{p.reason}</div>}
                        {p.receiptNumber && <div className="text-sm text-muted mt-1">Receipt {p.receiptNumber}</div>}
                      </Td>
                      <Td label="">
                        <ButtonLink href={`/api/portal/sales/${sale.id}/documents/payment-proof/${p.id}`} target="_blank" rel="noreferrer" size="sm"><Eye aria-hidden="true" /> View</ButtonLink>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          )}

          <Card>
            <CardHeader title={`Your payments (${sale.receipts.length})`} />
            {sale.receipts.length === 0 ? (
              <EmptyState>No payments recorded yet</EmptyState>
            ) : (
              <Table flush stack="tablet">
                <thead>
                  <tr>
                    <th>Receipt</th>
                    <th>For</th>
                    <th>Paid towards</th>
                    <th>Paid by</th>
                    <th className="text-right">Amount</th>
                    <th>Receipt PDF</th>
                  </tr>
                </thead>
                <tbody>
                  {sale.receipts.map((r) => {
                    const receiptPdfUrl = `/api/portal/sales/${sale.id}/receipts/${r.id}/pdf`
                    const kindLabel = paymentKindLabel({
                      mode: r.mode,
                      amount: r.principalAmount,
                      gstPaid: r.gstAmount,
                      interestPaid: r.interestAmount,
                    })
                    return (
                      <tr key={r.id}>
                        <Td lead>
                          <div className="font-medium">{r.isTds ? 'Tax you deducted (TDS)' : r.receiptNumber}</div>
                          <div className="text-xs text-muted">{formatDate(r.paymentDate)}</div>
                        </Td>
                        <Td label="For">{r.descriptions.join(', ')}</Td>
                        <Td label="Paid towards">{kindLabel}</Td>
                        <Td label="Paid by">
                          <div>{paymentModeLabel(r.mode)}</div>
                          {r.referenceNumber && <div className="text-xs text-muted">Ref {r.referenceNumber}</div>}
                        </Td>
                        <Td label="Amount" className="text-right nowrap text-success font-semibold">
                          {formatCurrency(r.totalAmount)}
                        </Td>
                        <Td label="">
                          {!r.isTds ? (
                            <PortalShareButtons
                              saleId={sale.id}
                              kind="RECEIPT"
                              targetId={r.id}
                              pdfUrl={receiptPdfUrl}
                              fallbackFilename={`Receipt_${r.receiptNumber}.pdf`}
                              shareTitle={`Payment Receipt ${r.receiptNumber}`}
                              shareText={`Payment Receipt ${r.receiptNumber} (${formatCurrency(r.totalAmount)}) for Unit ${sale.unit.unitNumber} at ${sale.project.name}.`}
                              size="xs"
                            />
                          ) : (
                            <span className="text-xs text-muted">No receipt for TDS</span>
                          )}
                        </Td>
                      </tr>
                    )
                  })}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
      )}

      {/* ── LEDGER TAB ─────────────────────────────────────────────────────── */}
      {tab === 'ledger' && (
        <div className="stack">
          <div className="grid grid-3 gap-4">
            <StatCard label="Charged so far" value={formatCurrency(summary.totalDebits)} note={summary.interestAccrued > 0 ? `Includes ${formatCurrency(summary.interestAccrued)} late interest` : 'The stages you have been asked to pay'} />
            <StatCard label="Paid so far" value={formatCurrency(summary.totalCredits)} note={paidNote ? `Includes ${paidNote}` : 'Every payment received from you'} />
            <StatCard
              label={isCredit ? 'Paid in advance' : 'Balance to pay'}
              value={balance}
              note={paidAhead > 0 && !isCredit
                ? `${formatCurrency(home.payNow.exact)} due now, less ${formatCurrency(paidAhead)} you paid ahead`
                : isCredit ? 'Will be used for the stages to come' : 'Charged less paid'}
            />
          </div>

          <Card>
            <CardHeader
              title="Statement of account"
              actions={
                <PortalShareButtons
                  saleId={sale.id}
                  kind="LEDGER"
                  pdfUrl={ledgerPdfUrl}
                  fallbackFilename={`Ledger_${sale.saleNumber}_${sale.unit.unitNumber}.pdf`}
                  shareTitle={`Statement of Account — ${sale.project.name} (${sale.unit.unitNumber})`}
                  shareText={`Statement of Account for Unit ${sale.unit.unitNumber} at ${sale.project.name} as of ${formatDate(summary.asOf)}.`}
                />
              }
            />
            {ledger.entries.length === 0 ? (
              <EmptyState>Nothing has been charged or paid yet</EmptyState>
            ) : (
              <Table flush stack="tablet">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Details</th>
                    <th>Type</th>
                    <th>Reference</th>
                    <th className="text-right">Charged</th>
                    <th className="text-right">Paid</th>
                    <th className="text-right">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.entries.map((entry) => (
                    <tr key={entry.id}>
                      <Td label="Date" className="nowrap text-muted">{formatDate(entry.date)}</Td>
                      <Td label="Details">
                        <div className="font-medium">{entry.particulars}</div>
                        {entry.detail && <div className="text-sm text-muted">{entry.detail}</div>}
                      </Td>
                      <Td label="Type">
                        <StatusBadge kind="ledger" status={entry.kind} />
                      </Td>
                      <Td label="Reference">
                        {entry.receiptPaymentId ? (
                          <a
                            href={`/api/portal/sales/${sale.id}/receipts/${entry.receiptPaymentId}/pdf`}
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
                      <Td label="Charged" className="text-right nowrap">
                        {entry.debit > 0 ? formatCurrency(entry.debit) : '—'}
                      </Td>
                      <Td label="Paid" className="text-right nowrap text-success font-medium">
                        {entry.credit > 0 ? formatCurrency(entry.credit) : '—'}
                      </Td>
                      <Td label="Balance" className={`text-right nowrap font-semibold ${entry.balance > 0 ? 'text-danger' : 'text-success'}`}>
                        {entry.balance < 0
                          ? `${formatCurrency(Math.abs(entry.balance))} in advance`
                          : formatCurrency(entry.balance)}
                      </Td>
                    </tr>
                  ))}
                  <tr>
                    <Td label="Summary" colSpan={4} className="font-bold">
                      Total as of {formatDate(summary.asOf)}
                    </Td>
                    <Td label="Total charged" className="text-right nowrap font-bold">
                      {formatCurrency(summary.totalDebits)}
                    </Td>
                    <Td label="Total paid" className="text-right nowrap font-bold text-success">
                      {formatCurrency(summary.totalCredits)}
                    </Td>
                    <Td label="Balance" className={`text-right nowrap font-bold ${summary.closingBalance > 0 ? 'text-danger' : 'text-success'}`}>
                      {isCredit ? `${balance} in advance` : balance}
                    </Td>
                  </tr>
                </tbody>
              </Table>
            )}
          </Card>

          {summary.offlinePaid > 0 && <Alert variant="info">{OFFLINE_CHARGE_BUYER_STATEMENT_NOTE}</Alert>}
        </div>
      )}

      {/* ── DOCUMENTS TAB (DOCUMENT VAULT) ─────────────────────────────────── */}
      {tab === 'documents' && (
        <div className="stack">
          <Card>
            <CardHeader
              title="Unit Floor Plan"
              actions={
                sale.unit.hasFloorPlan ? (
                  <a href={`${floorPlanUrl}?download=1`} className="btn btn-secondary btn-sm">
                    Download Floor Plan
                  </a>
                ) : undefined
              }
            />
            {sale.unit.hasFloorPlan ? (
              <>
                {sale.unit.floorPlanIsTypical && (
                  <p className="text-sm text-muted mb-3">
                    A typical {sale.unit.configuration} layout, for reference. The plan of your own unit will appear here once the office uploads it
                  </p>
                )}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={floorPlanUrl}
                  alt={`${sale.unit.floorPlanIsTypical ? 'Typical floor plan' : 'Floor plan'} for ${sale.unit.unitNumber}`}
                  className="portal-floorplan-preview"
                />
              </>
            ) : (
              <EmptyState>Floor plan has not been uploaded for this unit layout yet</EmptyState>
            )}
          </Card>

          <Card>
            <CardHeader title="Agreements &amp; Booking Documents" />
            {agreementDocs.length === 0 ? (
              <EmptyState>No agreement documents have been published to your portal yet</EmptyState>
            ) : (
              <div className="flex dir-col gap-2">
                {agreementDocs.map((doc) => (
                  <div key={doc.id} className="detail-tile flex justify-between items-center gap-3 wrap">
                    <div>
                      <div className="font-medium">{doc.label}</div>
                      <div className="text-xs text-muted">Issued {formatDate(doc.createdAt)}</div>
                    </div>
                    <a
                      href={`/api/portal/sales/${sale.id}/documents/sale-doc/${doc.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-secondary btn-sm"
                    >
                      <Eye aria-hidden="true" /> View / Download
                    </a>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card>
            <CardHeader title="Possession &amp; Handover Documents" />
            {!canViewPossession ? (
              <Alert variant="info">{POSSESSION_NOT_READY}</Alert>
            ) : possessionDocs.length === 0 ? (
              <EmptyState>Possession documents will appear here once generated by the office</EmptyState>
            ) : (
              <div className="flex dir-col gap-2">
                {possessionDocs.map((doc) => (
                  <div key={doc.id} className="detail-tile flex justify-between items-center gap-3 wrap">
                    <div>
                      <div className="font-medium">{doc.label}</div>
                      <div className="text-xs text-muted">Issued {formatDate(doc.createdAt)}</div>
                    </div>
                    <a
                      href={`/api/portal/sales/${sale.id}/documents/sale-doc/${doc.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-secondary btn-sm"
                    >
                      <Eye aria-hidden="true" /> View / Download
                    </a>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card>
            <CardHeader title="Milestone Architect Certificates (RERA)" />
            {certificateMilestones.length === 0 ? (
              <EmptyState>Architect certificates will appear here as construction milestones complete</EmptyState>
            ) : (
              <div className="flex dir-col gap-2">
                {certificateMilestones.map((m) => (
                  <div key={m.id} className="detail-tile flex justify-between items-center gap-3 wrap">
                    <div>
                      <div className="font-medium">{m.name}</div>
                      {m.completedDate && (
                        <div className="text-xs text-muted">Completed {formatDate(m.completedDate)}</div>
                      )}
                    </div>
                    <a
                      href={`/api/portal/sales/${sale.id}/documents/certificate/${m.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-secondary btn-sm"
                    >
                      <Award aria-hidden="true" /> View Certificate
                    </a>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  )
}
