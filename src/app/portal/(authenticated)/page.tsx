import { redirect } from 'next/navigation'
import PortalDashboard from '@/components/portal/PortalDashboard'
import PortalShell from '@/components/portal/PortalShell'
import { accountsByKind } from '@/lib/bank-accounts'
import { floorLabel, wingTitle } from '@/lib/building-structure'
import { computeConstructionProgress } from '@/lib/construction-progress'
import { getOverdueBucket, interestPolicyOf, standingOfSchedule } from '@/lib/interest'
import { buildSaleLedger } from '@/lib/ledger'
import { slotDetailLabel, type ParkingValues } from '@/lib/parking'
import { typicalFloorPlanFile } from '@/lib/floor-plan'
import { isOfflineCharge } from '@/lib/payment-plans'
import { formatPhoneList, phoneLinks } from '@/lib/phone'
import { maskedAadhaar, maskedPan } from '@/lib/pii'
import { plain } from '@/lib/plain'
import { getPortalContext, loadPortalSaleForPhone } from '@/lib/portal/auth'
import { portalHomeSummary, stageAmounts } from '@/lib/portal/home-summary'
import { PORTAL_SIGN_IN_AGAIN } from '@/lib/portal/session'
import { portalTabOf } from '@/lib/portal/tabs'
import { completionToShow, portalUpdates } from '@/lib/portal/updates'
import { isTdsPayment, type PaymentKind } from '@/lib/status'
import { templateLabel } from '@/lib/template-constants'

