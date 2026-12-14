import { apiError, apiServerError } from '@/lib/api-error'
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { requireRole } from '@/lib/guard'
import { dispatchAllPending } from '@/lib/comms-dispatcher'
import { raiseMilestoneDemands } from '@/lib/demand-raising'
import { afterResponse } from '@/lib/after-response'

export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const guard = await requireRole('admin')
  if ('error' in guard) return guard.error

  const { id } = await props.params

  try {
    const body = await req.json()
    const { architectCertificateUrl } = body

    if (!architectCertificateUrl) {
      return apiError('invalid', 'Architect Certificate URL is required')
    }

    const actualDate = new Date()

    const milestone = await prisma.constructionMilestone.update({
      where: { id },
      data: {
        status: 'COMPLETED',
        actualDate: actualDate,
        architectCertificateUrl: architectCertificateUrl
      }
    })

    // Raise this milestone's demands (see lib/demand-raising.ts): they fall due the project's number of days after today. Demands
    // already raised are left alone, so completing twice sends nothing twice.
    const { messages } = await raiseMilestoneDemands(milestone, actualDate)

    // The letters go out in the background, after this answer: making and sending them can take minutes for a large project.
    // The Communications page shows each one; anything left (a restart, a provider being down) is picked up by the background
    // check every 15 minutes (lib/background-sweep.ts).
    if (messages > 0) afterResponse('Dispatch after milestone completed', dispatchAllPending)

    return Response.json({ success: true, data: milestone, messages })
  } catch (err) {
    return apiServerError(err, 'milestones/[id]/complete')
  }
}
