import path from 'path'
import { prisma } from '@/lib/db'
import { fail } from '@/lib/errors'
import { typicalFloorPlanFile } from '@/lib/floor-plan'
import { readTypicalFloorPlan } from '@/lib/floor-plan-image'
import { portalRoute } from '@/lib/portal/auth'
import { possessionReady } from '@/lib/status'
import { readStoredFile } from '@/lib/storage/files'
import { DOCX_MIME } from '@/lib/template-constants'
import { contentDisposition, documentBaseName } from '@/lib/documents/file-name'

const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.docx': DOCX_MIME,
}

// GET /api/portal/sales/[saleId]/documents/[kind]/[itemId]?download=1
// Streams ONLY files belonging to the signed-in buyer's own sale or project:
//   - kind === 'floor-plan'  (itemId = 'unit')
//   - kind === 'elevation'   (itemId = 'project')
//   - kind === 'sale-doc'    (itemId = Document.id)
//   - kind === 'certificate' (itemId = ConstructionMilestone.id)
//   - kind === 'payment-proof' (itemId = PaymentProof.id)
export const GET = portalRoute<{ saleId: string; kind: string; itemId: string }>(async ({ req, params, requireOwnedSale }) => {
  const owned = requireOwnedSale(params.saleId)
  const { kind, itemId } = params

  let fileUrl: string | null = null
  let downloadBase = 'Document'

  if (kind === 'floor-plan') {
    const sale = await prisma.sale.findUnique({
      where: { id: owned.saleId },
      select: {
        unit: {
          select: {
            unitNumber: true,
            configuration: true,
            unitType: { select: { floorPlanUrl: true } },
            floor: { select: { floorPlanUrl: true } },
          },
        },
      },
    })
    if (!sale) throw fail('notFound', 'File not found')
    fileUrl = sale.unit.unitType?.floorPlanUrl ?? sale.unit.floor.floorPlanUrl ?? null
    downloadBase = `Floor_Plan_${sale.unit.unitNumber}`
    // Nothing uploaded yet: the typical plan for the unit's size, the same picture the office sees in the building view
    if (!fileUrl && typicalFloorPlanFile(sale.unit.configuration)) return fileResponse(req, readTypicalFloorPlan(sale.unit.configuration), 'image/png', `${downloadBase}_typical.png`)
  } else if (kind === 'elevation') {
    const project = await prisma.project.findUnique({
      where: { id: owned.projectId },
      select: { name: true, elevationImageUrl: true },
    })
    fileUrl = project?.elevationImageUrl ?? null
    downloadBase = `Building_${project?.name ?? 'Project'}`
  } else if (kind === 'sale-doc') {
    const doc = await prisma.document.findFirst({
      where: { id: itemId, saleId: owned.saleId, deletedAt: null },
      include: {
        sale: { select: { status: true, project: { select: { name: true } }, unit: { select: { unitNumber: true } }, buyers: { select: { fullName: true, isPrimary: true }, orderBy: { sequence: 'asc' } } } },
        template: { select: { name: true } },
      },
    })
    if (!doc) throw fail('notFound', 'Document not found')
    if (doc.type === 'POSSESSION_LETTER' && !possessionReady(doc.sale.status)) {
      throw fail('forbidden', 'Possession documents unlock once every payment of the booking is completed')
    }
    fileUrl = doc.pdfUrl
    downloadBase = documentBaseName(doc, { projectName: doc.sale.project.name, unitNumber: doc.sale.unit.unitNumber, buyers: doc.sale.buyers }) // as the office downloads it
  } else if (kind === 'certificate') {
    const milestone = await prisma.constructionMilestone.findFirst({
      where: { id: itemId, projectId: owned.projectId, status: 'COMPLETED' },
      select: { name: true, architectCertificateUrl: true },
    })
    fileUrl = milestone?.architectCertificateUrl ?? null
    downloadBase = `Architect_Certificate_${milestone?.name ?? 'Milestone'}`
  } else if (kind === 'payment-proof') {
    const proof = await prisma.paymentProof.findFirst({ where: { id: itemId, saleId: owned.saleId }, select: { fileUrl: true } })
    fileUrl = proof?.fileUrl ?? null
    downloadBase = 'Payment_Proof'
  } else {
    throw fail('notFound', 'Document not found')
  }

  if (!fileUrl) throw fail('notFound', 'File not found')

  let buffer: Buffer
  try {
    buffer = await readStoredFile(fileUrl)
  } catch {
    throw fail('notFound', 'File not found')
  }

  const ext = path.extname(fileUrl.split('?')[0]).toLowerCase() || '.pdf'
  if (ext === '.docx') {
    try {
      const { docxToPdf } = await import('@/lib/docx-to-pdf')
      return fileResponse(req, await docxToPdf(buffer), 'application/pdf', `${downloadBase}.pdf`)
    } catch {
      // If LibreOffice is not available locally, serve the .docx as-is
    }
  }

  return fileResponse(req, buffer, MIME_BY_EXT[ext] ?? 'application/octet-stream', `${downloadBase}${ext}`)
})

function fileResponse(req: { nextUrl: URL }, buffer: Buffer, contentType: string, fileName: string) {
  return new Response(new Uint8Array(buffer), {
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': contentDisposition(fileName, req.nextUrl.searchParams.get('download') === '1'),
      'Cache-Control': 'private, max-age=300',
    },
  })
}
