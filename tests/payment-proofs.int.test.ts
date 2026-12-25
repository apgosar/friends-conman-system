import { it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { can, type Permission } from '@/lib/authz'
import { describeDb, resetDb, getPrisma, seedProject, seedUser } from './helpers/db'

vi.mock('@/lib/comms-dispatcher', () => ({ dispatchAllPending: async () => [] })) // messages are queued, not sent
const uploadFile = vi.fn(async (f: { folder: string; fileName: string; mimeType: string }) => `/api/files/${encodeURIComponent(`${f.folder}/${f.fileName}`)}`)
vi.mock('@/lib/storage', async (orig) => ({ ...(await orig<typeof import('@/lib/storage')>()), uploadFile: (f: never) => uploadFile(f) }))
let actor = { id: 'u1', role: 'ADMIN' }
vi.mock('@/lib/guard', () => ({
  requireRole: async (permission: Permission) => (can(actor.role, permission) ? { user: actor } : { error: Response.json({ error: 'Forbidden' }, { status: 403 }) }),
}))

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)])
const PDF = Buffer.from('%PDF-1.7\nslip')
const PHONE = '919876543210'

/** Two sales, each with one stage due (1,00,000 + 5,000 GST); only the first belongs to PHONE. */
async function setup() {
  const prisma = await getPrisma()
  actor = { id: (await seedUser('ADMIN')).id, role: 'ADMIN' }
  const { project, units } = await seedProject({ units: 2 })
  const sale = async (i: number, whatsappNumber: string) => {
    const s = await prisma.sale.create({ data: { saleNumber: `P-${i}`, projectId: project.id, unitId: units[i].id, agreementValue: 1_000_000, gstAmount: 50_000, bookingDate: new Date(), status: 'IN_PROGRESS' } })
    const buyer = await prisma.buyer.create({ data: { saleId: s.id, fullName: `Buyer ${i}`, whatsappNumber, isPrimary: true, sequence: 1 } })
    const schedule = await prisma.paymentSchedule.create({ data: { saleId: s.id, description: 'Plinth', principalAmount: 100_000, gstAmount: 5_000, status: 'DUE', dueDate: new Date(), demandGeneratedDate: new Date() } })
    return { id: s.id, buyer, schedule }
  }
  return { prisma, mine: await sale(0, '9876543210'), other: await sale(1, '9123456789') }
}

