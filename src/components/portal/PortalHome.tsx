'use client'

import { Building2, ChevronDown, ChevronRight, ChevronUp, CircleAlert, CircleCheck, FileText, type LucideIcon, Phone, Receipt, Upload } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Alert, Badge, Button, ButtonLink, Card, CardHeader, cn, Figure, SplitBar, StatusBadge, StepBar, WhatsAppLogo } from '@/components/ui'
import type { ConstructionProgressSummary } from '@/lib/construction-progress'
import { formatCurrency, formatDate, formatMonthYearLong } from '@/lib/format'
import { whatsappLink } from '@/lib/phone'
import { dueInWords, type PortalHomeSummary } from '@/lib/portal/home-summary'
import type { PortalTab } from '@/lib/portal/tabs'
import type { PortalUpdate, PortalUpdateKind } from '@/lib/portal/updates'
import { BUYER_SALE_STATUS, PAYMENT_KIND_LABEL, PAYMENT_KINDS, SALE_LIFECYCLE } from '@/lib/status'
import HowToPay from './HowToPay'
import type { PortalDashboardProps } from './PortalDashboard'

type PortalSale = PortalDashboardProps['sale']

/** The stages named on the Pay now card; the rest are on the Payments tab */
const STAGES_SHOWN = 3

/** Whole rupees: the landing page never shows paise (the exact amounts are on the Payments and Statement tabs) */
const whole = (n: number) => formatCurrency(n, 0)

interface PortalHomeProps {
  sale: PortalSale
  buyerName: string
  home: PortalHomeSummary
  updates: PortalUpdate[]
  progress: ConstructionProgressSummary
  onOpen: (tab: PortalTab) => void
}

/**
 * The Customer Portal's landing page. It answers, in this order: what do I pay now and by when, how much of my home have
 * I paid for, how is my building doing, what is new, whom do I ask. Every figure comes from portalHomeSummary, so the parts always add up.
 */
export default function PortalHome({ sale, buyerName, home, updates, progress, onOpen }: PortalHomeProps) {
  return (
    <div className="stack">
      <div className="portal-home-grid">
        {home.situation !== 'NONE' && <PayNowCard sale={sale} home={home} onOpen={onOpen} />}
        {home.situation !== 'NONE' && <PriceCard home={home} />}
        <BuildingCard sale={sale} progress={progress} onOpen={onOpen} />
        <UpdatesCard updates={updates} onOpen={onOpen} />
      </div>
      <OfficeCard sale={sale} buyerName={buyerName} />
      <BookingDetails sale={sale} />
    </div>
  )
}

