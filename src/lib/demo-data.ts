/**
 * Demo data for a new installation: three projects at different stages, with their buildings, common areas, payment plans,
 * parking, document templates, sales in every state, payments and inquiries. It is built with the app's own functions (createSale,
 * raiseMilestoneDemands, recordPayment...), events in date order, so every figure, demand and status is one the app itself
 * would have produced.
 *
 * Only for an installation with no projects (the installer asks; Settings offers it to a Super Admin). Nothing can reach a
 * real person: communication is off on every demo sale, the e-mail addresses are at example.com and the phone numbers are
 * in the range the UK regulator keeps for drama (+44 7700 900xxx), which is never given to anyone.
 */

import { randomUUID } from 'node:crypto'
import { prisma, transaction } from '@/lib/db'
import { fail } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { createAuditLog } from '@/lib/audit'
import { createProject } from '@/lib/projects/create-project'
import { deleteProject } from '@/lib/projects/delete-project'
import { createUnits } from '@/lib/building-create'
import { generateUnits, type ExtraPattern, type FloorPattern, type NumberingFormat, type UnitCategory } from '@/lib/building-structure'
import { savePaymentPlan, setComboNeeded } from '@/lib/payment-plan-store'
import { BOOKING_LABEL, STAMP_DUTY_LABEL, dueDateAfter, isOfflineCharge, unitTypeOfCategory, type PlanSaleType, type PlanUnitType } from '@/lib/payment-plans'
import { computeCharges, gstOn, pricingFromProject } from '@/lib/pricing'
import { fromPaise, percentOf, toPaise } from '@/lib/money'
import { fieldKey, parkingTypeName, slotUniqueKey } from '@/lib/parking'
import { SaleCreateSchema, createSale } from '@/lib/sales/create-sale'
import { raiseMilestoneDemands } from '@/lib/demand-raising'
import { recordPayment } from '@/lib/payments/record-payment'
import { syncSaleLifecycle } from '@/lib/sale-lifecycle'
import { addDays, computeQuoteCosts, syncUnitInquiryStatus, DEFAULT_QUOTE_VALIDITY_DAYS } from '@/lib/inquiry'
import { runDailyInterestAndStatus } from '@/lib/scheduler'
import { NOT_FOR_SALE_STATUS } from '@/lib/status'
import { uploadFile } from '@/lib/storage'
import { DOCX_MIME } from '@/lib/template-constants'
import { buildSampleDocx } from '@/lib/template-sample'
import { requiredTemplateTypes } from '@/lib/template-tags'
import { validateTemplateMeta } from '@/lib/template-validation'

// ── What the demo is made of ─────────────────────────────────────────────────────────────────────────

interface TypeDef { key: string; category: UnitCategory; name: string; carpet: number; builtup?: number; rate?: number }
interface WingDef { name: string; patterns: { from: number; to: number; types: string[] }[]; extras?: { from: number; to: number; every?: number; types: string[] }[] }
interface PlanDef { name: string; saleType: PlanSaleType; unitType: PlanUnitType; isDefault: boolean; bookingPercent: number; items: [string, number][] }
/** How much of what has been demanded the buyer has paid: everything, nothing, or up to and including one milestone (and half of the next demand). */
type Paid = 'all' | 'none' | { through: string; half?: boolean }
interface SaleDef {
  unit: string
  buyers: string[]
  bookedDaysAgo: number
  saleType?: PlanSaleType
  plan?: string // else the default plan for the sale type and unit type
  agreementValue?: number // else carpet area × rate
  agreementDaysAgo?: number
  possessionDaysAgo?: number
  parking?: number
  paid: Paid
}
interface InquiryDef { unit: string; name: string; daysAgo: number; source: string; sourceDetail?: string; lost?: string }
interface ProjectDef {
  name: string
  type: 'FRESH' | 'REDEVELOPMENT' | 'MIXED'
  status: 'PLANNING' | 'UNDER_CONSTRUCTION' | 'READY' | 'COMPLETED'
  address: string
  city: string
  launchDaysAgo: number
  completionInDays: number // negative: completed that many days ago
  carParkingCharges: number
  carParkingIncluded?: boolean
  singleWing?: boolean
  numbering: NumberingFormat
  types: TypeDef[]
  wings: WingDef[]
  shops?: { from: number; to: number; types: string[] }[]
  offices?: { from: number; to: number; types: string[] }[]
  plans: PlanDef[]
  notSold?: { saleType: PlanSaleType; unitType: PlanUnitType }[]
  completed: [string, number][] // milestone, days ago
  parkingFields: string[]
  parking: { values: string[]; type: string; allottedTo?: string }[]
  /** Templates besides the ones every project of its type needs: [type, name] */
  extraTemplates?: [string, string][]
  sales: SaleDef[]
  inquiries: InquiryDef[]
}

