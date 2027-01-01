import { apiError, apiServerError } from '@/lib/api-error'
import { can } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { loadDemoData } from '@/lib/demo-data'
import { HttpError } from '@/lib/errors'
import { isCronRequest } from '@/lib/internal-auth'

/**
 * POST /api/cron/demo-data: the installer loads the demo data (deploy/onprem/installer/setup-linux.sh demo). It carries the
 * CRON_SECRET, like the daily job, and runs as the first App Developer. Refused once the installation has a project.
 */
export async function POST(req: Request) {
  if (!isCronRequest(req)) return apiError('unauthorized')
  try {
    const users = await prisma.user.findMany({ where: { isActive: true }, orderBy: { createdAt: 'asc' }, select: { id: true, role: true } })
    const admin = users.find((u) => can(u.role, 'superadmin'))
    if (!admin) return apiError('invalid', 'Create the first App Developer, then load the demo data')
    return Response.json({ success: true, data: await loadDemoData(admin.id) })
  } catch (err) {
    if (err instanceof HttpError) return apiError(err.kind, err.message)
    return apiServerError(err, 'cron/demo-data')
  }
}
