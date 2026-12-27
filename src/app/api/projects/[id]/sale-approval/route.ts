import { route } from '@/lib/route'
import { z } from '@/lib/validate'
import { prisma } from '@/lib/db'
import { createAuditLog } from '@/lib/audit'

const Schema = z.object({ enabled: z.boolean() })

// PUT /api/projects/[id]/sale-approval: whether every new sale of the project waits for an administrator. Sales already waiting stay waiting.
export const PUT = route<{ id: string }>('superadmin', async ({ params, user, body }) => {
  const { enabled } = await body(Schema)
  const project = await prisma.project.update({ where: { id: params.id }, data: { saleApproval: enabled }, select: { id: true } })
  await createAuditLog({ userId: user.id, projectId: project.id, entityType: 'project', entityId: project.id, action: 'sale_approval_set', newValues: { saleApproval: enabled } })
  return Response.json({ success: true })
})
