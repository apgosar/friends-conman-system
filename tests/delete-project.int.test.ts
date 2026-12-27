import { it, expect, beforeEach, vi } from 'vitest'
import { describeDb, resetDb, getPrisma, seedProject, seedUser } from './helpers/db'

const deleteFile = vi.fn(async () => undefined)
vi.mock('@/lib/storage', async (orig) => ({ ...(await orig<typeof import('@/lib/storage')>()), deleteFile: (...a: unknown[]) => (deleteFile as unknown as (...x: unknown[]) => Promise<void>)(...a) }))

describeDb('deleting a project', () => {
  beforeEach(async () => { await resetDb(); deleteFile.mockClear() })

  it('removes a project that was never sold in, with its building, charges and milestones, and keeps the company', async () => {
    const { deleteProject } = await import('@/lib/projects/delete-project')
    const prisma = await getPrisma()
    const user = await seedUser('SUPER_ADMIN')
    const { project } = await seedProject({ units: 2 })
    await prisma.projectCharge.create({ data: { projectId: project.id, name: 'Legal', amountType: 'FIXED', amount: 15000, appliesTo: 'BOTH' } })
    const plinth = await prisma.constructionMilestone.create({ data: { projectId: project.id, name: 'Plinth', sequence: 1 } })
    const plan = await prisma.paymentPlan.create({ data: { projectId: project.id, name: 'Standard', saleType: 'FRESH', unitType: 'RESIDENTIAL', isDefault: true } })
    await prisma.paymentPlanItem.create({ data: { planId: plan.id, milestoneId: plinth.id, sequence: 1, percentOfAV: 35 } }) // points at the milestone being deleted
    await prisma.unitType.create({ data: { projectId: project.id, name: '2BHK-A', configuration: '2BHK', carpetAreaSqft: 700 } })
    await prisma.template.create({ data: { projectId: project.id, type: 'RECEIPT', name: 'Receipt', fileUrl: '/api/files/templates%2Fr.docx' } })
    const units = await prisma.unit.findMany({ where: { floor: { wing: { projectId: project.id } } } })
    await prisma.tenant.create({ data: { projectId: project.id, name: 'Old tenant', oldFlatNumber: '1', oldAreaSqft: 300, newUnitId: units[0].id } })
    await prisma.inquiry.create({ data: { unitId: units[1].id, customerName: 'Quote', mobileNumber: '9876543210', agreementValue: 1000, stampDuty: 1, gst: 1, registration: 1, totalCost: 1003 } })

    await expect(deleteProject(project.id, user.id)).resolves.toMatchObject({ sales: 0, payments: 0 })

    expect(await prisma.project.count({ where: { id: project.id } })).toBe(0)
    expect(await prisma.wing.count()).toBe(0)
    expect(await prisma.unit.count()).toBe(0)
    expect(await prisma.projectCharge.count()).toBe(0)
    expect(await prisma.constructionMilestone.count()).toBe(0)
    expect(await prisma.paymentPlan.count()).toBe(0)
    expect(await prisma.paymentPlanItem.count()).toBe(0)
    expect(await prisma.unitType.count()).toBe(0)
    expect(await prisma.template.count()).toBe(0)
    expect(await prisma.tenant.count()).toBe(0)
    expect(await prisma.inquiry.count()).toBe(0)
    expect(await prisma.company.count()).toBe(1) // the company is not the project's
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'project', entityId: project.id, action: 'deleted' } })
    expect(audit.userId).toBe(user.id)
  })

  it('deletes the sales too, with their buyers, schedules, payments, TDS records, documents and messages, but only this project\'s', async () => {
    const { deleteProject } = await import('@/lib/projects/delete-project')
    const prisma = await getPrisma()
    const user = await seedUser('SUPER_ADMIN')
    const mine = await seedProject({ name: 'Test project', units: 2 })
    const other = await seedProject({ name: 'Real project', units: 1 })

    const sell = async (projectId: string, unitId: string, number: string) => {
      const sale = await prisma.sale.create({ data: { saleNumber: number, projectId, unitId, agreementValue: 1000, gstAmount: 0, bookingDate: new Date(), status: 'BOOKED' } })
      const buyer = await prisma.buyer.create({ data: { saleId: sale.id, fullName: 'Asha', isPrimary: true } })
      const schedule = await prisma.paymentSchedule.create({ data: { saleId: sale.id, description: 'Booking', principalAmount: 1000, gstAmount: 0, status: 'PAID' } })
      const payment = await prisma.payment.create({ data: { scheduleId: schedule.id, saleId: sale.id, amount: 1000, mode: 'NEFT', paymentDate: new Date(), receiptNumber: `RCP-${number}` } })
      await prisma.tdsRecord.create({ data: { paymentId: payment.id, saleId: sale.id, tdsAmount: 10 } })
      // the buyer came from another unit: that sale is closed, its payment was carried over, and something was paid back
      const old = await prisma.sale.create({ data: { saleNumber: `${number}-OLD`, projectId, unitId, agreementValue: 1000, gstAmount: 0, bookingDate: new Date(), status: 'CANCELLED' } })
      const oldDemand = await prisma.paymentSchedule.create({ data: { saleId: old.id, description: 'Booking', principalAmount: 1000, gstAmount: 0, status: 'PAID' } })
      const original = await prisma.payment.create({ data: { scheduleId: oldDemand.id, saleId: old.id, amount: 1000, mode: 'NEFT', paymentDate: new Date(), receiptNumber: `RCP-${number}` } })
      await prisma.payment.update({ where: { id: payment.id }, data: { movedFromId: original.id } })
      await prisma.saleClosure.create({ data: { saleId: old.id, kind: 'SWITCHED', closedOn: new Date(), reason: 'Bigger flat', newSaleId: sale.id, closedById: user.id } })
      await prisma.refund.create({ data: { saleId: old.id, refundNumber: `RFD-${number}`, kind: 'PRINCIPAL', amount: 5, refundDate: new Date(), mode: 'NEFT', recordedById: user.id } })
      await prisma.communicationLog.create({ data: { saleId: sale.id, buyerId: buyer.id, channel: 'EMAIL', type: 'RECEIPT', messageContent: 'x', status: 'SENT' } })
      await prisma.document.create({ data: { saleId: sale.id, type: 'SALE_AGREEMENT', status: 'GENERATED', pdfUrl: `/api/files/documents%2F${number}.docx` } })
      await prisma.paymentProof.create({ data: { saleId: sale.id, buyerId: buyer.id, kind: 'GST', fileUrl: `/api/files/payment-proofs%2F${number}.png` } })
      return sale
    }
    await sell(mine.project.id, mine.units[0].id, 'T-1')
    await sell(mine.project.id, mine.units[1].id, 'T-2')
    const kept = await sell(other.project.id, other.units[0].id, 'R-1')
    await prisma.sale.update({ where: { saleNumber: 'T-2' }, data: { status: 'CANCELLED', deletedAt: new Date() } }) // a cancelled sale goes too

    await expect(deleteProject(mine.project.id, user.id)).resolves.toMatchObject({ sales: 4, payments: 4 })

    expect(await prisma.project.count({ where: { id: mine.project.id } })).toBe(0)
    expect((await prisma.sale.findMany({ orderBy: { saleNumber: 'asc' } })).map((s) => s.saleNumber)).toEqual([kept.saleNumber, `${kept.saleNumber}-OLD`]) // the other project's sales stay
    expect(await prisma.payment.count()).toBe(2)
    expect(await prisma.paymentSchedule.count()).toBe(2)
    expect(await prisma.refund.count()).toBe(1)
    expect(await prisma.saleClosure.count()).toBe(1)
    expect(await prisma.buyer.count()).toBe(1)
    expect(await prisma.communicationLog.count()).toBe(1)
    expect(await prisma.document.count()).toBe(1)
    expect(await prisma.project.count({ where: { id: other.project.id } })).toBe(1)
    expect(await prisma.unit.count()).toBe(1)
    expect(deleteFile).toHaveBeenCalledWith('documents/T-1.docx') // the stored agreements go too
    expect(deleteFile).toHaveBeenCalledWith('payment-proofs/T-1.png')
    expect(await prisma.paymentProof.count()).toBe(1)
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'project', entityId: mine.project.id, action: 'deleted' } })
    expect(audit.oldValues).toMatchObject({ name: 'Test project', sales: 4, payments: 4 })
  })

  it('says so when the project does not exist', async () => {
    const { deleteProject } = await import('@/lib/projects/delete-project')
    await expect(deleteProject('nope', 'u')).rejects.toMatchObject({ kind: 'notFound' })
  })
})