const send = async (saleId: string, kind: string | null, file: Buffer | null, phone: string | null = PHONE) => {
  const { POST } = await import('@/app/api/portal/sales/[saleId]/payment-proofs/route')
  const { PORTAL_COOKIE, signPortalToken } = await import('@/lib/portal/session')
  const body = new FormData()
  if (kind) body.append('kind', kind)
  if (file) body.append('file', new File([new Uint8Array(file)], 'slip.png', { type: 'image/png' }))
  const headers: Record<string, string> = phone ? { cookie: `${PORTAL_COOKIE}=${await signPortalToken(phone)}` } : {}
  return POST(new NextRequest('http://localhost/x', { method: 'POST', headers, body }), { params: Promise.resolve({ saleId }) })
}
const decide = async (id: string, decision: unknown) => {
  const { PATCH } = await import('@/app/api/payment-proofs/[id]/route')
  return PATCH(new NextRequest('http://localhost/x', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(decision) }), { params: Promise.resolve({ id }) })
}
const record = async (sale: { id: string; schedule: { id: string } }, amount: number, proofId: string) => {
  const { POST } = await import('@/app/api/payments/route')
  return POST(new NextRequest('http://localhost/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scheduleId: sale.schedule.id, saleId: sale.id, kind: 'PRINCIPAL', amount, mode: 'NEFT', referenceNumber: 'UTR1', bankName: 'HDFC Bank', paymentDate: new Date().toISOString(), proofId }) }))
}

describeDb('proof of payment from the Customer Portal', () => {
  beforeEach(async () => { await resetDb(); uploadFile.mockClear() })

  it('is kept with its kind and the buyer who sent it, and changes no amount', async () => {
    const { prisma, mine } = await setup()
    expect((await send(mine.id, 'GST', PDF)).status).toBe(201)
    expect(await prisma.paymentProof.findMany()).toMatchObject([{ saleId: mine.id, buyerId: mine.buyer.id, kind: 'GST', status: 'SENT' }])
    // Stored as what it is, whatever the browser called it
    expect(uploadFile.mock.calls[0][0]).toMatchObject({ folder: 'payment-proofs', mimeType: 'application/pdf', fileName: expect.stringMatching(/\.pdf$/) })
    expect(await prisma.payment.count()).toBe(0)
  })

  it('is refused without a session, for another buyer\'s flat, and without a kind or a readable file', async () => {
    const { prisma, mine, other } = await setup()
    expect((await send(mine.id, 'GST', PNG, null)).status).toBe(401)
    expect((await send(other.id, 'GST', PNG)).status).toBe(404)
    for (const [kind, file, message] of [
      [null, PNG, 'principal or GST'], ['STAMP', PNG, 'principal or GST'], ['GST', null, 'Choose the file'],
      ['GST', Buffer.from('<html><script>'), 'PNG or JPG'], ['GST', Buffer.concat([PNG, Buffer.alloc(8 * 1024 * 1024)]), '8 MB'],
    ] as const) {
      const res = await send(mine.id, kind, file)
      expect(res.status).toBe(400)
      expect((await res.json()).error).toContain(message)
    }
    expect(uploadFile).not.toHaveBeenCalled()
    expect(await prisma.paymentProof.count()).toBe(0)
  })

  it('can be opened only by the buyer of that flat', async () => {
    const { prisma, mine, other } = await setup()
    const proof = await prisma.paymentProof.create({ data: { saleId: other.id, kind: 'GST', fileUrl: '/api/files/payment-proofs%2Fx.png' } })
    const { GET } = await import('@/app/api/portal/sales/[saleId]/documents/[kind]/[itemId]/route')
    const { PORTAL_COOKIE, signPortalToken } = await import('@/lib/portal/session')
    const cookie = `${PORTAL_COOKIE}=${await signPortalToken(PHONE)}`
    for (const saleId of [mine.id, other.id]) {
      const res = await GET(new NextRequest('http://localhost/x', { headers: { cookie } }), { params: Promise.resolve({ saleId, kind: 'payment-proof', itemId: proof.id }) })
      expect(res.status).toBe(404)
    }
  })

  it('becomes one payment only: recording from it settles it, and a second time is refused with nothing saved', async () => {
    const { prisma, mine } = await setup()
    await send(mine.id, 'PRINCIPAL', PNG)
    const { id } = await prisma.paymentProof.findFirstOrThrow()
    expect((await record(mine, 40_000, id)).status).toBeLessThan(300)
    const payment = await prisma.payment.findFirstOrThrow()
    expect(await prisma.paymentProof.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'RECORDED', receiptNumber: payment.receiptNumber, checkedById: actor.id, checkedAt: expect.any(Date) })
    expect((await record(mine, 40_000, id)).status).toBe(409)
    expect(await prisma.payment.count()).toBe(1)
  })

  it('a payment of all that is due clears the stages asked for, not one in between that is still to come', async () => {
    const { prisma, mine } = await setup()
    const at = (n: number) => new Date(Date.now() + n * 1000)
    const add = (description: string, status: string, n: number) => prisma.paymentSchedule.create({ data: { saleId: mine.id, description, principalAmount: 100_000, gstAmount: 5_000, status, createdAt: at(n) } })
    const between = await add('Later stage', 'UPCOMING', 1)
    const due = await add('1st Slab', 'DUE', 2)
    const { id } = await prisma.paymentProof.create({ data: { saleId: mine.id, kind: 'PRINCIPAL', fileUrl: '/x' } })
    expect((await record(mine, 200_000, id)).status).toBe(201)
    const paid = await prisma.payment.findMany({ select: { scheduleId: true } })
    expect(paid.map((p) => p.scheduleId).sort()).toEqual([mine.schedule.id, due.id].sort())
    expect(await prisma.payment.count({ where: { scheduleId: between.id } })).toBe(0)
  })

  it('cannot settle another sale\'s proof', async () => {
    const { prisma, mine, other } = await setup()
    const { id } = await prisma.paymentProof.create({ data: { saleId: other.id, kind: 'PRINCIPAL', fileUrl: '/x' } })
    expect((await record(mine, 40_000, id)).status).toBe(409)
    expect(await prisma.payment.count()).toBe(0)
    expect((await prisma.paymentProof.findUniqueOrThrow({ where: { id } })).status).toBe('SENT')
  })

  it('is not accepted only with a reason, once, by an Admin, and it is in the audit log', async () => {
    const { prisma, mine } = await setup()
    await send(mine.id, 'GST', PNG)
    const { id } = await prisma.paymentProof.findFirstOrThrow()
    for (const role of ['SALES', 'VIEWER']) {
      actor = { ...actor, role }
      expect((await decide(id, { status: 'RECORDED' })).status).toBe(403)
    }
    actor = { ...actor, role: 'ADMIN' }
    expect((await decide(id, { status: 'REJECTED' })).status).toBe(400)
    expect((await decide(id, { status: 'REJECTED', reason: 'UTR not readable' })).status).toBe(200)
    expect((await decide(id, { status: 'RECORDED' })).status).toBe(409)
    expect(await prisma.paymentProof.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'REJECTED', reason: 'UTR not readable', checkedById: actor.id })
    expect(await prisma.auditLog.count({ where: { entityType: 'payment_proof', entityId: id, action: 'rejected' } })).toBe(1)
    expect((await decide('nope', { status: 'RECORDED' })).status).toBe(404)
  })
})
