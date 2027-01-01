'use client'

import { ArrowRight, Maximize2, Plus, X } from 'lucide-react'
import { Button, ButtonLink } from '@/components/ui'
import { useTheme } from '@/lib/client/theme'
import { formatRupees } from '@/lib/format'
import { typicalFloorPlanFile } from '@/lib/floor-plan'
import { ON_HOLD_STATUS, isUnsold, unitStatusLabel } from '@/lib/status'
import InquiryCard, { type InquiryAction } from './InquiryCard'
import type { InquiryData } from './InquiryModals'
import { tint, type UnitData } from './building-model'

export function floorPlanSrc(unit: { configuration: string; floorPlanUrl?: string | null }) {
  if (unit.floorPlanUrl) return unit.floorPlanUrl
  return `/${typicalFloorPlanFile(unit.configuration) ?? 'floorplan-1bhk.png'}`
}

interface Props {
  unit: UnitData
  wingName: string
  singleWing: boolean
  /** Height to match the building view on desktop; ignored when the panel sits below it. */
  height: number | null
  inquiries: InquiryData[] | null
  repeatCount: (mobile: string) => number
  canDelete: boolean
  /** May enter an inquiry and give a quote */
  canQuote: boolean
  /** May enter a new sale of this project */
  canSell: boolean
  /** May open Building Setup (an App Developer) */
  canSetUp: boolean
  onClose: () => void
  onEnlargePlan: () => void
  onCreateQuote: () => void
  onShowAllInquiries: () => void
  onInquiryAction: (type: InquiryAction, inquiry: InquiryData) => void
  onReopen: (inquiry: InquiryData) => void
  onDelete: (inquiry: InquiryData) => void
}

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="kv-row"><span className="kv-label">{label}</span><span className="kv-value">{children}</span></div>
)

/** Floor plan, details, sale link or "create quote", and past inquiries for the unit picked in the building or table. */
export default function UnitDetailPanel(p: Props) {
  const { unit } = p
  const theme = useTheme()
  const style = { ...tint(unit.status, theme), ...(p.height ? { '--bv-panel-h': `${p.height}px` } : {}) } as React.CSSProperties

  return (
    <aside className="bv-panel" style={style} aria-label={`Unit ${unit.unitNumber}`}>
      <div className="bv-panel-head">
        <div>
          <div className="bv-panel-unit">{unit.unitNumber}</div>
          {!p.singleWing && <div className="bv-panel-wing">{p.wingName}</div>}
        </div>
        <button type="button" className="bv-panel-close" onClick={p.onClose} aria-label="Close unit details"><X aria-hidden="true" /></button>
      </div>

      <div className="bv-plan">
        <span className="bv-plan-tag bv-plan-config">{unit.configuration}</span>
        <span className="bv-plan-tag bv-plan-area">{unit.carpetAreaSqft} sqft</span>
        {/* eslint-disable-next-line @next/next/no-img-element -- floor plans are user-uploaded files of unknown size */}
        <img src={floorPlanSrc(unit)} alt={`${unit.configuration} floor plan`} title="Click to enlarge" onClick={p.onEnlargePlan} />
        <button type="button" className="bv-plan-tag bv-plan-enlarge" onClick={p.onEnlargePlan}><Maximize2 /> Enlarge</button>
      </div>

      <div className="bv-panel-body">
        <span className="bv-status-pill">{unitStatusLabel(unit.status)}</span>

        <div className="kv-list">
          <Row label="Configuration">{unit.configuration}</Row>
          <Row label="Carpet Area">{unit.carpetAreaSqft} sqft</Row>
          {unit.builtupAreaSqft ? <Row label="Built-up Area">{unit.builtupAreaSqft} sqft</Row> : null}
        </div>

        {unit.saleId ? (
          <div className="bv-box">
            <div className="label-caps mb-2">Sale Details</div>
            <div className="kv-list">
              <Row label="Sale #"><span className="badge badge-muted">{unit.saleNumber}</span></Row>
              {unit.buyerName && <Row label="Buyer">{unit.buyerName}</Row>}
              {unit.agreementValue && <Row label="Agreement Value"><span className="text-success">{formatRupees(unit.agreementValue)}</span></Row>}
            </div>
            <ButtonLink href={`/sales/${unit.saleId}`} variant="primary" block className="mt-3">View Sale <ArrowRight /></ButtonLink>
          </div>
        ) : isUnsold(unit.status) ? (
          <div className="flex dir-col gap-2">
            {p.canQuote && <Button variant="primary" block onClick={p.onCreateQuote}><Plus /> New Inquiry</Button>}
            {p.canSell && <ButtonLink href={`/sales/new?unitId=${unit.id}`} variant="secondary" block><Plus /> New Sale</ButtonLink>}
          </div>
        ) : (
          <div className="bv-box text-sm text-secondary">
            {unit.status === 'BOOKED' && unit.bookedByName && (
              <div className="mb-2 text-primary">
                <div className="label-caps mb-1">Booked by</div>
                <div className="font-semibold">{unit.bookedByName}</div>
                {unit.bookedByMobile && <div>{unit.bookedByMobile}</div>}
              </div>
            )}
            {unit.status === ON_HOLD_STATUS ? (
              <>On hold: a new sale of this unit is waiting for approval.{unit.requestId && <ButtonLink href={`/sales/approvals/${unit.requestId}`} variant="primary" block className="mt-3">Open it <ArrowRight /></ButtonLink>}</>
            ) : unit.status === 'NOT_FOR_SALE' ? (
              <>This is a <strong>common area</strong> ({unit.configuration}), not for sale, so quotes and sales are not available. {p.canSetUp ? 'Change it back to a flat in Building Setup if that’s wrong.' : 'If that’s wrong, ask an App Developer to change it back to a flat.'}</>
            ) : (
              <>Marked as <strong>{unitStatusLabel(unit.status)}</strong> with no sale record (sold before this system was used), so quotes and sales are not available for this unit. {p.canSetUp ? 'Change its status in Building Setup if that’s wrong.' : 'If that’s wrong, ask an App Developer to change its status.'}</>
            )}
          </div>
        )}

        {unit.inquiryCount > 0 && p.inquiries === null && <div className="text-sm text-muted">Loading inquiries…</div>}
        {p.inquiries && p.inquiries.length > 0 && (
          <div className="flex dir-col gap-2">
            <div className="flex justify-between items-center">
              <span className="label-caps">Past Inquiries ({p.inquiries.length})</span>
              <button type="button" className="link-btn" onClick={p.onShowAllInquiries}>Show all</button>
            </div>
            {p.inquiries.map((inq) => (
              <InquiryCard key={inq.id} unit={unit} inquiry={inq} repeatCount={p.repeatCount(inq.mobileNumber)} canDelete={p.canDelete} canSell={p.canSell}
                onAction={p.onInquiryAction} onReopen={p.onReopen} onDelete={p.onDelete} />
            ))}
          </div>
        )}
      </div>
    </aside>
  )
}