const run = (prefix: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${String(from + i).padStart(2, '0')}`)

const PROJECTS: ProjectDef[] = [
  {
    // Early stage: one building, 1 and 2 BHK, plinth and first slab done
    name: 'Sunrise Residency', type: 'FRESH', status: 'UNDER_CONSTRUCTION',
    address: 'Survey No. 12, Baner Road, Baner', city: 'Pune', launchDaysAgo: 120, completionInDays: 720,
    carParkingCharges: 300000, singleWing: true, numbering: 'FNN',
    types: [
      { key: 'f1', category: 'FLAT', name: '1BHK', carpet: 420, builtup: 500, rate: 14000 },
      { key: 'f2', category: 'FLAT', name: '2BHK', carpet: 640, builtup: 760, rate: 13500 },
      { key: 'so', category: 'COMMON', name: 'Society Office', carpet: 200 },
      { key: 'gym', category: 'COMMON', name: 'Gym', carpet: 350 },
    ],
    wings: [{ name: 'A', patterns: [{ from: 1, to: 7, types: ['f1', 'f2', 'f2', 'f1'] }], extras: [{ from: 0, to: 0, types: ['so', 'gym'] }] }],
    plans: [
      { name: 'Construction Linked', saleType: 'FRESH', unitType: 'RESIDENTIAL', isDefault: true, bookingPercent: 10, items: [['Plinth', 15], ['1st Slab', 10], ['3rd Slab', 10], ['5th Slab', 10], ['7th Slab', 10], ['Brickwork', 10], ['Plastering', 10], ['Flooring', 5], ['Possession', 10]] },
      { name: '20:80', saleType: 'FRESH', unitType: 'RESIDENTIAL', isDefault: false, bookingPercent: 20, items: [['Possession', 80]] },
    ],
    completed: [['Plinth', 45], ['1st Slab', 9]],
    parkingFields: ['Level', 'Number'],
    parking: [...run('S-', 1, 12).map((n) => ({ values: ['Stilt', n], type: 'Stilt' })), ...run('O-', 1, 6).map((n) => ({ values: ['Open', n], type: 'Open' }))],
    sales: [
      { unit: '101', buyers: ['Rohan Kulkarni'], bookedDaysAgo: 100, agreementDaysAgo: 85, parking: 1, paid: 'all' },
      { unit: '104', buyers: ['Sneha Patil', 'Amit Patil'], bookedDaysAgo: 70, agreementDaysAgo: 55, paid: { through: 'Plinth', half: true } },
      { unit: '202', buyers: ['Vikram Joshi'], bookedDaysAgo: 60, agreementDaysAgo: 50, paid: { through: BOOKING_LABEL } },
      { unit: '303', buyers: ['Priya Deshmukh'], bookedDaysAgo: 20, plan: '20:80', agreementDaysAgo: 12, paid: 'all' },
      { unit: '502', buyers: ['Kunal Shah'], bookedDaysAgo: 4, paid: 'none' },
    ],
    inquiries: [
      { unit: '401', name: 'Neha Gupta', daysAgo: 3, source: 'WALK_IN' },
      { unit: '602', name: 'Arjun Mehta', daysAgo: 6, source: 'WEBSITE' },
      { unit: '701', name: 'Pooja Iyer', daysAgo: 30, source: 'BROKER', sourceDetail: 'Sai Properties', lost: 'PRICE_TOO_HIGH' },
    ],
  },
  {
    // Mid stage: two wings of 2 and 3 BHK, a refuge floor, a commercial block, new sales and rehab
    name: 'Skyline Towers', type: 'MIXED', status: 'UNDER_CONSTRUCTION',
    address: 'Plot 7, Ghodbunder Road, Kasarvadavali', city: 'Thane', launchDaysAgo: 400, completionInDays: 500,
    carParkingCharges: 500000, numbering: 'W-FNN',
    types: [
      { key: 't2', category: 'FLAT', name: '2BHK', carpet: 680, builtup: 800, rate: 16000 },
      { key: 't3', category: 'FLAT', name: '3BHK', carpet: 950, builtup: 1120, rate: 15500 },
      { key: 'ref', category: 'COMMON', name: 'Refuge Area', carpet: 300 },
      { key: 'so', category: 'COMMON', name: 'Society Office', carpet: 220 },
      { key: 'gym', category: 'COMMON', name: 'Gym', carpet: 600 },
      { key: 'club', category: 'COMMON', name: 'Club House', carpet: 900 },
      { key: 'shop', category: 'SHOP', name: 'Shop', carpet: 250, builtup: 300, rate: 26000 },
      { key: 'office', category: 'OFFICE', name: 'Office', carpet: 520, builtup: 600, rate: 21000 },
    ],
    wings: [
      { name: 'A', patterns: [{ from: 1, to: 12, types: ['t2', 't2', 't3', 't3'] }], extras: [{ from: 0, to: 0, types: ['so', 'gym'] }, { from: 7, to: 7, types: ['ref'] }] },
      { name: 'B', patterns: [{ from: 1, to: 12, types: ['t2', 't3', 't3', 't2'] }], extras: [{ from: 0, to: 0, types: ['club'] }, { from: 7, to: 7, types: ['ref'] }] },
    ],
    shops: [{ from: 0, to: 0, types: ['shop', 'shop', 'shop', 'shop', 'shop', 'shop'] }],
    offices: [{ from: 1, to: 2, types: ['office', 'office', 'office', 'office'] }],
    plans: [
      { name: 'Slab Linked', saleType: 'FRESH', unitType: 'RESIDENTIAL', isDefault: true, bookingPercent: 10, items: [['Plinth', 10], ['2nd Slab', 10], ['4th Slab', 10], ['6th Slab', 10], ['8th Slab', 10], ['10th Slab', 10], ['12th Slab', 10], ['Brickwork and Plaster', 10], ['Possession', 10]] },
      { name: 'Down Payment', saleType: 'FRESH', unitType: 'RESIDENTIAL', isDefault: false, bookingPercent: 20, items: [['Plinth', 70], ['Possession', 10]] },
      { name: 'Commercial', saleType: 'FRESH', unitType: 'COMMERCIAL', isDefault: true, bookingPercent: 20, items: [['Plinth', 20], ['4th Slab', 20], ['Possession', 40]] },
      { name: 'Rehab Extra Area', saleType: 'REDEVELOPMENT', unitType: 'RESIDENTIAL', isDefault: true, bookingPercent: 10, items: [['6th Slab', 40], ['Possession', 50]] },
    ],
    notSold: [{ saleType: 'REDEVELOPMENT', unitType: 'COMMERCIAL' }],
    extraTemplates: [['PAAA', 'PAAA (Redevelopment)']], // the rehab sale's agreement
    completed: [['Plinth', 300], ['2nd Slab', 220], ['4th Slab', 120], ['6th Slab', 40], ['8th Slab', 6]],
    parkingFields: ['Level', 'Number'],
    parking: [
      ...run('P1-', 1, 12).map((n) => ({ values: ['Podium 1', n], type: 'Stack' })),
      ...run('P2-', 1, 12).map((n) => ({ values: ['Podium 2', n], type: 'Stack' })),
      ...run('S-', 1, 6).map((n, i) => ({ values: ['Surface', n], type: 'Surface', allottedTo: i >= 4 ? 'Society (visitors)' : undefined })),
    ],
    sales: [
      { unit: 'A-101', buyers: ['Rahul Sharma'], bookedDaysAgo: 330, agreementDaysAgo: 310, parking: 1, paid: 'all' },
      { unit: 'A-301', buyers: ['Suresh Patkar'], saleType: 'REDEVELOPMENT', agreementValue: 1800000, bookedDaysAgo: 280, agreementDaysAgo: 270, paid: 'all' },
      { unit: 'SHOP NO 1', buyers: ['Ramesh Gupta'], bookedDaysAgo: 260, agreementDaysAgo: 240, paid: 'all' },
      { unit: 'A-503', buyers: ['Anjali Verma', 'Sanjay Verma'], bookedDaysAgo: 250, agreementDaysAgo: 235, parking: 2, paid: { through: '2nd Slab' } },
      { unit: 'B-204', buyers: ['Farhan Qureshi'], bookedDaysAgo: 200, agreementDaysAgo: 180, parking: 1, paid: { through: '6th Slab', half: true } },
      { unit: 'OFFICE NO 101', buyers: ['Kavita Rao'], bookedDaysAgo: 30, agreementDaysAgo: 20, paid: { through: 'Plinth' } },
      { unit: 'B-902', buyers: ['Meera Nair'], bookedDaysAgo: 3, paid: 'none' },
    ],
    inquiries: [
      { unit: 'B-1001', name: 'Deepak Malhotra', daysAgo: 2, source: 'REFERRAL', sourceDetail: 'Rahul Sharma' },
      { unit: 'A-1104', name: 'Ishita Banerjee', daysAgo: 5, source: 'WEBSITE' },
      { unit: 'SHOP NO 3', name: 'Manoj Agarwal', daysAgo: 4, source: 'WALK_IN' },
      { unit: 'B-603', name: 'Tanvi Kapoor', daysAgo: 45, source: 'BROKER', sourceDetail: 'Square Homes', lost: 'BOUGHT_ELSEWHERE' },
    ],
  },
  {
    // Completed: two wings of 1, 2 and 3 BHK, parking included in the price, handovers done
    name: 'Greenwood Enclave', type: 'FRESH', status: 'COMPLETED',
    address: 'Sector 21, Pradhikaran, Nigdi', city: 'Pune', launchDaysAgo: 1100, completionInDays: -150,
    carParkingCharges: 0, carParkingIncluded: true, numbering: 'W-FNN',
    types: [
      { key: 'g1', category: 'FLAT', name: '1BHK', carpet: 400, builtup: 480, rate: 9500 },
      { key: 'g2', category: 'FLAT', name: '2BHK', carpet: 600, builtup: 720, rate: 9000 },
      { key: 'g3', category: 'FLAT', name: '3BHK', carpet: 850, builtup: 1000, rate: 8800 },
      { key: 'so', category: 'COMMON', name: 'Society Office', carpet: 180 },
      { key: 'pump', category: 'COMMON', name: 'Pump Room', carpet: 120 },
      { key: 'elec', category: 'COMMON', name: 'Electrical Room', carpet: 100 },
      { key: 'terrace', category: 'COMMON', name: 'Terrace', carpet: 1500 },
    ],
    wings: [
      { name: 'A', patterns: [{ from: 1, to: 4, types: ['g1', 'g2', 'g2', 'g1'] }], extras: [{ from: 0, to: 0, types: ['so', 'pump'] }, { from: 5, to: 5, types: ['terrace'] }] },
      { name: 'B', patterns: [{ from: 1, to: 4, types: ['g2', 'g3', 'g3'] }], extras: [{ from: 0, to: 0, types: ['elec'] }] },
    ],
    plans: [
      { name: 'Construction Linked', saleType: 'FRESH', unitType: 'RESIDENTIAL', isDefault: true, bookingPercent: 10, items: [['Plinth', 15], ['2nd Slab', 15], ['4th Slab', 15], ['Brickwork', 15], ['Finishing', 15], ['Possession', 15]] },
    ],
    completed: [['Plinth', 950], ['2nd Slab', 800], ['4th Slab', 650], ['Brickwork', 450], ['Finishing', 300], ['Possession', 160]],
    parkingFields: ['Number'],
    extraTemplates: [['POSSESSION_LETTER', 'Handover letter']],
    parking: run('C-', 1, 20).map((n) => ({ values: [n], type: 'Covered' })),
    sales: [
      { unit: 'A-101', buyers: ['Nikhil Bhosale'], bookedDaysAgo: 1000, agreementDaysAgo: 980, parking: 1, paid: 'all', possessionDaysAgo: 140 },
      { unit: 'A-202', buyers: ['Swati Jadhav', 'Mahesh Jadhav'], bookedDaysAgo: 900, agreementDaysAgo: 880, parking: 1, paid: 'all', possessionDaysAgo: 120 },
      { unit: 'B-102', buyers: ['Aditya Kale'], bookedDaysAgo: 700, agreementDaysAgo: 690, paid: 'all' },
      { unit: 'B-302', buyers: ['Ritu Saxena'], bookedDaysAgo: 500, agreementDaysAgo: 480, parking: 1, paid: { through: 'Finishing' } },
      { unit: 'A-404', buyers: ['Gaurav Pawar'], bookedDaysAgo: 60, agreementDaysAgo: 50, paid: { through: 'Finishing', half: true } },
    ],
    inquiries: [
      { unit: 'A-302', name: 'Harsh Vora', daysAgo: 1, source: 'WALK_IN' },
      { unit: 'B-401', name: 'Lata Menon', daysAgo: 8, source: 'REFERRAL', sourceDetail: 'Aditya Kale' },
    ],
  },
]

const MODES = ['NEFT', 'RTGS', 'UPI', 'CHEQUE', 'IMPS'] as const
const BANKS = ['HDFC Bank', 'ICICI Bank', 'State Bank of India', 'Axis Bank', 'Kotak Mahindra Bank']

// ── Helpers ───────────────────────────────────────────────────────────────────────────────────────────

/** The day `n` days before today, at 11:00 (the daily job's hour). */
function daysAgo(n: number): Date {
  const d = new Date()
  d.setHours(11, 0, 0, 0)
  d.setDate(d.getDate() - n)
  return d
}

const earlier = (a: Date, b: Date) => (a < b ? a : b)

/** What a unit of this type is called in lists: its type name (1BHK, Gym...), or Shop / Office. */
const configurationOf = (t: TypeDef) => (t.category === 'SHOP' ? 'Shop' : t.category === 'OFFICE' ? 'Office' : t.name)

/** A person who cannot be reached: an example.com address and a number from the UK's reserved drama range. */
function contact(name: string, n: number) {
  const slug = name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '')
  return { email: `${slug}@example.com`, phone: `+447700900${String(100 + n).slice(-3)}` }
}

/** A made-up PAN in the right shape (five letters, four digits, a letter). */
const demoPan = (n: number) => `DMOPX${String(1000 + n)}Z`

export interface DemoSummary { projects: number; units: number; sales: number; payments: number; inquiries: number }

/** Whether demo data can be loaded: only while the installation has no projects. */
export async function demoDataAvailable(): Promise<boolean> {
  return (await prisma.project.count()) === 0
}

let loading = false

/**
 * Load the demo. Refused once any project exists, so it can never mix with real data. If a step fails, the projects made so
 * far are deleted again and the error is passed on.
 */
export async function loadDemoData(actorId: string): Promise<DemoSummary> {
  if (loading) throw fail('conflict', 'The demo data is being loaded already')
  if (!(await demoDataAvailable())) throw fail('conflict', 'Demo data can only be loaded while there are no projects')
  loading = true
  const made: string[] = []
  let companyMade: string | null = null
  try {
    let company = await prisma.company.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } })
    if (!company) {
      // A new installation has no company yet: the one the installer was given (COMPANY_NAME), filled in fully later in Companies
      company = await prisma.company.create({
        data: { name: process.env.COMPANY_NAME?.trim() || 'Neev Developers LLP', address: process.env.COMPANY_ADDRESS?.trim() || 'Pune, Maharashtra' },
        select: { id: true },
      })
      companyMade = company.id
    }

    const summary: DemoSummary = { projects: 0, units: 0, sales: 0, payments: 0, inquiries: 0 }
    const saleIds: string[] = []
    let person = 0
    for (const def of PROJECTS) {
      const result = await loadProject(def, company.id, actorId, () => ++person, made)
      summary.projects++
      summary.units += result.units
      summary.sales += result.saleIds.length
      summary.payments += result.payments
      summary.inquiries += result.inquiries
      saleIds.push(...result.saleIds)
    }

    // Age the overdue demands and work out their interest, as the daily job does
    await runDailyInterestAndStatus(new Date())
    // The demand letters and receipts made along the way are kept, not sent: communication is off on these sales
    await prisma.communicationLog.updateMany({ where: { saleId: { in: saleIds }, status: 'PENDING' }, data: { status: 'HELD' } })

    await createAuditLog({ userId: actorId, entityType: 'demo-data', entityId: company.id, action: 'loaded', newValues: summary })
    logger.info({ summary }, 'demo data loaded')
    return summary
  } catch (err) {
    logger.error({ err }, 'demo data could not be loaded; removing what was made')
    for (const id of made) await deleteProject(id, actorId).catch((e) => logger.error({ err: e, projectId: id }, 'demo project could not be removed'))
    if (companyMade) await prisma.company.delete({ where: { id: companyMade } }).catch(() => undefined)
    throw err
  } finally {
    loading = false
  }
}

async function loadProject(def: ProjectDef, companyId: string, actorId: string, nextPerson: () => number, made: string[]) {
  const project = await createProject({
    name: def.name, address: def.address, city: def.city, type: def.type, status: def.status, companyId,
    launchDate: daysAgo(def.launchDaysAgo), expectedCompletion: daysAgo(-def.completionInDays),
    carParkingCharges: def.carParkingCharges, carParkingIncluded: def.carParkingIncluded ?? false,
  })
  made.push(project.id)
  await addTemplates(project.id, [...requiredTemplateTypes(def.type).map((t): [string, string] => [t, '']), ...(def.extraTemplates ?? [])])

  // Unit types, then the building from floor patterns (as Building setup does)
  const typeIds = new Map<string, string>()
  const typeById = new Map<string, TypeDef>()
  for (const t of def.types) {
    const created = await prisma.unitType.create({
      data: {
        projectId: project.id, category: t.category, name: t.name, configuration: configurationOf(t),
        carpetAreaSqft: t.carpet, builtupAreaSqft: t.builtup ?? null, basePricePerSqft: t.rate ?? null,
      },
    })
    typeIds.set(t.key, created.id)
    typeById.set(created.id, t)
  }
  const ids = (keys: string[]) => keys.map((k) => typeIds.get(k)!)
  const patterns = (list: { from: number; to: number; types: string[] }[] = []): FloorPattern[] => list.map((p) => ({ from: p.from, to: p.to, unitTypeIds: ids(p.types) }))
  const extras = (list: WingDef['extras'] = []): ExtraPattern[] => list.map((x) => ({ from: x.from, to: x.to, every: x.every ?? 1, unitTypeIds: ids(x.types) }))
  const typeNames = Object.fromEntries([...typeById].map(([id, t]) => [id, t.name]))
  const { units, errors } = generateUnits(
    def.wings.map((w) => ({ name: w.name, patterns: patterns(w.patterns), extras: extras(w.extras) })),
    def.numbering, { shops: patterns(def.shops), offices: patterns(def.offices) }, typeNames,
  )
  if (errors.length > 0) throw new Error(`demo building: ${errors[0]}`)
  const built = await createUnits(project.id, units.map((u) => {
    const t = typeById.get(u.unitTypeId)!
    return {
      status: u.category === 'COMMON' ? NOT_FOR_SALE_STATUS : 'AVAILABLE', category: u.category, wing: u.wing, floor: u.floor, unitNumber: u.unitNumber,
      unitTypeId: u.unitTypeId, configuration: configurationOf(t),
      carpetAreaSqft: t.carpet, builtupAreaSqft: t.builtup ?? null, basePricePerSqft: t.rate ?? null,
    }
  }), { singleWing: def.singleWing ?? false })

  // Payment plans (they create the milestones), and the combinations the project does not sell
  await transaction(async (tx) => {
    for (const p of def.plans) {
      await savePaymentPlan(tx, project.id, null, { name: p.name, saleType: p.saleType, unitType: p.unitType, isDefault: p.isDefault, bookingPercent: p.bookingPercent, items: p.items.map(([name, percentOfAV]) => ({ name, percentOfAV })) })
    }
    for (const combo of def.notSold ?? []) await setComboNeeded(tx, project.id, combo, false)
  })

  // Parking
  const fields = def.parkingFields.map((name, i) => ({ name, key: fieldKey(name), sequence: i }))
  await prisma.parkingField.createMany({ data: fields.map((f) => ({ projectId: project.id, ...f })) })
  await prisma.parkingSlot.createMany({
    data: def.parking.map((s, i) => {
      const values = Object.fromEntries(fields.map((f, j) => [f.key, s.values[j]]))
      return { projectId: project.id, values, uniqueKey: slotUniqueKey(fields, values), type: parkingTypeName(s.type), allottedTo: s.allottedTo ?? null, sequence: i + 1 }
    }),
  })

  const unitByNumber = new Map((await prisma.unit.findMany({ where: { floor: { wing: { projectId: project.id } } } })).map((u) => [u.unitNumber, u]))
  const plans = await prisma.paymentPlan.findMany({ where: { projectId: project.id }, include: { items: { orderBy: { sequence: 'asc' }, include: { milestone: true } } } })
  const milestones = await prisma.constructionMilestone.findMany({ where: { projectId: project.id } })
  const milestoneByName = new Map(milestones.map((m) => [m.name, m]))
  const pricing = pricingFromProject(project)

  // 1. The sales, oldest first. Nothing is completed yet, so only each booking is demanded (on the day it was booked)
  const sales: { id: string; def: SaleDef; bookingDate: Date }[] = []
  for (const s of [...def.sales].sort((a, b) => b.bookedDaysAgo - a.bookedDaysAgo)) {
    const unit = unitByNumber.get(s.unit)
    if (!unit) throw new Error(`demo sale: no unit ${s.unit} in ${def.name}`)
    const saleType = s.saleType ?? 'FRESH'
    const unitType = unitTypeOfCategory(unit.category)
    const plan = plans.find((p) => p.saleType === saleType && p.unitType === unitType && (s.plan ? p.name === s.plan : p.isDefault))
    if (!plan) throw new Error(`demo sale: no plan for ${s.unit}`)
    const agreementValue = s.agreementValue ?? Math.round((unit.carpetAreaSqft * (unit.basePricePerSqft ?? 0)) / 1000) * 1000
    const parkingCount = s.parking ?? 0
    const separateParking = parkingCount > 0 && !project.carParkingIncluded
    const charges = computeCharges(pricing, agreementValue, separateParking)

    // The payment schedule the sale screen makes from the plan: the booking, each milestone's share, stamp duty and parking
    const shares = [{ milestoneId: null as string | null, description: BOOKING_LABEL, percent: plan.bookingPercent, isBooking: true }, ...plan.items.map((i) => ({ milestoneId: i.milestoneId as string | null, description: i.milestone.name, percent: i.percentOfAV, isBooking: false }))]
    let allotted = 0
    const rows = shares.map((sh, i) => {
      const principal = i === shares.length - 1 ? fromPaise(toPaise(agreementValue) - allotted) : percentOf(agreementValue, sh.percent)
      allotted += toPaise(principal)
      return { milestoneId: sh.milestoneId, description: sh.description, principalAmount: principal, gstAmount: gstOn(pricing, principal), isBooking: sh.isBooking || undefined }
    })
    if (charges.stampDuty + charges.registration > 0) rows.push({ milestoneId: null, description: STAMP_DUTY_LABEL, principalAmount: charges.stampDuty + charges.registration, gstAmount: 0, isBooking: undefined })
    if (separateParking) rows.push({ milestoneId: milestoneByName.get('Possession')?.id ?? null, description: parkingCount > 1 ? `Car Parking (${parkingCount} spaces)` : 'Car Parking', principalAmount: Number(project.carParkingCharges) * parkingCount, gstAmount: 0, isBooking: undefined })

    const free = await prisma.parkingSlot.findMany({ where: { projectId: project.id, saleId: null, allottedTo: null }, orderBy: { sequence: 'asc' }, take: parkingCount, select: { id: true } })
    const bookingDate = daysAgo(s.bookedDaysAgo)
    const input = SaleCreateSchema.parse({
      projectId: project.id, unitId: unit.id, saleType, agreementValue, bookingDate: bookingDate.toISOString(),
      carParking: parkingCount > 0, carParkingCount: parkingCount, parkingSlotIds: parkingCount > 0 ? free.map((f) => f.id) : undefined,
      buyers: s.buyers.map((name) => {
        const n = nextPerson()
        const c = contact(name, n)
        return { fullName: name, email: c.email, whatsappNumber: c.phone, panNumber: demoPan(n), address: `${n} Demo Lane, ${def.city}`, receiveComms: true }
      }),
      paymentSchedules: rows,
    })
    const sale = await createSale(input, actorId)
    // The booking was demanded on the day of booking, not today
    await prisma.paymentSchedule.updateMany({ where: { saleId: sale.id, milestoneId: null, description: BOOKING_LABEL }, data: { demandGeneratedDate: bookingDate, dueDate: dueDateAfter(bookingDate, project.bookingDueDays) } })
    await prisma.sale.update({ where: { id: sale.id }, data: { createdAt: bookingDate } })
    sales.push({ id: sale.id, def: s, bookingDate })
  }

  // 2. Construction, in date order: each completed milestone raises its demands on the sales booked by then. A sale booked
  // later has what was already due demanded on its booking day
  for (const [name, ago] of [...def.completed].sort((a, b) => b[1] - a[1])) {
    const m = milestoneByName.get(name)
    if (!m) throw new Error(`demo milestone: ${name} is in no plan of ${def.name}`)
    const on = daysAgo(ago)
    const done = await prisma.constructionMilestone.update({ where: { id: m.id }, data: { status: 'COMPLETED', actualDate: on, completedAt: on } })
    await raiseMilestoneDemands(done, on, { sale: { bookingDate: { lte: on } } })
    for (const s of sales.filter((x) => x.bookingDate > on)) await raiseMilestoneDemands(done, s.bookingDate, { saleId: s.id })
  }

  // 3. Agreements, then the payments, then the handovers
  let payments = 0
  for (const s of sales) {
    if (s.def.agreementDaysAgo !== undefined) {
      await prisma.sale.update({ where: { id: s.id }, data: { agreementDate: daysAgo(s.def.agreementDaysAgo) } })
      await syncSaleLifecycle(s.id)
    }
    payments += await payDemands(s.id, s.def.paid, actorId, payments)
    if (s.def.possessionDaysAgo !== undefined) await prisma.sale.update({ where: { id: s.id }, data: { possessionDate: daysAgo(s.def.possessionDaysAgo) } })
    await syncSaleLifecycle(s.id)
  }

  // 4. Inquiries on units still for sale (a quote can be made again from the unit page)
  for (const q of def.inquiries) {
    const unit = unitByNumber.get(q.unit)
    if (!unit) throw new Error(`demo inquiry: no unit ${q.unit} in ${def.name}`)
    const agreementValue = Math.round((unit.carpetAreaSqft * (unit.basePricePerSqft ?? 0)) / 1000) * 1000
    const costs = computeQuoteCosts(agreementValue, false, 0)
    const created = daysAgo(q.daysAgo)
    const c = contact(q.name, nextPerson())
    await prisma.inquiry.create({
      data: {
        unitId: unit.id, customerName: q.name, mobileNumber: c.phone, email: c.email, agreementValue, parkingIncluded: false, ...costs,
        source: q.source, sourceDetail: q.sourceDetail ?? null, validUntil: addDays(created, DEFAULT_QUOTE_VALIDITY_DAYS),
        status: q.lost ? 'LOST' : 'OPEN', lostReason: q.lost ?? null, createdAt: created,
      },
    })
    await syncUnitInquiryStatus(unit.id)
  }

  return { units: built.created, saleIds: sales.map((s) => s.id), payments, inquiries: def.inquiries.length }
}

/**
 * The project's document templates: the app's starter templates (the ones Templates offers to download), stored as uploaded
 * .docx files, so demand letters, receipts and agreements can be made at once. A real project uploads its own.
 */
async function addTemplates(projectId: string, templates: [string, string][]) {
  for (const [type, given] of templates) {
    const { name } = validateTemplateMeta(type, given)
    const fileUrl = await uploadFile({ buffer: await buildSampleDocx(type, { instructions: false }), mimeType: DOCX_MIME, folder: 'uploads', fileName: `${randomUUID()}.docx` })
    await prisma.template.create({ data: { projectId, type, name, fileUrl, isActive: true, version: 1 } })
  }
}

/**
 * Pay a sale's raised demands as `paid` says, each a few days after it was raised and before it fell due (so no interest), the
 * principal and the GST as two payments as the screen records them. Returns how many payments were recorded.
 */
async function payDemands(saleId: string, paid: Paid, actorId: string, counter: number): Promise<number> {
  if (paid === 'none') return 0
  const rows = await prisma.paymentSchedule.findMany({
    where: { saleId, demandGeneratedDate: { not: null } },
    include: { milestone: { select: { sequence: true, name: true } } },
  })
  const seq = (r: (typeof rows)[number]) => (r.milestone ? r.milestone.sequence : 0) // the booking comes first
  const raised = rows.filter((r) => !isOfflineCharge(r.description)).sort((a, b) => seq(a) - seq(b))
  const limit = paid === 'all' ? Infinity : paid.through === BOOKING_LABEL ? 0 : raised.find((r) => r.milestone?.name === paid.through)?.milestone?.sequence ?? 0
  const full = raised.filter((r) => seq(r) <= limit)
  const next = paid !== 'all' && paid.half ? raised.find((r) => seq(r) > limit) : undefined

  let count = 0
  const pay = async (scheduleId: string, raisedOn: Date, dueDate: Date | null, amount: number, gstPaid: number) => {
    const n = counter + count
    const on = earlier(earlier(addDays(raisedOn, 3 + (n % 6)), dueDate ? addDays(dueDate, -1) : new Date()), new Date())
    const date = on < raisedOn ? raisedOn : on
    await recordPayment({ scheduleId, saleId, amount, gstPaid, mode: MODES[n % MODES.length], bankName: BANKS[n % BANKS.length], referenceNumber: `DEMO${String(100000 + n)}`, paymentDate: date.toISOString() }, actorId)
    count++
  }
  for (const r of full) {
    if (Number(r.principalAmount) > 0) await pay(r.id, r.demandGeneratedDate!, r.dueDate, Number(r.principalAmount), 0)
    if (Number(r.gstAmount) > 0) await pay(r.id, r.demandGeneratedDate!, r.dueDate, 0, Number(r.gstAmount))
  }
  if (next && Number(next.principalAmount) > 0) await pay(next.id, next.demandGeneratedDate!, next.dueDate, percentOf(Number(next.principalAmount), 50), 0)
  return count
}
