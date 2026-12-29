import { SaleCreateSchema } from '@/lib/sales/create-sale'
import { can } from '@/lib/authz'
import { getPrisma, seedProject, seedUser } from './db'

/** A date `n` days from today, as a screen sends it. */
export const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
export const buyer = (over: Record<string, unknown> = {}) => ({ fullName: 'Asha Rao', email: 'asha@example.com', whatsappNumber: '9876543210', panNumber: 'ABCDE1234F', aadhaarNumber: '1234 5678 9012', address: '12 MG Road, Pune', ...over })
/** 10 % on booking, 40 % on the plinth, 50 % on possession, each with 5 % GST. */
export const plan = (price: number) => [['Booking', 0.1], ['Plinth', 0.4], ['Possession', 0.5]].map(([description, share]) => ({ description, principalAmount: price * Number(share), gstAmount: (price * Number(share)) / 20, isBooking: description === 'Booking' }))
export const form = (unitId: string, price: number, over: Record<string, unknown> = {}) => ({
  unitId, agreementValue: price, gstAmount: price / 20, stampDuty: 60_000, registrationCharges: 10_000, bookingDate: day(-100), buyers: [buyer()], paymentSchedules: plan(price), ...over,
})

export type Person = { id: string; role: string }
export const guard = { person: { id: '', role: 'VIEWER' } as Person }
export const mockGuard = () => ({
  requireRole: async (min: 'any' | 'staff' | 'admin' | 'superadmin') => (can(guard.person.role, min) ? { user: guard.person } : { error: Response.json({ error: 'no' }, { status: 403 }) }),
})

/** Send a request to a route as this person. */
export async function send(load: () => Promise<Record<string, unknown>>, who: Person, params: Record<string, string>, json: unknown) {
  guard.person = { id: who.id, role: who.role }
  const handler = (await load()).POST as (req: Request, ctx: unknown) => Promise<Response>
  const res = await handler(new Request('http://localhost/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }), { params: Promise.resolve(params) })
  return { status: res.status, body: await res.json() }
}

/**
 * A sale of 10,00,000 in a project of four units and two parking spaces, one of them sold with it. The plinth is due since 60 days. The
 * buyer has paid: the booking (1,00,000) 70 days ago, its GST (5,000) 40 days ago, 1,50,000.55 today (late interest first), and TDS of 4,000.
 */
export async function soldAndPaid() {
  const prisma = await getPrisma()
  const [admin, boss, sales] = [await seedUser('ADMIN'), await seedUser('SUPER_ADMIN'), await seedUser('SALES')]
  const { project, units, wing } = await seedProject({ name: 'Sea View', units: 4 })
  await prisma.project.update({ where: { id: project.id }, data: { interestEnabled: true, interestRatePercent: 18, interestGraceDays: 0, interestDefaultOrder: 'INTEREST_FIRST', interestOnDemand: 'WHEN_ACCRUED' } })
  await prisma.parkingField.create({ data: { projectId: project.id, name: 'Number', key: 'number', sequence: 1 } })
  const slots = []
  for (const n of [1, 2]) slots.push(await prisma.parkingSlot.create({ data: { projectId: project.id, values: { number: String(n) }, uniqueKey: `number=${n}`, sequence: n } }))

  const { createSale } = await import('@/lib/sales/create-sale')
  const sale = await createSale(SaleCreateSchema.parse({ projectId: project.id, ...form(units[0].id, 1_000_000, { carParkingCount: 1, parkingSlotIds: [slots[0].id] }) }), admin.id)
  const demand = async (description: string) => prisma.paymentSchedule.findFirstOrThrow({ where: { saleId: sale.id, description } })
  const [booking, plinth] = [await demand('Booking'), await demand('Plinth')]
  await prisma.paymentSchedule.update({ where: { id: plinth.id }, data: { demandGeneratedDate: new Date(day(-75)), dueDate: new Date(day(-60)), status: 'OVERDUE_30PLUS' } })

  const { recordReceipt } = await import('@/lib/payments/record-payment')
  const { recordTds } = await import('@/lib/payments/record-tds')
  const pay = (scheduleId: string, kind: 'PRINCIPAL' | 'GST', amount: number, when: number) =>
    recordReceipt({ scheduleId, saleId: sale.id, kind, amount, mode: 'NEFT', referenceNumber: `UTR${-when}`, bankName: 'HDFC Bank', paymentDate: day(when) }, admin.id)
  await pay(booking.id, 'PRINCIPAL', 100_000, -70)
  await pay(booking.id, 'GST', 5_000, -40)
  await recordTds({ scheduleId: plinth.id, saleId: sale.id, amount: 4_000, date: day(-10), referenceNumber: 'CH-26QB' }, admin.id)
  await pay(plinth.id, 'PRINCIPAL', 150_000.55, 0)
  return { prisma, admin, boss, sales, project, wing, units, slots, sale, booking, plinth, pay }
}
export type Sold = Awaited<ReturnType<typeof soldAndPaid>>

export const CASH = 255_000.55 // what soldAndPaid received, without the TDS

/** The money received by month, principal, GST and interest apart, as the dashboard, Payments and Reports count it. */
export async function receivedByMonth(projectId: string) {
  const { moneyReceivedIn } = await import('@/lib/payments/received')
  const prisma = await getPrisma()
  const months: Record<string, number[]> = {}
  for (const p of await prisma.payment.findMany({ where: moneyReceivedIn(projectId) })) {
    const row = (months[p.paymentDate.toISOString().slice(0, 7)] ??= [0, 0, 0])
    for (const [i, v] of [p.amount, p.gstPaid, p.interestPaid].entries()) row[i] += Math.round(v * 100)
  }
  return months
}

export async function ledgerOf(saleId: string) {
  const { loadSaleForLedger } = await import('@/lib/ledger-pdf')
  const { buildSaleLedger } = await import('@/lib/ledger')
  return buildSaleLedger((await loadSaleForLedger(saleId))!)
}
/** A ledger whose rows add up to its own totals and its closing balance. */
export function addsUp({ entries, summary }: Awaited<ReturnType<typeof ledgerOf>>) {
  const sum = (key: 'debit' | 'credit') => Math.round(entries.reduce((t, e) => t + e[key], 0) * 100) / 100
  return sum('debit') === summary.totalDebits && sum('credit') === summary.totalCredits && entries.at(-1)!.balance === summary.closingBalance
    && Math.round((summary.principalBalance + summary.gstBalance + summary.interestBalance) * 100) === Math.round(summary.closingBalance * 100)
}
