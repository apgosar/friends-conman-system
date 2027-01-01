import { route } from '@/lib/route'
import { prisma } from '@/lib/db'
import { can } from '@/lib/authz'
import { fail } from '@/lib/errors'
import { isNotFoundError, readStoredFile } from '@/lib/storage/files'
import { DOCX_MIME } from '@/lib/template-constants'
import { contentDisposition, documentBaseName, documentExtension } from '@/lib/documents/file-name'

// GET /api/documents/<id>/file/<name>: a sale's generated document, saved under a name people recognise
// ("Skyline Towers - A-101 - Ravi Sharma - Sale Agreement.docx"). The <name> in the address is only there so the browser
// uses it; the name is worked out again here from the sale. ?download=1 saves it instead of opening it.
export const GET = route<{ id: string; name: string }>('staff', async ({ req, params, user }) => {
  const doc = await prisma.document.findFirst({
    where: { id: params.id, deletedAt: null },
    include: {
      template: { select: { name: true } },
      sale: { select: { project: { select: { name: true } }, unit: { select: { unitNumber: true } }, buyers: { select: { fullName: true, isPrimary: true }, orderBy: { sequence: 'asc' } } } },
    },
  })
  if (!doc?.pdfUrl) throw fail('notFound', 'Document not found')

  let buffer: Buffer
  try {
    buffer = await readStoredFile(doc.pdfUrl)
  } catch (err) {
    if (isNotFoundError(err)) throw fail('notFound', `The file of this document is missing. ${can(user.role, 'admin') ? 'Generate it again' : 'Ask an administrator to generate it again'}`)
    throw err
  }

  const extension = documentExtension(doc.pdfUrl)
  const fileName = `${documentBaseName(doc, { projectName: doc.sale.project.name, unitNumber: doc.sale.unit.unitNumber, buyers: doc.sale.buyers })}.${extension}`
  return new Response(new Uint8Array(buffer), {
    headers: {
      'Content-Type': extension === 'pdf' ? 'application/pdf' : DOCX_MIME,
      'Content-Disposition': contentDisposition(fileName, req.nextUrl.searchParams.get('download') === '1'),
      'Cache-Control': 'private, max-age=300',
    },
  })
})
