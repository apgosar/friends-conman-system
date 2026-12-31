import { it, expect, beforeEach, vi } from 'vitest'
import { describeDb, resetDb, getPrisma, seedProject, seedUser } from './helpers/db'
import { SaleCreateSchema } from '@/lib/sales/create-sale'
import { can } from '@/lib/authz'

const buyer = (over: Record<string, unknown> = {}) => ({ fullName: 'Asha Rao', email: 'asha@example.com', whatsappNumber: '9876543210', panNumber: 'ABCDE1234F', aadhaarNumber: '1234 5678 9012', address: '12 MG Road, Pune', ...over })
const body = (projectId: string, unitId: string, over: Record<string, unknown> = {}) => ({ projectId, unitId, agreementValue: 10_000_000, bookingDate: '2026-10-01', buyers: [buyer()], ...over })
const input = (projectId: string, unitId: string, over: Record<string, unknown> = {}) => SaleCreateSchema.parse(body(projectId, unitId, over))

type Person = { id: string; role: string }
let person: Person = { id: '', role: 'VIEWER' }
vi.mock('@/lib/guard', () => ({
  requireRole: async (min: 'any' | 'staff' | 'admin' | 'superadmin') => (can(person.role, min) ? { user: person } : { error: Response.json({ error: 'no' }, { status: 403 }) }),
}))
vi.mock('@/lib/auth', () => ({ auth: async () => null })) // the routes ask requireRole, above
vi.mock('@/lib/after-response', () => ({ afterResponse: () => {} }))

async function setup(units = 3) {
  const prisma = await getPrisma()
  const [admin, other, neha, ravi, boss] = [await seedUser('ADMIN'), await seedUser('ADMIN'), await seedUser('SALES'), await seedUser('SALES'), await seedUser('SUPER_ADMIN')]
  const { project, units: u, wing } = await seedProject({ name: 'Sea View', units })
  await prisma.project.update({ where: { id: project.id }, data: { saleApproval: true } })
  await prisma.parkingField.create({ data: { projectId: project.id, name: 'Number', key: 'number', sequence: 1 } })
  const slots = []
  for (const n of [1, 2]) slots.push(await prisma.parkingSlot.create({ data: { projectId: project.id, values: { number: String(n) }, uniqueKey: `number=${n}`, sequence: n } }))
  return { prisma, admin, other, neha, ravi, boss, project, units: u, wing, slots }
}
const lib = () => import('@/lib/sales/sale-request')
const call = async (load: () => Promise<Record<string, unknown>>, method: string, who: Person, params: Record<string, string>, json?: unknown) => {
  person = { id: who.id, role: who.role }
  const handler = (await load())[method] as (req: Request, ctx: unknown) => Promise<Response>
  const res = await handler(new Request('http://localhost/api', { method, headers: { 'content-type': 'application/json' }, body: json === undefined ? undefined : JSON.stringify(json) }), { params: Promise.resolve(params) })
  return { status: res.status, body: await res.json() }
}
const post = (who: Person, json: unknown) => call(() => import('@/app/api/sales/route'), 'POST', who, {}, json)
const decide = (who: Person, id: string, json: unknown) => call(() => import('@/app/api/sale-requests/[id]/decision/route'), 'POST', who, { id }, json)
const change = (who: Person, id: string, json: unknown) => call(() => import('@/app/api/sale-requests/[id]/route'), 'PUT', who, { id }, json)
const withdraw = (who: Person, id: string) => call(() => import('@/app/api/sale-requests/[id]/withdraw/route'), 'POST', who, { id })

/** The form as the correcting screen sends it back: the buyer's own id, PAN and Aadhaar left blank */
async function resend(id: string, over: Record<string, unknown> = {}, buyerOver: Record<string, unknown> = {}) {
  const prisma = await getPrisma()
  const { openForm } = await import('@/lib/sales/request-form')
  const saved = await prisma.saleRequest.findUniqueOrThrow({ where: { id } })
  const { buyers, ...form } = openForm(saved.form)
  return { ...form, version: saved.version, buyers: buyers.map((b) => ({ ...b, panNumber: '', aadhaarNumber: '', ...buyerOver })), ...over }
}

