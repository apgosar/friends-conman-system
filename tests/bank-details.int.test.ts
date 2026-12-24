import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { can, type Permission } from '@/lib/authz'
import { describeDb, getPrisma, resetDb, seedProject, seedUser } from './helpers/db'

let actor = { id: '', role: 'SUPER_ADMIN' }
vi.mock('@/lib/guard', () => ({
  requireRole: async (permission: Permission) => (can(actor.role, permission) ? { user: actor } : { error: Response.json({ error: 'Forbidden' }, { status: 403 }) }),
}))

const account = { bankAccountName: 'Neev Heights RERA', bankName: 'HDFC Bank, Fort', bankAccountNumber: '50100123456789', bankIfsc: 'HDFC0001234' }
const call = async (id: string, body: unknown) => {
  const { PUT } = await import('@/app/api/projects/[id]/bank-details/route')
  return PUT(new NextRequest('http://localhost/x', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) })
}

describeDb('the bank account buyers pay into', () => {
  beforeEach(async () => {
    await resetDb()
    actor = { id: (await seedUser('SUPER_ADMIN')).id, role: 'SUPER_ADMIN' }
  })

  it('is changed only by a Super Admin', async () => {
    const { project } = await seedProject()
    for (const role of ['ADMIN', 'SALES', 'VIEWER']) {
      actor = { ...actor, role }
      expect((await call(project.id, account)).status).toBe(403)
    }
    const prisma = await getPrisma()
    expect((await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).bankAccountNumber).toBeNull()
  })

  it('keeps the old and the new account in the audit log, and can be cleared', async () => {
    const prisma = await getPrisma()
    const { project } = await seedProject()
    expect((await call(project.id, account)).status).toBe(200)
    expect((await call(project.id, { ...account, bankAccountNumber: '60200123456789' })).status).toBe(200)
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'bank_details_updated' }, orderBy: { createdAt: 'desc' } })
    expect(log.userId).toBe(actor.id)
    expect(log.oldValues).toMatchObject({ bankAccountNumber: '50100123456789' })
    expect(log.newValues).toMatchObject({ bankAccountNumber: '60200123456789' })
    expect((await call(project.id, { bankAccountName: '', bankName: '', bankAccountNumber: '', bankIfsc: '' })).status).toBe(200)
    expect(await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).toMatchObject({ bankAccountName: null, bankAccountNumber: null })
  })

  it('refuses a wrong number with a readable message, and a project that is not there', async () => {
    const { project } = await seedProject()
    const bad = await call(project.id, { ...account, bankIfsc: 'WRONG' })
    expect(bad.status).toBe(400)
    expect((await bad.json()).error).toContain('IFSC')
    expect((await call('nope', account)).status).toBe(404)
  })
})