function PayNowCard({ sale, home, onOpen }: { sale: PortalSale; home: PortalHomeSummary; onOpen: (tab: PortalTab) => void }) {
  const { situation, payNow, due, next } = home

  if (payNow.exact <= 0) {
    return (
      <Card className="portal-pay portal-pay-clear">
        <div className="portal-pay-title"><CircleCheck aria-hidden="true" /> {situation === 'ALL_PAID' ? 'All paid. Thank you' : 'Nothing to pay right now'}</div>
        {next && (
          <p className="portal-pay-next">
            Next payment: <strong>{whole(next.amount)}</strong> for {next.description}{next.on ? `, on ${formatDate(next.on)}` : ', when that stage is reached'}
          </p>
        )}
        <div className="portal-pay-actions">
          <Button onClick={() => onOpen('payments')}>{situation === 'ALL_PAID' ? 'See receipts' : 'See all payments'}</Button>
        </div>
      </Card>
    )
  }

  const more = due.length - STAGES_SHOWN
  const checking = PAYMENT_KINDS.filter((k) => sale.proofs.some((p) => p.kind === k && p.status === 'SENT'))
  return (
    <Card className={cn('portal-pay', situation === 'OVERDUE' ? 'portal-pay-overdue' : 'portal-pay-due')}>
      <div className="portal-pay-label">Pay now</div>
      <Figure className="portal-pay-amount">{whole(payNow.rupees)}</Figure>
      <div className="kv-list portal-pay-kinds">
        {PAYMENT_KINDS.filter((k) => payNow.byKind[k].exact > 0).map((k) => (
          <Row key={k} label={<>{PAYMENT_KIND_LABEL[k]}{k === 'PRINCIPAL' && payNow.interest > 0 && <span className="portal-pay-kind-note">Includes {whole(payNow.interest)} late interest</span>}</>}>{whole(payNow.byKind[k].rupees)}</Row>
        ))}
      </div>
      {checking.length > 0 && (
        <Alert variant="info" className="mt-4">
          You sent proof of payment for {checking.map((k) => PAYMENT_KIND_LABEL[k]).join(' and ')}. The amount goes down here once the office has checked it
        </Alert>
      )}
      <ul className="portal-due-list">
        {due.slice(0, STAGES_SHOWN).map((d) => (
          <li key={d.id} className="portal-due">
            <div className="min-w-0">
              <div className="font-medium">{d.description}</div>
              <div className="text-sm text-muted">{due.length > 1 && <>{whole(d.amount)} · </>}{d.dueDate ? `Due ${formatDate(d.dueDate)}` : 'No due date set'}</div>
            </div>
            <Badge variant={d.daysLate > 0 ? 'danger' : 'warning'}>{dueInWords(d)}</Badge>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="text-sm text-muted">and {more} more</p>}
      <div className="portal-pay-actions">
        <HowToPay sale={sale} payNow={payNow} />
        <Button onClick={() => onOpen('payments')}>See details</Button>
      </div>
    </Card>
  )
}

function PriceCard({ home }: { home: PortalHomeSummary }) {
  const { price, payNow, offline, paidInAdvance, notInStages, situation } = home
  // Late interest is not part of the price, so it is left out of the principal here
  const gstDue = payNow.byKind.GST.rupees
  return (
    <Card>
      <div className="portal-card-label">Your home costs</div>
      <Figure size="md" className="mb-4">{whole(price.total)}</Figure>
      <SplitBar
        parts={[
          { label: 'Paid', value: whole(price.paid), percent: price.paidPercent, tone: 'success' },
          { label: 'Due now', value: whole(price.dueNow), percent: price.dueNowPercent, tone: situation === 'OVERDUE' ? 'danger' : 'warning', note: gstDue > 0 && `Principal ${whole(price.dueNow - gstDue)} + GST ${whole(gstDue)}` },
          { label: 'Later', value: whole(price.later), percent: price.laterPercent, tone: 'muted' },
        ]}
      />
      <div className="portal-price-notes">
        <p>Includes GST{price.later > 0 && '. You pay the rest as each stage of the building is done'}</p>
        {notInStages > 0 && <p>{whole(notInStages)} of this is not in a payment stage yet. The office will tell you when to pay it</p>}
        {paidInAdvance > 0 && <p>Paid includes {whole(paidInAdvance)} you paid in advance</p>}
        {offline && (
          <p>Stamp duty and registration ({whole(offline.amount)}) {offline.paid ? 'are paid' : 'are separate, paid at the registration office'}</p>
        )}
      </div>
    </Card>
  )
}

function BuildingCard({ sale, progress, onOpen }: { sale: PortalSale; progress: ConstructionProgressSummary; onOpen: (tab: PortalTab) => void }) {
  const lastDone = progress.timeline.filter((m) => m.status === 'COMPLETED').at(-1)
  return (
    <Card>
      <div className="portal-card-label">Your building</div>
      {progress.totalCount === 0 ? (
        <p className="mb-4">The construction stages will appear here once the office adds them</p>
      ) : (
        <>
          <div className="portal-building-count">{progress.completedCount} of {progress.totalCount} stages done</div>
          <div
            className="progress-bar mb-4"
            role="progressbar"
            aria-valuenow={progress.completedCount}
            aria-valuemin={0}
            aria-valuemax={progress.totalCount}
            aria-label="Construction stages done"
          >
            <div className="progress-fill" style={{ width: `${progress.overallPercent}%` }} />
          </div>
          <div className="kv-list mb-4">
            {lastDone && <Row label="Last done">{lastDone.name}</Row>}
            {progress.nextStageLabel && <Row label="Next">{progress.nextStageLabel}</Row>}
            <Row label={`Your floor (${sale.unit.floorLabel})`}>{progress.buyerFloorConstructed ? 'Slab done' : 'Not reached yet'}</Row>
            {sale.project.expectedCompletion && <Row label="Expected completion">{formatMonthYearLong(sale.project.expectedCompletion)}</Row>}
          </div>
          {sale.project.expectedCompletion && <p className="text-sm text-muted mb-4">The completion month is an estimate and may change</p>}
        </>
      )}
      <Button onClick={() => onOpen('construction')}><Building2 aria-hidden="true" /> See your building</Button>
    </Card>
  )
}

const Row = ({ label, children }: { label: ReactNode; children: ReactNode }) => (
  <div className="kv-row"><span className="kv-label">{label}</span><span className="kv-value">{children}</span></div>
)

const UPDATE: Record<PortalUpdateKind, { icon: LucideIcon; text: (u: PortalUpdate) => string }> = {
  PAYMENT: { icon: CircleCheck, text: (u) => `We received ${whole(u.amount ?? 0)} for ${u.subject}` },
  TDS: { icon: CircleCheck, text: (u) => `TDS of ${whole(u.amount ?? 0)} added for ${u.subject}` },
  PROOF: { icon: Upload, text: (u) => `You sent a payment proof for ${u.subject}` },
  PROOF_REJECTED: { icon: CircleAlert, text: (u) => `Payment proof for ${u.subject} was not accepted` },
  REQUEST: { icon: Receipt, text: (u) => `Payment asked for: ${u.subject}` },
  STAGE: { icon: Building2, text: (u) => `Building stage done: ${u.subject}` },
  DOCUMENT: { icon: FileText, text: (u) => `New document: ${u.subject}` },
}

function UpdatesCard({ updates, onOpen }: { updates: PortalUpdate[]; onOpen: (tab: PortalTab) => void }) {
  return (
    <Card>
      <div className="portal-card-label">Latest updates</div>
      {updates.length === 0 ? (
        <p className="text-muted">Your payments, building stages and documents will be listed here</p>
      ) : (
        <ul className="portal-updates">
          {updates.map((u) => {
            const { icon: Icon, text } = UPDATE[u.kind]
            return (
              <li key={u.id}>
                <button type="button" className="portal-update" onClick={() => onOpen(u.tab)}>
                  <Icon aria-hidden="true" />
                  <span className="portal-update-text">
                    {text(u)}
                    <span className="portal-update-date">{formatDate(u.date)}</span>
                  </span>
                  <ChevronRight aria-hidden="true" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}

/** Who to ask, and one tap to reach them. The WhatsApp message says which flat it is about, so the office need not ask. */
function OfficeCard({ sale, buyerName }: { sale: PortalSale; buyerName: string }) {
  const { project, unit } = sale
  const main = project.contacts[0]
  return (
    <Card>
      <div className="portal-office">
        <div className="min-w-0">
          <div className="portal-card-label">Need help?</div>
          <div className="font-medium">{project.companyName}</div>
          <div className="text-sm text-muted">{project.address}</div>
          {project.contactNumbers && <div className="text-sm text-secondary mt-1">{project.contactNumbers}</div>}
        </div>
        {main && (
          <div className="portal-office-actions">
            <ButtonLink href={main.tel} aria-label={`Call the office on ${main.label}`}><Phone aria-hidden="true" /> Call</ButtonLink>
            <ButtonLink
              href={whatsappLink(main.digits, `Hello, I am ${buyerName}. This is about Flat ${unit.unitNumber}, ${project.name} (booking ${sale.saleNumber}).`)}
              target="_blank"
              rel="noreferrer"
              aria-label={`WhatsApp the office on ${main.label}`}
            >
              <WhatsAppLogo /> WhatsApp
            </ButtonLink>
          </div>
        )}
      </div>
    </Card>
  )
}

/** Everything a buyer looks up now and then, closed until asked for: the flat, the booking, the applicants. */
function BookingDetails({ sale }: { sale: PortalSale }) {
  const [open, setOpen] = useState(false)
  const { unit, project } = sale
  const step = Math.max(0, SALE_LIFECYCLE.indexOf(sale.status as (typeof SALE_LIFECYCLE)[number])) + 1
  return (
    <div className="collapsible">
      <button type="button" className="collapsible-trigger" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Flat, booking and applicant details
        {open ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
      </button>
      {open && (
        <div className="collapsible-body">
          <StepBar step={step} steps={SALE_LIFECYCLE.map((s) => BUYER_SALE_STATUS[s].label)} />
          <div className="grid grid-2 gap-6">
            <div>
              <CardHeader title="Flat and booking" />
              <div className="kv-list">
                <Row label="Project">{project.name}</Row>
                {project.reraNumber && <Row label="RERA number">{project.reraNumber}</Row>}
                <Row label="Flat">{unit.unitNumber}</Row>
                <Row label="Wing and floor">{unit.wingTitle} · Floor {unit.floorLabel}</Row>
                <Row label="Type">{unit.configuration}</Row>
                <Row label="Carpet area (RERA)">{unit.carpetAreaSqft} sq ft</Row>
                {unit.builtupAreaSqft && <Row label="Built-up area">{unit.builtupAreaSqft} sq ft</Row>}
                {sale.carParkingCount > 0 && <Row label="Car parking">{sale.parkingLines.join(', ')}</Row>}
                <Row label="Booking number">{sale.saleNumber}</Row>
                <Row label="Price before GST (agreement value)"><span className="nowrap">{formatCurrency(sale.agreementValue)}</span></Row>
                <Row label="GST"><span className="nowrap">{formatCurrency(sale.gstAmount)}</span></Row>
                <Row label="Booked on">{formatDate(sale.bookingDate)}</Row>
                <Row label="Agreement signed on">{sale.agreementDate ? formatDate(sale.agreementDate) : 'Not yet'}</Row>
                <Row label="Keys handed over on">{sale.possessionDate ? formatDate(sale.possessionDate) : 'Not yet'}</Row>
              </div>
            </div>
            <div>
              <CardHeader title={sale.buyers.length > 1 ? `Applicants (${sale.buyers.length})` : 'Applicant'} />
              <div className="flex dir-col gap-3">
                {sale.buyers.map((b) => (
                  <div key={b.id} className="detail-tile">
                    <div className="flex justify-between items-center gap-2 wrap mb-2">
                      <span className="font-semibold">{b.fullName}</span>
                      <div className="row">
                        {b.isPrimary && <Badge variant="primary">Primary</Badge>}
                        {b.kycCount > 0 && <StatusBadge kind="kyc" status={b.kycVerified ? 'VERIFIED' : 'UPLOADED'} />}
                      </div>
                    </div>
                    <div className="text-sm text-muted">PAN: {b.maskedPan ?? 'Not given'} · Aadhaar: {b.maskedAadhaar ?? 'Not given'}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
