import crypto from 'crypto'
import { createAuditLog } from '@/lib/audit'
import { prisma } from '@/lib/db'
import { fail } from '@/lib/errors'
import { FloorPlanError, validateFloorPlan } from '@/lib/floor-plan'
import { logger } from '@/lib/logger'
import { route } from '@/lib/route'
import { deleteFile, uploadFile } from '@/lib/storage'
import { keyFromFileUrl } from '@/lib/storage/files'
import { z } from '@/lib/validate'

const MarginsSchema = z.object({
  elevationPlinthPercent: z.coerce.number().min(20, 'Plinth line must be between 20% and 98%').max(98, 'Plinth line must be between 20% and 98%'),
  elevationRoofPercent: z.coerce.number().min(2, 'Roofline must be between 2% and 80%').max(80, 'Roofline must be between 2% and 80%'),
}).refine((d) => d.elevationPlinthPercent - d.elevationRoofPercent >= 10, {
  message: 'Plinth line must sit below the roofline (at least 10% apart)',
  path: ['elevationPlinthPercent'],
})

async function removeStored(url: string | null) {
  const key = url ? keyFromFileUrl(url) : null
  if (!key) return
  try { await deleteFile(key) } catch (err) { logger.warn({ err, key }, 'Could not delete a stored project elevation image') }
}

// POST /api/projects/[id]/elevation (multipart `file`): upload the 2D proposed building render for the Customer Portal
export const POST = route<{ id: string }>('admin', async ({ req, params, user }) => {
  const project = await prisma.project.findUnique({ where: { id: params.id }, select: { id: true, elevationImageUrl: true } })
  if (!project) throw fail('notFound', 'Project not found')

  const form = await req.formData()
  const file = form.get('file')
  if (!(file instanceof File)) throw fail('invalid', 'Choose an image of the proposed building')
  const buffer = Buffer.from(await file.arrayBuffer())

  let image: { ext: string; mime: string }
  try {
    image = validateFloorPlan(buffer, 'Building image')
  } catch (err) {
    if (err instanceof FloorPlanError) throw fail('invalid', err.message)
    throw err
  }

  const url = await uploadFile({ buffer, mimeType: image.mime, folder: 'elevations', fileName: `${crypto.randomUUID()}.${image.ext}` })
  await prisma.project.update({ where: { id: project.id }, data: { elevationImageUrl: url } })
  await removeStored(project.elevationImageUrl)
  await createAuditLog({ userId: user.id, projectId: project.id, entityType: 'project', entityId: project.id, action: 'elevation_uploaded' })

  return Response.json({ success: true, data: { elevationImageUrl: url } })
})

// PUT /api/projects/[id]/elevation: save the Plinth (%) and Roofline (%) vertical calibration markers
export const PUT = route<{ id: string }>('admin', async ({ params, user, body }) => {
  const input = await body(MarginsSchema)
  const project = await prisma.project.findUnique({ where: { id: params.id }, select: { id: true } })
  if (!project) throw fail('notFound', 'Project not found')

  await prisma.project.update({
    where: { id: project.id },
    data: {
      elevationPlinthPercent: input.elevationPlinthPercent,
      elevationRoofPercent: input.elevationRoofPercent,
    },
  })
  await createAuditLog({ userId: user.id, projectId: project.id, entityType: 'project', entityId: project.id, action: 'elevation_calibrated', newValues: input })
  return Response.json({ success: true, data: input })
})

// DELETE /api/projects/[id]/elevation: remove the proposed building render image
export const DELETE = route<{ id: string }>('admin', async ({ params, user }) => {
  const project = await prisma.project.findUnique({ where: { id: params.id }, select: { id: true, elevationImageUrl: true } })
  if (!project) throw fail('notFound', 'Project not found')

  await prisma.project.update({ where: { id: project.id }, data: { elevationImageUrl: null } })
  await removeStored(project.elevationImageUrl)
  await createAuditLog({ userId: user.id, projectId: project.id, entityType: 'project', entityId: project.id, action: 'elevation_removed' })
  return Response.json({ success: true })
})
