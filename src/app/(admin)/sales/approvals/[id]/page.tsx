import Link from 'next/link'
import { notFound } from 'next/navigation'
import { auth } from '@/lib/auth'
import { can } from '@/lib/authz'
import TopNav from '@/components/layout/TopNav'
import RequestActions from '@/components/sales/RequestActions'
import { Alert, BackLink, Badge, ButtonLink, Card, CardHeader, PageHeader, StatusBadge, Table, Td } from '@/components/ui'
import { floorLabel } from '@/lib/building-structure'
import { formatCurrency, formatDate, formatDateTimeLong, formatRupees } from '@/lib/format'
import { ratePerSqft } from '@/lib/minimum-price'
import { sumRupees } from '@/lib/money'
import { slotDetailLabel, type ParkingValues } from '@/lib/parking'
import { SALE_TYPE_LABEL, STAMP_DUTY_LABEL, type PlanSaleType } from '@/lib/payment-plans'
import { formatPhone } from '@/lib/phone'
import { maskedAadhaar, maskedPan } from '@/lib/pii'
import { percentOfPrice } from '@/lib/sales/editing-sale'
import { loadRequest, type RequestEvent } from '@/lib/sales/request-view'

const ACTION: Record<string, string> = { submitted: 'entered this sale', changed: 'changed it', sent_back: 'sent it back', approved: 'approved it', rejected: 'rejected it', withdrawn: 'withdrew it' }

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="kv-row"><span className="kv-label">{label}</span><span className="kv-value">{children}</span></div>
)

/** Check a new sale before it is made: everything that was entered on one page, and what deserves a second look. */
export default async function CheckSalePage(props: PageProps<'/sales/approvals/[id]'>) {
  const [session, { id }] = await Promise.all([auth(), props.params])
  const user = session?.user
  const loaded = user && can(user.role, 'staff') ? await loadRequest(id, user) : null
  if (!user || !loaded) notFound()
  const { request, history, sale, enteredBy, checkedBy } = loaded
  const { project, unit } = request
  const open = request.status === 'WAITING' || request.status === 'SENT_BACK'
  const canDecide = can(user.role, 'admin')
  const price = Number(request.agreementValue)

  return (
    <>
      <TopNav title={open ? 'Check New Sale' : 'New Sale'} subtitle={`${project.name} · ${unit.unitNumber} · ${unit.configuration}`} />
      <div className="admin-content">
        <PageHeader
          eyebrow={<StatusBadge kind="saleRequest" status={request.status} />}
          subtitle={`Entered by ${enteredBy} on ${formatDateTimeLong(request.createdAt)}`}
          actions={
            <>
              {open && <RequestActions id={id} version={request.version} unit={unit.unitNumber} waiting={request.status === 'WAITING'} canDecide={canDecide} isOwn={request.createdById === user.id} />}
              {request.sale && !request.sale.deletedAt && <ButtonLink href={`/sales/${request.sale.id}`} variant="primary">Open sale {request.sale.saleNumber}</ButtonLink>}
              <BackLink href="/sales/approvals">Back to Approvals</BackLink>
            </>
          }
        />

        {request.status === 'SENT_BACK' && <Alert variant="warning" className="mb-6" title={`Sent back by ${checkedBy}`}>{request.note}</Alert>}
        {request.status === 'REJECTED' && <Alert variant="danger" noScroll className="mb-6" title={`Rejected by ${checkedBy}`}>{request.note}</Alert>}
        {request.status === 'APPROVED' && <Alert variant="success" className="mb-6">Approved by {checkedBy}{request.checkedAt ? ` on ${formatDateTimeLong(request.checkedAt)}` : ''}. The details are on the sale.</Alert>}
        {request.status === 'WAITING' && !canDecide && <Alert variant="info" className="mb-6">This sale waits for an administrator to approve it. The unit is on hold meanwhile.</Alert>}

        {sale && sale.points.length > 0 && (
          <Alert variant="warning" className="mb-6" title="Worth a second look">
            <ul className="mt-2 pl-5 mb-0">
              {sale.points.map((p) => <li key={p.text}>{p.text}{p.href && <> · <Link href={p.href}>Open that sale</Link></>}</li>)}
            </ul>
          </Alert>
        )}

        {sale ? <Details sale={sale} loaded={loaded} /> : (
          <Card className="mb-6">
            <CardHeader title="Sale" />
            <div className="kv-list">
              <Row label="Unit">{unit.unitNumber} · {unit.configuration}</Row>
              <Row label="Agreement Value">{formatCurrency(price)}</Row>
            </div>
            {request.status !== 'APPROVED' && <p className="text-sm text-muted mt-3 mb-0">The buyers&apos; details were removed when it was {request.status === 'REJECTED' ? 'rejected' : 'withdrawn'}.</p>}
          </Card>
        )}

        <Card>
          <CardHeader title="What Happened" />
          <div className="flex dir-col gap-2">{history.map((e) => <Event key={e.id} event={e} />)}</div>
        </Card>
      </div>
    </>
  )
}

function Event({ event }: { event: RequestEvent }) {
  return (
    <div className="detail-tile">
      <div className="flex justify-between gap-3 wrap">
        <span><strong>{event.by}</strong> {event.ownSale ? 'approved it, having entered it too' : ACTION[event.action] ?? event.action}</span>
        <span className="text-sm text-muted">{formatDateTimeLong(event.at)}</span>
      </div>
      {event.note && <p className="text-secondary mt-1 mb-0">{event.note}</p>}
      {event.changes.length > 0 && (
        <ul className="text-sm text-secondary mt-1 mb-0 pl-5">
          {event.changes.map((c, i) => <li key={i}>{c.what}{c.from !== undefined || c.to !== undefined ? `: ${c.from ?? '—'} → ${c.to ?? '—'}` : ''}</li>)}
        </ul>
      )}
    </div>
  )
}