export default async function CustomerPortalPage(props: PageProps<'/portal'>) {
  const ctx = await getPortalContext()
  if (!ctx) redirect(PORTAL_SIGN_IN_AGAIN)

  const searchParams = await props.searchParams
  const requestedSaleId = typeof searchParams?.saleId === 'string' ? searchParams.saleId : ctx.sales[0].saleId
  const activeSaleSummary = ctx.sales.find((s) => s.saleId === requestedSaleId) ?? ctx.sales[0]

  const loaded = await loadPortalSaleForPhone(activeSaleSummary.saleId, ctx.phone)
  if (!loaded) redirect(PORTAL_SIGN_IN_AGAIN)
  const { sale, owned, allSales } = loaded

  const ledger = buildSaleLedger(sale)
  const ownFloorPlan = sale.unit.unitType?.floorPlanUrl ?? sale.unit.floor.floorPlanUrl
  const initialTab = portalTabOf(searchParams?.tab)
  const wing = sale.unit.floor.wing
  const maxFloorInStructure = wing.floors.reduce((max, f) => Math.max(max, f.floorNumber), 0)
  const totalFloors = Math.max(wing.totalFloors, maxFloorInStructure, 1)

  const progress = computeConstructionProgress({
    milestones: sale.project.milestones,
    plans: sale.project.paymentPlans,
    totalFloors,
    buyerFloor: sale.unit.floor.floorNumber,
  })

  const towerFloors = wing.floors.map((f) => ({
    floorNumber: f.floorNumber,
    units: f.units.map((u) => ({
      id: u.id,
      unitNumber: u.unitNumber,
      configuration: u.configuration,
      category: u.category,
      carpetAreaSqft: Number(u.carpetAreaSqft),
    })),
  }))

  const parkingLines: string[] = sale.parkingSlots.length > 0
    ? sale.parkingSlots.map((s) => slotDetailLabel(sale.project.parkingFields, (s.values ?? {}) as ParkingValues, s.type))
    : [[sale.parkingPodiumLevel, sale.parkingFloor, sale.parkingNumber].filter(Boolean).join(' · ') || `${sale.carParkingCount} car ${sale.carParkingCount === 1 ? 'park' : 'parks'}`]

  const policy = interestPolicyOf(sale.project)
  const stages = sale.paymentSchedules.map((s) => ({
    id: s.id,
    description: s.description,
    status: s.status,
    principalAmount: Number(s.principalAmount),
    gstAmount: Number(s.gstAmount ?? 0),
    interestAmount: standingOfSchedule(s, policy).outstanding,
    dueDate: s.dueDate,
    demandGeneratedDate: s.demandGeneratedDate,
    autoRaise: s.autoRaise,
    raiseOn: s.raiseOn,
    payments: s.payments.map((p) => ({ amount: Number(p.amount), gstPaid: Number(p.gstPaid ?? 0), deletedAt: p.deletedAt })),
  }))
  const home = portalHomeSummary(stages, new Date(), sale.saleType === 'REDEVELOPMENT' ? 0 : Number(sale.agreementValue) + Number(sale.gstAmount))
  const schedules = stages.map((s) => ({
    id: s.id,
    description: s.description,
    // Worked out for today: the stored status is only brought up to date once a day
    status: isOfflineCharge(s.description) ? s.status : getOverdueBucket(s.dueDate, s.demandGeneratedDate, s.status),
    gstAmount: s.gstAmount,
    dueDate: s.dueDate ? s.dueDate.toISOString() : null,
    autoRaise: s.autoRaise,
    raiseOn: s.raiseOn ? s.raiseOn.toISOString() : null,
    ...stageAmounts(s),
  }))

  // Group live receipts by receiptNumber (and list TDS credits individually)
  const receiptMap = new Map<string, {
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
  }>()

  for (const s of sale.paymentSchedules) {
    for (const p of s.payments) {
      if (p.deletedAt) continue
      const tds = isTdsPayment(p)
      const key = tds ? `tds:${p.id}` : `rcp:${p.receiptNumber || p.id}`
      const pAmt = Number(p.amount)
      const gAmt = Number(p.gstPaid ?? 0)
      const iAmt = Number(p.interestPaid ?? 0)
      const existing = receiptMap.get(key)
      if (existing) {
        existing.principalAmount += pAmt
        existing.gstAmount += gAmt
        existing.interestAmount += iAmt
        existing.totalAmount += pAmt + gAmt + iAmt
        if (!existing.descriptions.includes(s.description)) {
          existing.descriptions.push(s.description)
        }
      } else {
        receiptMap.set(key, {
          id: p.id,
          receiptNumber: p.receiptNumber,
          paymentDate: p.paymentDate.toISOString(),
          mode: p.mode,
          referenceNumber: p.referenceNumber,
          descriptions: [s.description],
          totalAmount: pAmt + gAmt + iAmt,
          principalAmount: pAmt,
          gstAmount: gAmt,
          interestAmount: iAmt,
          isTds: tds,
        })
      }
    }
  }

  const receipts = [...receiptMap.values()].sort(
    (a, b) => new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime(),
  )

  const savedContacts = sale.project.contactNumbers ?? sale.project.company.contactNumbers
  const contactNumbers = formatPhoneList(savedContacts)
  const updates = portalUpdates({
    saleStatus: sale.status,
    bookingDate: sale.bookingDate,
    receipts,
    demands: sale.paymentSchedules,
    proofs: sale.paymentProofs,
    milestones: progress.timeline,
    documents: sale.documents.map((d) => ({ id: d.id, type: d.type, label: templateLabel(d.type, d.template?.name ?? ''), createdAt: d.createdAt, hasFile: Boolean(d.pdfUrl), template: d.template })),
  })
  const projectAddress = sale.project.city && !sale.project.address.toLowerCase().includes(sale.project.city.toLowerCase())
    ? `${sale.project.address}, ${sale.project.city}`
    : sale.project.address

  const portalSale = {
    id: sale.id,
    saleNumber: sale.saleNumber,
    saleType: sale.saleType,
    status: sale.status,
    agreementValue: Number(sale.agreementValue),
    gstAmount: Number(sale.gstAmount),
    stampDuty: sale.stampDuty ? Number(sale.stampDuty) : null,
    registrationCharges: sale.registrationCharges ? Number(sale.registrationCharges) : null,
    bookingDate: sale.bookingDate.toISOString(),
    agreementDate: sale.agreementDate ? sale.agreementDate.toISOString() : null,
    possessionDate: sale.possessionDate ? sale.possessionDate.toISOString() : null,
    carParkingCount: sale.carParkingCount,
    parkingLines,
    project: {
      name: sale.project.name,
      reraNumber: sale.project.reraNumber,
      address: projectAddress,
      city: sale.project.city,
      contactNumbers,
      contacts: phoneLinks(savedContacts),
      accounts: accountsByKind(sale.project.bankAccounts),
      expectedCompletion: completionToShow(sale.project, sale.possessionDate),
      companyName: sale.project.company.name,
      hasElevationImage: Boolean(sale.project.elevationImageUrl),
      elevationPlinthPercent: sale.project.elevationPlinthPercent,
      elevationRoofPercent: sale.project.elevationRoofPercent,
    },
    unit: {
      id: sale.unit.id,
      unitNumber: sale.unit.unitNumber,
      configuration: sale.unit.configuration,
      carpetAreaSqft: Number(sale.unit.carpetAreaSqft),
      builtupAreaSqft: sale.unit.builtupAreaSqft ? Number(sale.unit.builtupAreaSqft) : null,
      floorLabel: floorLabel(sale.unit.floor.floorNumber),
      wingTitle: wingTitle(sale.project.singleWing, wing.name),
      // The unit type's own plan, else the floor's, else (a flat) the picture of a typical layout, as on the building view
      hasFloorPlan: Boolean(ownFloorPlan || typicalFloorPlanFile(sale.unit.configuration)),
      floorPlanIsTypical: !ownFloorPlan && Boolean(typicalFloorPlanFile(sale.unit.configuration)),
    },
    buyers: sale.buyers.map((b) => ({
      id: b.id,
      fullName: b.fullName,
      isPrimary: b.isPrimary,
      maskedPan: b.panNumber ? maskedPan(b.panNumber) : null,
      maskedAadhaar: b.aadhaarNumber ? maskedAadhaar(b.aadhaarNumber) : null,
      kycCount: b.kycDocuments.length,
      kycVerified: b.kycDocuments.length > 0 && b.kycDocuments.every((k) => k.status === 'VERIFIED'),
    })),
    schedules,
    receipts,
    proofs: sale.paymentProofs.map((p) => ({ id: p.id, kind: p.kind as PaymentKind, status: p.status, reason: p.reason, receiptNumber: p.receiptNumber, sentOn: p.createdAt.toISOString() })),
    documents: sale.documents.map((d) => ({
      id: d.id,
      type: d.type,
      label: templateLabel(d.type, d.template?.name ?? ''),
      status: d.status,
      createdAt: d.createdAt.toISOString(),
      hasFile: Boolean(d.pdfUrl),
    })),
  }

  return (
    <PortalShell
      activeSaleId={sale.id}
      sales={allSales.map((s) => ({
        saleId: s.saleId,
        saleNumber: s.saleNumber,
        projectName: s.projectName,
        unitNumber: s.unitNumber,
        configuration: s.configuration,
      }))}
    >
      <PortalDashboard
        sale={plain(portalSale)}
        buyerName={owned.buyerName}
        home={plain(home)}
        updates={updates}
        ledger={plain(ledger)}
        progress={plain(progress)}
        initialTab={initialTab}
        towerFloors={plain(towerFloors)}
      />
    </PortalShell>
  )
}
