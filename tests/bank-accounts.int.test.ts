import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { can, type Permission } from '@/lib/authz'
import { describeDb, getPrisma, resetDb, seedProject, seedUser } from './helpers/db'

let actor = { id: '', role: 'SUPER_ADMIN' }
vi.mock('@/lib/guard', () => ({
  requireRole: async (permission: Permission) => (can(actor.role, permission) ? { user: actor } : { error: Response.json({ error: 'Forbidden' }, { status: 403 }) }),
}))

const principal = { paidInto: 'PRINCIPAL', accountName: 'Neev Heights RERA', bankName: 'HDFC Bank, Fort', accountNumber: '50100123456789', ifsc: 'HDFC0001234' }
const gst = { ...principal, paidInto: 'GST', accountName: 'Neev Heights GST', accountNumber: '60200123456789' }
const call = async (id: string, accounts: unknown) => {
  const { PUT } = await import('@/app/api/projects/[id]/bank-accounts/route')
  return PUT(new NextRequest('http://localhost/x', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accounts }) }), { params: Promise.resolve({ id }) })
}
const saved = async (projectId: string) => (await getPrisma()).projectBankAccount.findMany({ where: { projectId }, orderBy: { sequence: 'asc' } })

describeDb('the bank accounts buyers pay into', () => {
  beforeEach(async () => {
    await resetDb()
    actor = { id: (await seedUser('SUPER_ADMIN')).id, role: 'SUPER_ADMIN' }
  })

  it('are changed only by a Super Admin', async () => {
    const { project } = await seedProject()
    for (const role of ['ADMIN', 'SALES', 'VIEWER']) {
      actor = { ...actor, role }
      expect((await call(project.id, [principal])).status).toBe(403)
    }
    expect(await saved(project.id)).toHaveLength(0)
  })

  it('are one for principal and one for GST, replaced as a list, with the old and new ones in the audit log', async () => {
    const prisma = await getPrisma()
    const { project } = await seedProject()
    const other = (await seedProject()).project
    expect((await call(other.id, [{ ...principal, paidInto: 'BOTH' }])).status).toBe(200)
    expect((await call(project.id, [principal, gst])).status).toBe(200)
    expect(await saved(project.id)).toMatchObject([principal, gst])
    expect((await call(project.id, [{ ...principal, accountNumber: '70300123456789' }])).status).toBe(200)
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'bank_accounts_updated' }, orderBy: { createdAt: 'desc' } })
    expect(log.userId).toBe(actor.id)
    expect(log.oldValues).toEqual({ accounts: [principal, gst] })
    expect(log.newValues).toMatchObject({ accounts: [{ accountNumber: '70300123456789' }] })
    expect((await call(project.id, [])).status).toBe(200)
    expect(await saved(project.id)).toHaveLength(0)
    expect(await saved(other.id)).toHaveLength(1) // another project's accounts are not touched
  })

  it('are refused with a readable message when wrong, or for a project that is not there', async () => {
    const { project } = await seedProject()
    const bad = await call(project.id, [{ ...principal, ifsc: 'WRONG' }])
    expect(bad.status).toBe(400)
    expect((await bad.json()).error).toContain('IFSC')
    const twice = await call(project.id, [gst, gst])
    expect(twice.status).toBe(400)
    expect((await twice.json()).error).toContain('already used for GST')
    expect((await call('nope', [principal])).status).toBe(404)
  })
})
