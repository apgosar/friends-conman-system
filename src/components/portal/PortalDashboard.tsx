'use client'

import { Award, Building2, Eye, FileText, Home, Layers, Receipt } from 'lucide-react'
import { useState } from 'react'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  StatCard,
  StatusBadge,
  StepBar,
  Table,
  Tabs,
  Td,
} from '@/components/ui'
import type { ConstructionProgressSummary } from '@/lib/construction-progress'
import { formatCurrency, formatDate, formatRupeesCompact } from '@/lib/format'
import type { SaleLedger } from '@/lib/ledger'
import { dueDateText, isOfflineCharge } from '@/lib/payment-plans'
import type { PortalTab } from '@/lib/portal/tabs'
import { OFFLINE_CHARGE_NOTE, OFFLINE_CHARGE_STATEMENT_NOTE, offlinePaid } from '@/lib/sale-summary'
import {
  isTdsPayment,
  OUTSTANDING_SCHEDULE_STATUSES,
  paymentKindLabel,
  paymentModeLabel,
  possessionReady,
  POSSESSION_NOT_READY,
  SALE_LIFECYCLE,
  SALE_STATUS,
} from '@/lib/status'
import { templateLabel } from '@/lib/template-constants'
import ConstructionProgress from './ConstructionProgress'
import PortalShareButtons from './PortalShareButtons'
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
    schedules: {
      id: string
      description: string
      principalAmount: number
      gstAmount: number
      interestAmount: number
      dueDate: string | null
      autoRaise: boolean
      raiseOn: string | null
      status: string
      paidPrincipal: number
      paidGst: number
      paidInterest: number
    }[]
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
    documents: {
      id: string
      type: string
      label: string
      status: string
      createdAt: string
      hasFile: boolean
    }[]
  }
  ledger: SaleLedger
  progress: ConstructionProgressSummary
  towerFloors: PortalTowerFloor[]
  /** The tab to open first (?tab= in the address) */
  initialTab?: PortalTab
}

