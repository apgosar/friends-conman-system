import { route } from '@/lib/route'
import { transaction } from '@/lib/db'
import { fail } from '@/lib/errors'
import { BankAccountsSchema } from '@/lib/bank-accounts'

const FIELDS = { paidInto: true, accountName: true, bankName: true, accountNumber: true, ifsc: true } as const

// PUT /api/projects/[id]/bank-accounts: the accounts buyers are told to pay into, as one list that replaces the old one.
// Super Admin only, and always in the audit log with the old and the new accounts: a wrong number here sends the buyers'
// money to somebody else.
export const PUT = route<{ id: string }>('superadmin', async ({ params, user, body }) => {
  const { accounts } = await body(BankAccountsSchema)

  await transaction(async (tx) => {
    // Locked, so two people saving at once cannot leave both their lists behind
    const [project] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM projects WHERE id = ${params.id} FOR UPDATE`
    if (!project) throw fail('notFound', 'Project not found')
    const before = await tx.projectBankAccount.findMany({ where: { projectId: params.id }, orderBy: { sequence: 'asc' }, select: FIELDS })
    await tx.projectBankAccount.deleteMany({ where: { projectId: params.id } })
    await tx.projectBankAccount.createMany({ data: accounts.map((a, sequence) => ({ ...a, projectId: params.id, sequence })) })
    await tx.auditLog.create({
      data: { userId: user.id, projectId: params.id, entityType: 'project', entityId: params.id, action: 'bank_accounts_updated', oldValues: { accounts: before }, newValues: { accounts } },
    })
  })
  return Response.json({ success: true })
})
