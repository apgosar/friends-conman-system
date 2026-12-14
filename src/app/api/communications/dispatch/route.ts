import { route } from '@/lib/route'
import { prisma } from '@/lib/db'
import { dispatchAllPending } from '@/lib/comms-dispatcher'
import { afterResponse } from '@/lib/after-response'

// POST /api/communications/dispatch
// Sends every PENDING message (the daily job and the background check do the same on a schedule). They go out in the
// background, after this answer: the page shows each one as it is sent.
export const POST = route('admin', async () => {
  const waiting = await prisma.communicationLog.count({ where: { status: { in: ['PENDING', 'QUEUED'] } } })
  if (waiting > 0) afterResponse('Dispatch from the Communications page', dispatchAllPending)
  return Response.json({ success: true, waiting })
})