export default function PortalDashboard({ sale, ledger, progress, towerFloors, initialTab = 'overview' }: PortalDashboardProps) {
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
  const balanceCompact = isCredit
    ? `${formatRupeesCompact(Math.abs(summary.closingBalance))} Cr`
    : formatRupeesCompact(summary.closingBalance)
  const balanceExact = isCredit
    ? `${formatCurrency(Math.abs(summary.closingBalance))} Cr`
    : formatCurrency(summary.closingBalance)

  const formatSigned = (n: number) => (n < 0 ? `${formatCurrency(Math.abs(n))} Cr` : formatCurrency(n))
  const billedNote = [
    `Principal ${formatCurrency(summary.principalBilled)}`,
    `GST ${formatCurrency(summary.gstBilled)}`,
    summary.interestAccrued > 0 ? `Interest ${formatCurrency(summary.interestAccrued)}` : '',
  ].filter(Boolean).join(' · ')
  const receivedNote = [
    `Principal ${formatCurrency(summary.principalPaid)}`,
    `GST ${formatCurrency(summary.gstPaid)}`,
    summary.tdsAdjusted > 0 ? `TDS ${formatCurrency(summary.tdsAdjusted)}` : '',
  ].filter(Boolean).join(' · ')
  const balanceNote = [
    `Principal ${formatSigned(summary.principalBalance)}`,
    `GST ${formatSigned(summary.gstBalance)}`,
    summary.interestBalance > 0 ? `Interest ${formatCurrency(summary.interestBalance)}` : '',
  ].filter(Boolean).join(' · ')

  const lifecycleIdx = SALE_LIFECYCLE.indexOf(sale.status as (typeof SALE_LIFECYCLE)[number])
  const currentStep = lifecycleIdx >= 0 ? lifecycleIdx + 1 : 1
  const lifecycleLabels = SALE_LIFECYCLE.map((s) => SALE_STATUS[s]?.label ?? s)

  // Demands raised so far (each has a demand letter); stamp duty and registration are paid outside and have none
  const demandsRaised = sale.schedules.filter((s) => s.status !== 'UPCOMING' && !isOfflineCharge(s.description)).length
  const dueSchedules = sale.schedules.filter(
    (s) => OUTSTANDING_SCHEDULE_STATUSES.includes(s.status) && !isOfflineCharge(s.description),
  )

  const floorPlanUrl = `/api/portal/sales/${sale.id}/documents/floor-plan/unit`
  const ledgerPdfUrl = `/api/portal/sales/${sale.id}/ledger/pdf`

  const certificateMilestones = progress.timeline.filter((m) => m.hasCertificate)
  const agreementDocs = sale.documents.filter((d) => d.type !== 'POSSESSION_LETTER' && d.hasFile)
  const possessionDocs = sale.documents.filter((d) => d.type === 'POSSESSION_LETTER' && d.hasFile)
  const canViewPossession = possessionReady(sale.status)

  return (
    <div>
      <PageHeader
        eyebrow={
          <>
            <Badge variant="primary">{sale.project.name}</Badge>
            <StatusBadge kind="sale" status={sale.status} />
            {sale.project.reraNumber && <Badge variant="muted">RERA: {sale.project.reraNumber}</Badge>}
          </>
        }
        subtitle={`Unit ${sale.unit.unitNumber} · ${sale.unit.wingTitle} · Floor ${sale.unit.floorLabel} · ${sale.unit.configuration} (${sale.unit.carpetAreaSqft} sqft) · Booking ${sale.saleNumber}`}
      />

      {/* On a phone the sections are a bar along the bottom of the screen (Tabs bar) */}
      <div className="mb-6">
        <Tabs<PortalTab>
          label="Customer portal sections"
          active={tab}
          onChange={setTab}
          bar
          items={[
            { id: 'overview', icon: <Home aria-hidden="true" />, label: 'Overview', shortLabel: 'Home' },
            { id: 'construction', icon: <Building2 aria-hidden="true" />, label: `Construction (${progress.overallPercent}%)`, shortLabel: 'Progress' },
            {
              id: 'payments', icon: <Receipt aria-hidden="true" />, label: 'Demands & Receipts', shortLabel: 'Payments',
              badge: dueSchedules.length > 0 && (
                <Badge variant="danger" title={`${dueSchedules.length} ${dueSchedules.length === 1 ? 'demand' : 'demands'} to pay`}>
                  {dueSchedules.length}<span className="sr-only"> {dueSchedules.length === 1 ? 'demand' : 'demands'} to pay</span>
                </Badge>
              ),
            },
            { id: 'ledger', icon: <Layers aria-hidden="true" />, label: 'Account Ledger', shortLabel: 'Ledger' },
            { id: 'documents', icon: <FileText aria-hidden="true" />, label: 'Documents', shortLabel: 'Docs' },
          ]}
        />
      </div>

      {/* ── OVERVIEW TAB ───────────────────────────────────────────────────── */}
      {tab === 'overview' && (
        <div className="stack">
          {dueSchedules.length > 0 && summary.closingBalance > 0 && (
            <Alert variant="warning" title={`Payment due: ${formatCurrency(summary.closingBalance)}`}>
              <div className="flex justify-between items-center gap-3 wrap">
                <span>
                  {dueSchedules.length === 1
                    ? `${dueSchedules[0].description} is currently open.`
                    : `${dueSchedules.length} demands currently have an open balance.`}
                </span>
                <Button size="sm" onClick={() => setTab('payments')}>
                  View demands
                </Button>
              </div>
            </Alert>
          )}

          <div className="grid grid-stats gap-4">
            <StatCard
              label="Total Billed"
              value={formatRupeesCompact(summary.totalDebits)}
              exact={formatCurrency(summary.totalDebits)}
              note={billedNote}
            />
            <StatCard
              label="Total Paid & Adjusted"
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
          </div>

          <Card>
            <CardHeader title="Booking Progress" />
            <StepBar step={currentStep} steps={lifecycleLabels} />
          </Card>

          <Card>
            <CardHeader
              title="Construction Snapshot"
              actions={
                <Button size="sm" variant="primary" onClick={() => setTab('construction')}>
                  <Building2 aria-hidden="true" /> Open 3D &amp; Building View
                </Button>
              }
            />
            <div className="flex justify-between items-center gap-3 wrap mb-2">
              <span className="font-medium">{progress.currentStageLabel}</span>
              <span className="text-sm text-muted">
                {progress.completedCount} of {progress.totalCount} milestones completed ({progress.overallPercent}%)
              </span>
            </div>
            <div
              className="progress-bar"
              role="progressbar"
              aria-valuenow={progress.overallPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Construction milestone completion"
            >
              <div className="progress-fill" style={{ width: `${progress.overallPercent}%` }} />
            </div>
            {progress.nextStageLabel && (
              <div className="text-sm text-muted mt-2">Next upcoming milestone: {progress.nextStageLabel}</div>
            )}
          </Card>

          <div className="grid grid-2 gap-6">
            <Card>
              <CardHeader title="Flat &amp; Booking Details" />
              <div className="kv-list">
                <div className="kv-row"><span className="kv-label">Project</span><span className="kv-value">{sale.project.name}</span></div>
                <div className="kv-row"><span className="kv-label">Unit Number</span><span className="kv-value">{sale.unit.unitNumber}</span></div>
                <div className="kv-row"><span className="kv-label">Wing &amp; Floor</span><span className="kv-value">{sale.unit.wingTitle} · Floor {sale.unit.floorLabel}</span></div>
                <div className="kv-row"><span className="kv-label">Configuration</span><span className="kv-value">{sale.unit.configuration}</span></div>
                <div className="kv-row"><span className="kv-label">RERA Carpet Area</span><span className="kv-value">{sale.unit.carpetAreaSqft} sqft</span></div>
                {sale.unit.builtupAreaSqft && (
                  <div className="kv-row"><span className="kv-label">Built-up Area</span><span className="kv-value">{sale.unit.builtupAreaSqft} sqft</span></div>
                )}
                {sale.carParkingCount > 0 && (
                  <div className="kv-row">
                    <span className="kv-label">Car Parking</span>
                    <span className="kv-value">{sale.parkingLines.join(', ')}</span>
                  </div>
                )}
                <div className="kv-row"><span className="kv-label">Agreement Value</span><span className="kv-value">{formatCurrency(sale.agreementValue)}</span></div>
                <div className="kv-row"><span className="kv-label">GST</span><span className="kv-value">{formatCurrency(sale.gstAmount)}</span></div>
                <div className="kv-row"><span className="kv-label">Booking Date</span><span className="kv-value">{formatDate(sale.bookingDate)}</span></div>
                <div className="kv-row"><span className="kv-label">Agreement Date</span><span className="kv-value">{sale.agreementDate ? formatDate(sale.agreementDate) : 'Pending'}</span></div>
                <div className="kv-row"><span className="kv-label">Handover Date</span><span className="kv-value">{sale.possessionDate ? formatDate(sale.possessionDate) : 'Pending'}</span></div>
              </div>
            </Card>

            <Card>
              <CardHeader title={`Applicant${sale.buyers.length > 1 ? 's' : ''} (${sale.buyers.length})`} />
              <div className="flex dir-col gap-3">
                {sale.buyers.map((b) => (
                  <div key={b.id} className="detail-tile">
                    <div className="flex justify-between items-center gap-2 wrap mb-2">
                      <span className="font-semibold">{b.fullName}</span>
                      <div className="row">
                        {b.isPrimary && <Badge variant="primary">Primary</Badge>}
                        {b.kycCount > 0 && (
                          <StatusBadge kind="kyc" status={b.kycVerified ? 'VERIFIED' : 'UPLOADED'} />
                        )}
                      </div>
                    </div>
                    <div className="text-sm text-muted">
                      PAN: {b.maskedPan ?? '—'} · Aadhaar: {b.maskedAadhaar ?? '—'}
                    </div>
                  </div>
                ))}

                <div className="detail-tile">
                  <div className="label-caps mb-1">Developer Office</div>
                  <div className="font-medium">{sale.project.companyName}</div>
                  <div className="text-sm text-muted">{sale.project.address}</div>
                  {sale.project.contactNumbers && (
                    <div className="text-sm text-secondary mt-1">Contact: {sale.project.contactNumbers}</div>
                  )}
                </div>
              </div>
            </Card>
          </div>
        </div>
      )}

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

      {/* ── PAYMENTS & DEMANDS TAB ─────────────────────────────────────────── */}
      {tab === 'payments' && (
        <div className="stack">
          <Card>
            <CardHeader title={`Payment Schedule & Demands (${demandsRaised} raised)`} />
            {sale.schedules.length === 0 ? (
              <EmptyState>No payment schedule available yet</EmptyState>
            ) : (
              <Table flush stack="tablet">
                <thead>
                  <tr>
                    <th>Milestone / Stage</th>
                    <th>Status</th>
                    <th>Due Date</th>
                    <th className="text-right">Principal + GST</th>
                    <th className="text-right">Paid</th>
                    <th>Demand Letter</th>
                  </tr>
                </thead>
                <tbody>
                  {sale.schedules.map((s) => {
                    const offline = isOfflineCharge(s.description)
                    const canDownloadDemand = s.status !== 'UPCOMING' && !offline
                    const totalPaid = offlinePaid(s) ? s.principalAmount + s.gstAmount : s.paidPrincipal + s.paidGst + s.paidInterest
                    const demandPdfUrl = `/api/portal/sales/${sale.id}/demands/${s.id}/pdf`
                    return (
                      <tr key={s.id}>
                        <Td lead>
                          <div className="font-medium">{s.description}</div>
                          {offline && <div className="text-xs text-muted">{OFFLINE_CHARGE_NOTE}</div>}
                          {s.interestAmount > 0 && (
                            <div className="text-xs text-danger">Includes {formatCurrency(s.interestAmount)} late interest</div>
                          )}
                        </Td>
                        <Td label="Status">
                          <StatusBadge kind="schedule" status={s.status} />
                        </Td>
                        <Td label="Due Date" className="text-muted nowrap">
                          {dueDateText(s)}
                        </Td>
                        <Td label="Principal + GST" className="text-right nowrap">
                          <div>{formatCurrency(s.principalAmount)}</div>
                          <div className="text-xs text-muted">+ {formatCurrency(s.gstAmount)} GST</div>
                        </Td>
                        <Td label="Paid" className="text-right nowrap text-success font-medium">
                          {totalPaid > 0 ? formatCurrency(totalPaid) : '—'}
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
                            <span className="text-xs text-muted">{offline ? 'Offline' : 'Not raised yet'}</span>
                          )}
                        </Td>
                      </tr>
                    )
                  })}
                </tbody>
              </Table>
            )}
          </Card>

          <Card>
            <CardHeader title={`Receipts & TDS Credits (${sale.receipts.length})`} />
            {sale.receipts.length === 0 ? (
              <EmptyState>No payments recorded yet</EmptyState>
            ) : (
              <Table flush stack="tablet">
                <thead>
                  <tr>
                    <th>Receipt</th>
                    <th>For</th>
                    <th>Paid towards</th>
                    <th>Mode</th>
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
                          <div className="font-medium">{r.isTds ? 'TDS Credit' : r.receiptNumber}</div>
                          <div className="text-xs text-muted">{formatDate(r.paymentDate)}</div>
                        </Td>
                        <Td label="For">{r.descriptions.join(', ')}</Td>
                        <Td label="Paid towards">{kindLabel}</Td>
                        <Td label="Mode">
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
                            <span className="text-xs text-muted">26QB credit</span>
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
          <div className="grid grid-stats gap-4">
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
          </div>

          <Card>
            <CardHeader
              title="Statement of Account"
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
              <EmptyState>No demands or payments recorded yet</EmptyState>
            ) : (
              <Table flush stack="tablet">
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
                  {ledger.entries.map((entry) => (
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

          <Alert variant="info">
            {OFFLINE_CHARGE_STATEMENT_NOTE}.
          </Alert>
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

export { templateLabel }
