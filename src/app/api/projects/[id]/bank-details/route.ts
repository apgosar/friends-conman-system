import { route } from '@/lib/route'
import { prisma } from '@/lib/db'
import { fail } from '@/lib/errors'
import { createAuditLog } from '@/lib/audit'
import { BankDetailsSchema } from '@/lib/bank-details'

const FIELDS = { bankAccountName: true, bankName: true, bankAccountNumber: true, bankIfsc: true } as const

// PUT /api/projects/[id]/bank-details: the account buyers are told to pay into. Super Admin only, and always in the audit log
// with the old and the new account: a wrong number here sends the buyers' money to somebody else.
export const PUT = route<{ id: string }>('superadmin', async ({ params, user, body }) => {
  const typed = await body(BankDetailsSchema)

  const before = await prisma.project.findUnique({ where: { id: params.id }, select: FIELDS })
  if (!before) throw fail('notFound', 'Project not found')

  const data = { bankAccountName: typed.bankAccountName || null, bankName: typed.bankName || null, bankAccountNumber: typed.bankAccountNumber || null, bankIfsc: typed.bankIfsc || null }
  await prisma.project.update({ where: { id: params.id }, data })
  await createAuditLog({ userId: user.id, projectId: params.id, entityType: 'project', entityId: params.id, action: 'bank_details_updated', oldValues: { ...before }, newValues: data })
  return Response.json({ success: true })
})
