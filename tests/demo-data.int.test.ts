import { it, expect, beforeEach, vi } from 'vitest'
import { describeDb, resetDb, getPrisma, seedProject, seedUser } from './helpers/db'

// Messages are queued, not sent
vi.mock('@/lib/comms-dispatcher', () => ({ dispatchAllPending: async () => [] }))

// Storage is an in-memory map (the test must not depend on GCS, S3 or a folder), so the templates can be read back
const files = vi.hoisted(() => new Map<string, Buffer>())
vi.mock('@/lib/storage', async (orig) => ({
  ...(await orig<typeof import('@/lib/storage')>()),
  uploadFile: async ({ buffer, folder, fileName }: { buffer: Buffer; folder: string; fileName: string }) => {
    const key = `${folder}/${fileName}`
    files.set(key, Buffer.from(buffer))
    return `/api/files/${encodeURIComponent(key)}`
  },
  downloadFile: async (key: string) => {
    const found = files.get(key)
    if (!found) throw Object.assign(new Error('not found'), { code: 'ENOENT' })
    return found
  },
  deleteFile: async (key: string) => { files.delete(key) },
}))

const saleStatus = async (project: string, unit: string) => {
  const prisma = await getPrisma()
  const sale = await prisma.sale.findFirstOrThrow({ where: { project: { name: project }, unit: { unitNumber: unit } }, select: { status: true, unit: { select: { status: true } } } })
  expect(sale.unit.status).toBe(sale.status) // the unit mirrors its sale
  return sale.status
}

describeDb('demo data', () => {
  beforeEach(resetDb)

  it('builds three projects with sales in every state, and nothing can be sent to anyone', { timeout: 180_000 }, async () => {
    const { loadDemoData } = await import('@/lib/demo-data')
    const prisma = await getPrisma()
    const user = await seedUser('SUPER_ADMIN')

    const summary = await loadDemoData(user.id)
    expect(summary).toMatchObject({ projects: 3, sales: 17, inquiries: 9 })
    expect(summary.units).toBeGreaterThan(150)
    expect(summary.payments).toBeGreaterThan(40)

    // Every unit state
    expect(await saleStatus('Sunrise Residency', '502')).toBe('BOOKED')
    expect(await saleStatus('Sunrise Residency', '303')).toBe('AGREEMENT_DONE')
    expect(await saleStatus('Skyline Towers', 'A-101')).toBe('IN_PROGRESS')
    expect(await saleStatus('Greenwood Enclave', 'B-102')).toBe('ALL_PAID')
    expect(await saleStatus('Greenwood Enclave', 'A-101')).toBe('HANDOVER_COMPLETED')
    const units = await prisma.unit.groupBy({ by: ['status'], _count: true })
    expect(units.map((u) => u.status).sort()).toEqual(['AGREEMENT_DONE', 'ALL_PAID', 'AVAILABLE', 'BOOKED', 'HANDOVER_COMPLETED', 'INQUIRY_RECEIVED', 'IN_PROGRESS', 'NOT_FOR_SALE'])

    // Common areas, a commercial block, parking and the plans
    for (const name of ['Society Office', 'Gym', 'Refuge Area', 'Club House', 'Pump Room']) {
      expect(await prisma.unit.count({ where: { category: 'COMMON', status: 'NOT_FOR_SALE', unitType: { name } } })).toBeGreaterThan(0)
    }
    expect(await prisma.unit.count({ where: { category: { in: ['SHOP', 'OFFICE'] } } })).toBe(14)
    expect(await prisma.project.findFirstOrThrow({ where: { name: 'Sunrise Residency' } })).toMatchObject({ singleWing: true })
    expect(await prisma.parkingSlot.count({ where: { saleId: { not: null } } })).toBe(8)
    expect(await prisma.paymentPlan.count({ where: { isDefault: true } })).toBe(5)

    // Paid, part-paid and overdue demands, with interest on the late ones
    expect(await prisma.paymentSchedule.count({ where: { status: 'PARTIALLY_PAID' } })).toBeGreaterThan(0)
    expect(await prisma.paymentSchedule.count({ where: { status: 'OVERDUE_30PLUS' } })).toBeGreaterThan(0)
    expect(await prisma.interestAccrual.count()).toBeGreaterThan(0)

    // Every project has the templates it needs, and a demand letter and a receipt can be made from them
    const { requiredTemplateTypes } = await import('@/lib/template-tags')
    for (const p of await prisma.project.findMany({ include: { templates: { where: { isActive: true } } } })) {
      expect(p.templates.map((t) => t.type)).toEqual(expect.arrayContaining(requiredTemplateTypes(p.type)))
    }
    expect(await prisma.template.count({ where: { type: { in: ['PAAA', 'POSSESSION_LETTER'] } } })).toBe(2)
    const { loadSaleForDocument, loadPaymentForReceipt, findActiveTemplate } = await import('@/lib/documents/queries')
    const { buildDemandPayload, buildReceiptPayload, pickDemand } = await import('@/lib/documents/payload')
    const { renderToFile } = await import('@/lib/documents/render')
    const { extractDocxText } = await import('@/lib/template-validation')
    const overdue = await prisma.sale.findFirstOrThrow({ where: { project: { name: 'Skyline Towers' }, unit: { unitNumber: 'A-503' } } })
    const sale = (await loadSaleForDocument(overdue.id))!
    const letter = await renderToFile((await findActiveTemplate(sale.projectId, 'DEMAND_LETTER'))!, buildDemandPayload(sale, pickDemand(sale, '4th Slab')))
    const letterText = extractDocxText(letter.buffer)
    expect(letterText).toContain('Anjali Verma')
    expect(letterText).toContain('4th Slab')
    expect(letterText).not.toContain('{{')
    const payment = await prisma.payment.findFirstOrThrow({ where: { saleId: overdue.id } })
    const loaded = (await loadPaymentForReceipt(payment.id))!
    const receipt = await renderToFile((await findActiveTemplate(sale.projectId, 'RECEIPT'))!, buildReceiptPayload(loaded.schedule!.sale, loaded, loaded.schedule!))
    expect(extractDocxText(receipt.buffer)).toContain(payment.receiptNumber)

    // Nothing reaches a real person: communication off, example.com, reserved numbers, every message held
    expect(await prisma.sale.count({ where: { commsEnabled: true } })).toBe(0)
    expect(await prisma.buyer.count({ where: { NOT: { email: { endsWith: '@example.com' } } } })).toBe(0)
    expect(await prisma.buyer.count({ where: { NOT: { whatsappNumber: { startsWith: '+447700900' } } } })).toBe(0)
    expect(await prisma.communicationLog.count({ where: { status: { not: 'HELD' } } })).toBe(0)
  })

  it('is refused once there is a project, and changes nothing', async () => {
    const { loadDemoData } = await import('@/lib/demo-data')
    const prisma = await getPrisma()
    const user = await seedUser('SUPER_ADMIN')
    await seedProject()
    await expect(loadDemoData(user.id)).rejects.toThrow('Demo data can only be loaded while there are no projects')
    expect(await prisma.project.count()).toBe(1)
  })
})