describeDb('approval of new sales', () => {
  beforeEach(resetDb)

  it('keeps a new sale out of everything until it is approved, and holds its unit and parking', async () => {
    const { prisma, neha, project, units, slots } = await setup()
    const res = await post(neha, body(project.id, units[0].id, { carParkingCount: 1, parkingSlotIds: [slots[0].id] }))
    expect(res.status).toBe(202)
    const request = await prisma.saleRequest.findUniqueOrThrow({ where: { id: res.body.data.requestId } })
    expect(request).toMatchObject({ status: 'WAITING', version: 1, createdById: neha.id, saleId: null })

    expect([await prisma.sale.count(), await prisma.buyer.count(), await prisma.paymentSchedule.count(), await prisma.communicationLog.count()]).toEqual([0, 0, 0, 0])
    expect((await prisma.unit.findUniqueOrThrow({ where: { id: units[0].id } })).status).toBe('AVAILABLE')
    expect(await prisma.parkingSlot.findUniqueOrThrow({ where: { id: slots[0].id } })).toMatchObject({ saleId: null, requestId: request.id })

    // the buyers' details are not readable in the database, nor in the record of what happened
    expect(request.form).not.toMatch(/Asha|ABCDE1234F|9876543210/)
    expect(JSON.stringify(await prisma.auditLog.findMany())).not.toMatch(/Asha|ABCDE1234F|123456789012|1234 5678|9876543210/)
  })

  it('makes the sale on approval, with the same rules as any other, and forgets the form', async () => {
    const { prisma, admin, neha, project, units, slots } = await setup()
    const { data } = (await post(neha, body(project.id, units[0].id, { carParkingCount: 1, parkingSlotIds: [slots[0].id] }))).body
    const res = await decide(admin, data.requestId, { decision: 'APPROVE', version: 1 })
    expect(res.status).toBe(200)
    expect(res.body.data.saleNumber).toBe('SV-001') // trying it out while it was entered used up no number

    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: res.body.data.saleId }, include: { buyers: true, parkingSlots: true } })
    expect(sale).toMatchObject({ unitId: units[0].id, commsEnabled: false })
    expect(sale.buyers).toHaveLength(1)
    expect(sale.parkingSlots.map((s) => [s.id, s.requestId])).toEqual([[slots[0].id, null]])
    expect((await prisma.unit.findUniqueOrThrow({ where: { id: units[0].id } })).status).toBe('BOOKED')
    expect(await prisma.saleRequest.findUniqueOrThrow({ where: { id: data.requestId } })).toMatchObject({ status: 'APPROVED', saleId: sale.id, form: null, checkedById: admin.id })
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'sale_request', action: 'approved' } })
    expect(audit).toMatchObject({ userId: admin.id, newValues: { enteredBy: neha.id, ownSale: false } })
  })

  it('sends an administrator’s own sale through approval too, and records that they approved it themselves', async () => {
    const { prisma, admin, project, units } = await setup()
    const entered = await post(admin, body(project.id, units[0].id))
    expect(entered.status).toBe(202)
    expect(await prisma.sale.count()).toBe(0)
    expect((await decide(admin, entered.body.data.requestId, { decision: 'APPROVE', version: 1 })).status).toBe(200)
    expect(await prisma.auditLog.findFirstOrThrow({ where: { action: 'approved' } })).toMatchObject({ newValues: { ownSale: true } })
  })

  it('works as before in a project without approval: an administrator sells at once, a Sales user cannot', async () => {
    const { prisma, admin, neha, project, units } = await setup()
    await prisma.project.update({ where: { id: project.id }, data: { saleApproval: false } })
    expect((await post(neha, body(project.id, units[0].id))).status).toBe(403)
    const made = await post(admin, body(project.id, units[0].id))
    expect([made.status, made.body.data.saleNumber]).toEqual([201, 'SV-001'])
    expect(await prisma.saleRequest.count()).toBe(0)
  })

  it('lets nobody else have a unit or parking space on hold', async () => {
    const { prisma, admin, boss, neha, project, units, wing, slots } = await setup()
    const { createSale } = await import('@/lib/sales/create-sale')
    await post(neha, body(project.id, units[0].id, { carParkingCount: 1, parkingSlotIds: [slots[0].id] }))

    const again = await post(admin, body(project.id, units[0].id))
    expect([again.status, again.body.error]).toEqual([409, 'This unit is on hold for a new sale that is waiting for approval. Choose another unit'])
    await expect(createSale(input(project.id, units[0].id), admin.id)).rejects.toMatchObject({ status: 409 })
    expect((await post(admin, body(project.id, units[1].id, { carParkingCount: 1, parkingSlotIds: [slots[0].id] }))).status).toBe(409)

    const { loadSaleFormProjects } = await import('@/lib/sales/form-projects')
    const [listed] = await loadSaleFormProjects()
    expect(JSON.stringify(listed)).not.toContain(units[0].id)
    expect(JSON.stringify(listed)).not.toContain(slots[0].id)
    expect(JSON.stringify(listed)).toContain(units[1].id)

    // nor may its details change, or it be deleted, under the waiting sale
    const unit = () => import('@/app/api/units/[unitId]/route')
    expect((await call(unit, 'PATCH', boss, { unitId: units[0].id }, { carpetAreaSqft: 900 })).status).toBe(409)
    expect((await call(unit, 'DELETE', boss, { unitId: units[0].id })).status).toBe(409)
    expect((await call(() => import('@/app/api/projects/[id]/wings/[wingId]/route'), 'DELETE', boss, { id: project.id, wingId: wing.id })).status).toBe(409)
    const slot = () => import('@/app/api/projects/[id]/parking/slots/[slotId]/route')
    expect((await call(slot, 'DELETE', boss, { id: project.id, slotId: slots[0].id })).status).toBe(409)
    expect((await call(slot, 'PATCH', boss, { id: project.id, slotId: slots[0].id }, { values: { number: '1' }, type: '', allottedTo: 'Shop 5', registered: false })).status).toBe(409)
    expect(await prisma.unit.count()).toBe(units.length)
  })

  it('gives a unit to one of two people entering it at the same moment', async () => {
    const { prisma, neha, ravi, project, units } = await setup()
    const { submitRequest } = await lib()
    const both = await Promise.allSettled([neha, ravi].map((u) => submitRequest(input(project.id, units[0].id), u.id)))
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await prisma.saleRequest.count()).toBe(1)
  })

  it('makes one sale when two administrators approve at the same moment', async () => {
    const { prisma, admin, other, neha, project, units } = await setup()
    const { submitRequest, approveRequest } = await lib()
    const request = await submitRequest(input(project.id, units[0].id), neha.id)
    const both = await Promise.allSettled([admin, other].map((u) => approveRequest(request.id, 1, u)))
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await prisma.sale.count()).toBe(1)
  })

  it('refuses to approve a sale that was changed since it was opened', async () => {
    const { prisma, admin, neha, project, units } = await setup()
    const id = (await post(neha, body(project.id, units[0].id))).body.data.requestId
    expect((await change(neha, id, await resend(id, { agreementValue: 9_000_000 }))).status).toBe(200)
    const stale = await decide(admin, id, { decision: 'APPROVE', version: 1 })
    expect([stale.status, stale.body.error]).toEqual([409, 'This sale was changed while you had it open. Check it again'])
    expect(await prisma.sale.count()).toBe(0)
    expect((await decide(admin, id, { decision: 'APPROVE', version: 2 })).status).toBe(200)
    expect(Number((await prisma.sale.findFirstOrThrow()).agreementValue)).toBe(9_000_000)
  })

  it('goes back with a note, and waits again once it is fixed, with PAN and Aadhaar kept when left blank', async () => {
    const { prisma, admin, neha, project, units } = await setup()
    const { decryptPii } = await import('@/lib/pii')
    const id = (await post(neha, body(project.id, units[0].id))).body.data.requestId
    expect((await decide(admin, id, { decision: 'SEND_BACK', note: ' ' })).status).toBe(400)
    expect((await decide(admin, id, { decision: 'SEND_BACK', note: 'Check the address' })).status).toBe(200)
    expect(await prisma.saleRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'SENT_BACK', note: 'Check the address' })
    expect((await decide(admin, id, { decision: 'APPROVE', version: 1 })).status).toBe(409) // not while it is with the other person
    expect((await post(admin, body(project.id, units[0].id))).status).toBe(409) // and the unit is still on hold

    expect((await change(neha, id, await resend(id, {}, { address: '14 MG Road, Pune' }))).status).toBe(200)
    expect(await prisma.saleRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'WAITING', note: null, version: 2 })
    expect((await prisma.auditLog.findFirstOrThrow({ where: { action: 'changed' } })).newValues).toEqual({ changes: [{ what: 'Buyer 1: address' }] })
    await decide(admin, id, { decision: 'APPROVE', version: 2 })
    const saved = await prisma.buyer.findFirstOrThrow()
    expect([decryptPii(saved.panNumber!), decryptPii(saved.aadhaarNumber!), saved.address]).toEqual(['ABCDE1234F', '123456789012', '14 MG Road, Pune'])
  })

  it('frees the unit and parking, and forgets the buyers, when it is rejected or withdrawn', async () => {
    const { prisma, admin, neha, project, units, slots } = await setup()
    const enter = async (unit: number) => (await post(neha, body(project.id, units[unit].id, { carParkingCount: 1, parkingSlotIds: [slots[0].id] }))).body.data.requestId
    const first = await enter(0)
    expect((await decide(admin, first, { decision: 'REJECT', note: 'Buyer changed their mind' })).status).toBe(200)
    const second = await enter(0) // the same unit and space can be used again
    expect((await withdraw(admin, second)).status).toBe(403) // not theirs to take back
    expect((await withdraw(neha, second)).status).toBe(200)
    expect((await withdraw(neha, second)).status).toBe(409)
    expect((await prisma.saleRequest.findMany({ orderBy: { createdAt: 'asc' } })).map((r) => [r.status, r.form])).toEqual([['REJECTED', null], ['WITHDRAWN', null]])
    expect(await prisma.parkingSlot.count({ where: { requestId: { not: null } } })).toBe(0)
    expect(await prisma.sale.count()).toBe(0)
  })

  it('moves the hold when the unit or the parking space is changed', async () => {
    const { prisma, admin, neha, project, units, slots } = await setup()
    const id = (await post(neha, body(project.id, units[0].id, { carParkingCount: 1, parkingSlotIds: [slots[0].id] }))).body.data.requestId
    expect((await change(admin, id, await resend(id, { unitId: units[1].id, parkingSlotIds: [slots[1].id] }))).status).toBe(200)
    expect((await prisma.parkingSlot.findMany({ orderBy: { sequence: 'asc' } })).map((s) => s.requestId)).toEqual([null, id])
    expect((await post(neha, body(project.id, units[0].id))).status).toBe(202)
    const { changes } = (await prisma.auditLog.findFirstOrThrow({ where: { action: 'changed' } })).newValues as { changes: unknown[] }
    expect(changes).toEqual([{ what: 'Unit', from: units[0].unitNumber, to: units[1].unitNumber }, { what: 'Parking space' }])
  })

  it('lets a Sales user see and change only their own, and decide nothing', async () => {
    const { prisma, neha, ravi, project, units } = await setup()
    const id = (await post(neha, body(project.id, units[0].id))).body.data.requestId
    expect((await change(ravi, id, await resend(id))).status).toBe(404)
    expect((await withdraw(ravi, id)).status).toBe(404)
    for (const decision of [{ decision: 'APPROVE', version: 1 }, { decision: 'REJECT', note: 'No reason' }, { decision: 'SEND_BACK', note: 'Fix it' }]) expect((await decide(neha, id, decision)).status).toBe(403)
    expect((await post({ id: neha.id, role: 'VIEWER' }, body(project.id, units[1].id))).status).toBe(403)
    expect(await prisma.sale.count()).toBe(0)
  })

  it('refuses at once what an approval would refuse, and keeps nothing', async () => {
    const { prisma, neha, project, units } = await setup()
    const res = await post(neha, body(project.id, units[0].id, { paymentSchedules: [{ description: 'Booking', principalAmount: 90_000_000, gstAmount: 0, isBooking: true }] }))
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/payment plan adds up to more/)
    expect([await prisma.saleRequest.count(), await prisma.sale.count()]).toEqual([0, 0])
  })

  it('still approves what was waiting when the switch is turned off, which only a Super Admin can do', async () => {
    const { prisma, admin, boss, neha, project, units } = await setup()
    const id = (await post(neha, body(project.id, units[0].id))).body.data.requestId
    const set = (who: Person) => call(() => import('@/app/api/projects/[id]/sale-approval/route'), 'PUT', who, { id: project.id }, { enabled: false })
    expect((await set(admin)).status).toBe(403)
    expect((await set(boss)).status).toBe(200)
    expect((await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).saleApproval).toBe(false)
    expect((await decide(admin, id, { decision: 'APPROVE', version: 1 })).status).toBe(200)
    expect(await prisma.sale.count()).toBe(1)
  })

  it('shows each person what is theirs: the list, the menu count and the dashboard', async () => {
    const { prisma, admin, neha, ravi, project, units } = await setup()
    const { approvalMenu, listRequests, loadRequest } = await import('@/lib/sales/request-view')
    const { loadDashboard } = await import('@/lib/dashboard/load')
    const todo = async (p: Person) => (await loadDashboard(p.role, undefined, new Date(), p.id)).actions.map((a) => `${a.count} ${a.count === 1 ? a.one : a.many}`)
    const id = (await post(neha, body(project.id, units[0].id))).body.data.requestId
    await post(ravi, body(project.id, units[1].id))

    expect([await approvalMenu(admin), await approvalMenu(neha)]).toEqual([{ uses: true, open: true, count: 2 }, { uses: true, open: true, count: 0 }])
    expect(await approvalMenu({ id: admin.id, role: 'VIEWER' })).toEqual({ uses: false, open: false, count: 0 })
    expect((await listRequests(admin, 'waiting')).rows.map((r) => [r.unit, r.buyer, r.enteredBy])).toEqual([[units[0].unitNumber, 'Asha Rao', neha.name], [units[1].unitNumber, 'Asha Rao', ravi.name]])
    expect((await listRequests(neha, 'waiting')).rows.map((r) => r.id)).toEqual([id])
    expect(await loadRequest(id, ravi)).toBeNull()
    expect(await todo(admin)).toContain('2 sales to approve')
    expect(await todo(neha)).toEqual([])

    await decide(admin, id, { decision: 'SEND_BACK', note: 'Check the address' })
    expect(await approvalMenu(neha)).toMatchObject({ count: 1 })
    expect(await todo(neha)).toEqual(['1 sale sent back to you'])
    expect(await todo(ravi)).toEqual([])
    expect((await listRequests(admin, 'sent-back')).counts).toEqual({ waiting: 1, 'sent-back': 1, done: 0 })

    // the menu entry goes once no project asks for approval and nothing is left
    await prisma.project.update({ where: { id: project.id }, data: { saleApproval: false } })
    expect(await approvalMenu(neha)).toEqual({ uses: false, open: true, count: 1 })
    await withdraw(neha, id)
    expect(await approvalMenu(neha)).toEqual({ uses: false, open: false, count: 0 })
  })

  it('points out a price below the minimum of the project, and still lets it be approved', async () => {
    const { prisma, admin, neha, project, units } = await setup() // flats of 700 sq ft
    const { loadRequest } = await import('@/lib/sales/request-view')
    const patch = (json: unknown) => call(() => import('@/app/api/projects/[id]/route'), 'PATCH', admin, { id: project.id }, json)
    const seenBy = async (who: Person) => (await call(() => import('@/app/api/projects/[id]/building-view/route'), 'GET', who, { id: project.id })).body.minimumPrices

    expect((await patch({ minRateResidential: '15000', minValueResidential: '' })).status).toBe(200)
    expect(await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).toMatchObject({ minRateResidential: 15_000, minValueResidential: null, minRateCommercial: null, minValueCommercial: null })
    expect(await seenBy(neha)).toMatchObject({ minRateResidential: 15_000 })
    expect(await seenBy({ id: 'viewer', role: 'VIEWER' })).toBeNull()

    const id = (await post(neha, body(project.id, units[0].id))).body.data.requestId
    const points = async () => (await loadRequest(id, admin))!.sale!.points.map((p) => p.text)
    expect(await points()).toEqual(["₹14,285.71 per sq ft is below this project's residential minimum of ₹15,000. At the minimum, the agreement value would be ₹1,05,00,000"])
    await patch({ minRateResidential: '' }) // cleared: there is no minimum any more
    expect(await points()).toEqual([])
    await patch({ minValueResidential: 10_000_001 })
    expect(await points()).toHaveLength(1)
    expect((await decide(admin, id, { decision: 'APPROVE', version: 1 })).status).toBe(200)
  })

  it('gives the checking screen what differs from the standard, and never a full PAN or Aadhaar to the form', async () => {
    const { prisma, admin, neha, project, units } = await setup()
    const { createSale } = await import('@/lib/sales/create-sale')
    const { loadRequest } = await import('@/lib/sales/request-view')
    const { editingRequest } = await import('@/lib/sales/editing-sale')
    const earlier = await createSale(input(project.id, units[2].id), admin.id)
    const inquiry = await prisma.inquiry.create({ data: { unitId: units[0].id, customerName: 'Asha Rao', mobileNumber: '9876543210', agreementValue: 10_500_000, stampDuty: 0, gst: 0, registration: 0, totalCost: 10_500_000 } })
    const id = (await post(neha, body(project.id, units[0].id, { inquiryId: inquiry.id, gstRatePercent: 0, gstAmount: 0 }))).body.data.requestId
    const loaded = (await loadRequest(id, admin))!
    const points = loaded.sale!.points
    expect(points.map((p) => p.text)).toEqual([
      expect.stringMatching(/^The price is ₹5,00,000 below the quotation given to Asha Rao/),
      "GST is ₹0. The project's standard is ₹5,00,000",
      `Asha Rao has the same mobile number as Asha Rao, a buyer in sale ${earlier.saleNumber} (${units[2].unitNumber}, Sea View)`,
    ])
    expect(points[2].href).toBe(`/sales/${earlier.id}`)
    const forForm = JSON.stringify(editingRequest(loaded.request, loaded.sale!.form, loaded.sale!.charges, 5))
    expect(forForm).not.toMatch(/ABCDE1234F|123456789012/)
    expect(forForm).toContain('"gstRate":0')

    await decide(admin, id, { decision: 'APPROVE', version: 1 })
    expect(await prisma.inquiry.findUniqueOrThrow({ where: { id: inquiry.id } })).toMatchObject({ status: 'CONVERTED' })
    const after = (await loadRequest(id, admin))!
    expect([after.sale, after.history.map((h) => h.action)]).toEqual([null, ['submitted', 'approved']])
  })

  it('shows a unit on hold in the building view, and the way to it only to those who may open it', async () => {
    const { admin, neha, ravi, project, units } = await setup()
    const id = (await post(neha, body(project.id, units[0].id))).body.data.requestId
    const seen = async (who: Person) => {
      const res = await call(() => import('@/app/api/projects/[id]/building-view/route'), 'GET', who, { id: project.id })
      const all = res.body.wings[0].floors[0].units as { id: string; status: string; requestId: string | null }[]
      return [units[0].id, units[1].id].map((u) => { const unit = all.find((x) => x.id === u)!; return [unit.status, unit.requestId] })
    }
    expect(await seen(neha)).toEqual([['ON_HOLD', id], ['AVAILABLE', null]])
    expect((await seen(admin))[0]).toEqual(['ON_HOLD', id])
    expect((await seen(ravi))[0]).toEqual(['ON_HOLD', null])
  })
})