type Loaded = NonNullable<Awaited<ReturnType<typeof loadRequest>>>
function Details({ sale: { form, charges, tenant }, loaded: { request } }: { sale: NonNullable<Loaded['sale']>; loaded: Loaded }) {
  const { project, unit } = request
  const plan = form.paymentSchedules ?? []
  const rate = ratePerSqft(form.agreementValue, unit, form.saleType)
  const total = sumRupees([form.agreementValue, charges.gstAmount, charges.stampDuty, charges.registrationCharges, charges.parkingCharge, charges.other.total, charges.other.gst])
  const spaces = request.parkingSlots.length > 0
    ? request.parkingSlots.map((s) => slotDetailLabel(project.parkingFields, (s.values ?? {}) as ParkingValues, s.type))
    : [[form.parkingPodiumLevel, form.parkingFloor, form.parkingNumber].filter(Boolean).join(' · ') || `${charges.carParkingCount}`]
  const whenOf = (row: (typeof plan)[number]) =>
    row.autoRaise && row.raiseOn ? formatDate(row.raiseOn) : row.isBooking ? 'When approved' : row.milestoneId ? 'When this stage is done' : row.description === STAMP_DUTY_LABEL ? 'At registration' : '—'

  return (
    <>
      <Card className="mb-6">
        <CardHeader title={`Buyers (${form.buyers.length})`} />
        <div className="grid grid-auto gap-4">
          {form.buyers.map((b, i) => (
            <div key={b.id} className="panel">
              <div className="flex items-center justify-between gap-2 mb-2"><span className="font-semibold">{b.fullName}</span><Badge variant={i === 0 ? 'primary' : 'muted'}>{i === 0 ? 'Primary' : 'Co-owner'}</Badge></div>
              <div className="kv-list">
                <Row label="PAN">{maskedPan(b.panNumber)}</Row>
                <Row label="Aadhaar">{b.aadhaarNumber ? maskedAadhaar(b.aadhaarNumber) : 'Not given'}</Row>
                <Row label="Mobile">{b.whatsappNumber ? formatPhone(b.whatsappNumber) : 'Not given'}</Row>
                <Row label="Email">{b.email || 'Not given'}</Row>
                <Row label="Address">{b.address}</Row>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <div className="grid grid-2 gap-6 mb-6">
        <Card>
          <CardHeader title="Price" />
          <div className="kv-list">
            <Row label="Agreement Value">{formatCurrency(form.agreementValue)}</Row>
            {rate !== null && <Row label="Per sq ft (carpet)">{formatRupees(rate)}</Row>}
            <Row label="GST">{formatCurrency(charges.gstAmount)}</Row>
            <Row label="Stamp Duty">{formatCurrency(charges.stampDuty)}</Row>
            <Row label="Reg. Charges">{formatCurrency(charges.registrationCharges)}</Row>
            {charges.parkingCharge > 0 && <Row label="Car Parking">{formatCurrency(charges.parkingCharge)}</Row>}
            {charges.other.total > 0 && <Row label="Other Charges">{formatCurrency(sumRupees([charges.other.total, charges.other.gst]))}</Row>}
            <div className="kv-row kv-row-total"><span className="kv-label">Total</span><span className="kv-value">{formatCurrency(total)}</span></div>
          </div>
        </Card>
        <Card>
          <CardHeader title="Unit and Booking" />
          <div className="kv-list">
            <Row label="Project">{project.name}</Row>
            <Row label="Unit">{unit.unitNumber} · {unit.configuration}</Row>
            {!project.singleWing && <Row label="Wing">{unit.floor.wing.name}</Row>}
            <Row label="Floor">{floorLabel(unit.floor.floorNumber)}</Row>
            <Row label="Carpet Area">{unit.carpetAreaSqft} sqft</Row>
            <Row label="Sale Type">{SALE_TYPE_LABEL[(form.saleType ?? 'FRESH') as PlanSaleType]}</Row>
            {tenant && <Row label="Tenant">{tenant.name} (old flat {tenant.oldFlatNumber})</Row>}
            <Row label="Parking">{charges.carParking ? <>{spaces.map((s) => <div key={s}>{s}</div>)}{charges.parkingIncluded && <div className="text-muted text-sm">Included in the price</div>}</> : 'None'}</Row>
            <Row label="Booking Date">{formatDate(form.bookingDate)}</Row>
            <Row label="Booking Amount">{form.bookingAmount ? formatCurrency(form.bookingAmount) : 'As the payment plan'}</Row>
          </div>
        </Card>
      </div>

      <Card className="mb-6">
        <CardHeader title="Payment Plan" />
        {plan.length === 0 ? <p className="text-muted mb-0">No payment plan was entered</p> : (
          <Table flush stack>
            <thead><tr><th>Instalment</th><th>Demand sent</th><th className="text-right">Share</th><th className="text-right">Amount</th><th className="text-right">GST</th></tr></thead>
            <tbody>
              {plan.map((row, i) => {
                const share = percentOfPrice(row.description, row.principalAmount, form.agreementValue)
                return (
                <tr key={i}>
                  <Td label="Instalment" className="font-medium">{row.description}</Td>
                  <Td label="Demand sent" className="text-muted">{whenOf(row)}</Td>
                  <Td label="Share" className="text-right text-muted">{share !== undefined ? `${share}%` : '—'}</Td>
                  <Td label="Amount" className="text-right nowrap">{formatCurrency(row.principalAmount)}</Td>
                  <Td label="GST" className="text-right nowrap">{row.gstAmount ? formatCurrency(row.gstAmount) : '—'}</Td>
                </tr>
                )
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  )
}
