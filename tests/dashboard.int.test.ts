import { it, expect, beforeEach } from 'vitest'
import { describeDb, getPrisma, resetDb, seedProject } from './helpers/db'

// The arithmetic is tested in dashboard-summary.test.ts. Here: what is read from the database, for which project and for whom.

const DAY = 86_400_000
const ago = (days: number) => new Date(Date.now() - days * DAY)

describeDb('the dashboard', () => {
  beforeEach(resetDb)

  let nr = 0
  /** A sale with one demand of `principal` + 5% GST, `late` days past its due date, and what was paid on it today. */
  async function sale(projectId: string, unitId: string, o: { principal: number; late: number; buyer: string; paid?: number; gstPaid?: number; type?: string; status?: string }) {
    const prisma = await getPrisma()
    const id = ++nr
    const row = await prisma.sale.create({
      data: {
        saleNumber: `S-${id}`, projectId, unitId, agreementValue: o.principal * 10, gstAmount: o.principal / 2, bookingDate: new Date(),
        ...(o.type && { saleType: o.type }), ...(o.status && { status: o.status }), buyers: { create: { fullName: o.buyer, isPrimary: true } },
      },
    })
    const demand = await prisma.paymentSchedule.create({
      data: {
        saleId: row.id, description: 'Plinth', principalAmount: o.principal, gstAmount: o.principal / 20, demandGeneratedDate: ago(o.late + 15), dueDate: ago(o.late),
        status: o.late > 30 ? 'OVERDUE_30PLUS' : 'DUE', managementEscalated: o.late > 30,
      },
    })
    const pay = (data: { amount: number; gstPaid: number }) => prisma.payment.create({ data: { ...data, saleId: row.id, scheduleId: demand.id, mode: 'NEFT', paymentDate: new Date(), receiptNumber: `R-${++nr}` } })
    if (o.paid) await pay({ amount: o.paid, gstPaid: 0 })
    if (o.gstPaid) await pay({ amount: 0, gstPaid: o.gstPaid })
    await prisma.paymentProof.create({ data: { saleId: row.id, kind: 'PRINCIPAL', fileUrl: '/api/files/proof.png' } })
    await prisma.communicationLog.create({ data: { saleId: row.id, channel: 'EMAIL', type: 'PAYMENT_REMINDER', status: 'FAILED' } })
    return row
  }

  async function twoProjects() {
    const prisma = await getPrisma()
    const a = await seedProject({ name: 'Alpha Towers', units: 4 })
    const b = await seedProject({ name: 'Beta Heights', units: 2 })
    await sale(a.project.id, a.units[0].id, { principal: 100_000, late: 40, buyer: 'Asha Alpha', paid: 30_000, gstPaid: 2_000 })
    await sale(a.project.id, a.units[1].id, { principal: 700_000, late: 50, buyer: 'Cancelled Alpha', paid: 50_000, status: 'CANCELLED' })
    await sale(a.project.id, a.units[2].id, { principal: 200_000, late: -5, buyer: 'Tenant Alpha', type: 'REDEVELOPMENT' })
    await sale(b.project.id, b.units[0].id, { principal: 11_000, late: 3, buyer: 'Bina Beta', paid: 1_000 })
    await prisma.unit.updateMany({ where: { id: { in: [a.units[0].id, a.units[2].id, b.units[0].id] } }, data: { status: 'BOOKED' } })
    const quote = { mobileNumber: '9876543210', agreementValue: 1, stampDuty: 0, gst: 0, registration: 0, totalCost: 1, validUntil: ago(1) }
    await prisma.inquiry.create({ data: { ...quote, unitId: a.units[3].id, customerName: 'Asks Alpha' } })
    await prisma.inquiry.create({ data: { ...quote, unitId: b.units[1].id, customerName: 'Asks Beta' } })
    return { a: a.project.id, b: b.project.id }
  }
  const load = async (role: string, project?: string) => (await import('@/lib/dashboard/load')).loadDashboard(role, project)
  type Shown = Awaited<ReturnType<typeof load>>
  const counts = (d: Shown) => Object.fromEntries(d.actions.map((x) => [x.many, x.count]))

  it('counts what is owed, received and sold, with GST and without cancelled sales', async () => {
    const { a, b } = await twoProjects()
    const all = await load('ADMIN')
    // Asha 1,05,000 less 32,000; the tenant 2,10,000; Bina 11,550 less 1,000
    expect(all.money!.toCollect).toBe(73_000 + 210_000 + 10_550)
    expect(all.money!.late).toBe(73_000 + 10_550)
    expect(all.money!.receivedThisMonth).toBe(33_000)
    expect(all.units).toMatchObject({ sold: 3, total: 6 })
    expect(all.bookings.thisMonth).toEqual({ count: 2, value: 1_110_000 }) // not the tenant, not the cancelled sale

    const parts = await Promise.all([a, b].map((id) => load('ADMIN', id)))
    for (const pick of [(d: Shown) => d.money!.toCollect, (d: Shown) => d.money!.late, (d: Shown) => d.money!.receivedThisMonth, (d: Shown) => d.units.sold, (d: Shown) => d.bookings.thisMonth.count]) {
      expect(parts.reduce((t, d) => t + pick(d), 0)).toBe(pick(all))
    }
  })

  it('shows nothing of another project once one is chosen', async () => {
    const { a, b } = await twoProjects()
    const beta = await load('SUPER_ADMIN', b)
    expect(beta.projectId).toBe(b)
    expect(beta.money).toMatchObject({ toCollect: 10_550, late: 10_550, receivedThisMonth: 1_000 })
    expect(counts(beta)).toEqual({ 'payment proofs to check': 1, 'inquiries to follow up': 1, 'messages failed this week': 1 })
    // Its name stays in the list to pick from, and nothing else of it is there
    const { projects, ...rest } = beta
    expect(projects.map((p) => p.name)).toEqual(['Alpha Towers', 'Beta Heights'])
    expect(JSON.stringify(rest)).not.toMatch(/Alpha/)
    expect(JSON.stringify(rest)).not.toContain(a)
    for (const { href } of beta.actions.filter((x) => !x.href.startsWith('#'))) expect(href).toContain(`project=${b}`)
  })

  it('shows all projects for a project that does not exist', async () => {
    await twoProjects()
    const d = await load('ADMIN', 'no-such-project')
    expect(d.projectId).toBeNull()
    expect(d.lines).toHaveLength(2)
  })

  it('gives Sales the units, bookings and inquiries, and no money at all', async () => {
    await twoProjects()
    const d = await load('SALES')
    expect(d.money).toBeNull()
    expect(d.bookings.thisMonth).toEqual({ count: 2, value: null })
    expect(d.bookings.latest.map((s) => s.value)).toEqual([null, null])
    expect(counts(d)).toEqual({ 'payment proofs waiting for an administrator': 3, 'inquiries to follow up': 2 })
    expect(JSON.stringify(d)).not.toMatch(/"(amount|toCollect|received|agreementValue)":/)
  })

  it('gives a Viewer the money, and nothing that is somebody else\'s work', async () => {
    await twoProjects()
    const d = await load('VIEWER')
    expect(d.money!.toCollect).toBe(293_550)
    expect(d.inquiries).toBeNull()
    expect(counts(d)).toEqual({ 'payments over 30 days late': 1 })
    expect(d.actions[0].href).toBe('/receivables?bucket=30plus')
  })

  it('sends Admin to the escalations for the payments that wait for management', async () => {
    const { a } = await twoProjects()
    const d = await load('ADMIN', a)
    expect(d.actions.find((x) => x.many === 'stern reminders to approve')).toMatchObject({ count: 1, href: `/escalations?project=${a}` })
  })

  it('opens on an empty app', async () => {
    await resetDb()
    const d = await load('SUPER_ADMIN')
    expect(d.money).toMatchObject({ toCollect: 0, late: 0, receivedThisMonth: 0 })
    expect(d.units).toMatchObject({ sold: 0, total: 0 })
    expect(d.actions).toEqual([])
  })
})
