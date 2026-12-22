import PizZip from 'pizzip'
import { route } from '@/lib/route'
import { prisma } from '@/lib/db'
import { fail } from '@/lib/errors'
import { readStoredFile } from '@/lib/storage/files'
import { contentDisposition, documentBaseName, documentExtension, safeFileName } from '@/lib/documents/file-name'

const MAX_FILES = 30

// GET ?ids=a,b,c: the sale's documents in one .zip (the possession documents are made together and downloaded together).
// Every id must be a document of this sale that is not deleted.
export const GET = route<{ id: string }>('staff', async ({ req, params }) => {
  const ids = [...new Set((req.nextUrl.searchParams.get('ids') ?? '').split(',').map((s) => s.trim()).filter(Boolean))]
  if (ids.length === 0) throw fail('invalid', 'Choose the documents to download')
  if (ids.length > MAX_FILES) throw fail('invalid', `Download at most ${MAX_FILES} documents at a time`)

  const sale = await prisma.sale.findUnique({
    where: { id: params.id },
    select: { id: true, saleNumber: true, project: { select: { name: true } }, unit: { select: { unitNumber: true } }, buyers: { select: { fullName: true, isPrimary: true }, orderBy: { sequence: 'asc' } } },
  })
  if (!sale) throw fail('notFound', 'Sale not found')
  const documents = await prisma.document.findMany({
    where: { id: { in: ids }, saleId: sale.id, deletedAt: null },
    include: { template: { select: { name: true } } },
    orderBy: { createdAt: 'asc' },
  })
  if (documents.length !== ids.length) throw fail('notFound', 'Some of these documents are not on this sale')

  const zip = new PizZip()
  const used = new Set<string>()
  for (const doc of documents) {
    if (!doc.pdfUrl) continue
    const extension = documentExtension(doc.pdfUrl)
    const base = documentBaseName(doc, { projectName: sale.project.name, unitNumber: sale.unit.unitNumber, buyers: sale.buyers }) // "Skyline Towers - A-101 - Ravi Sharma - Gas NOC"
    let name = `${base}.${extension}`
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n}).${extension}` // two documents from one template
    used.add(name.toLowerCase())
    zip.file(name, await readStoredFile(doc.pdfUrl))
  }

  const buffer = zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' })
  return new Response(new Uint8Array(buffer), {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': contentDisposition(`${safeFileName(`${sale.project.name} - ${sale.unit.unitNumber} - Possession documents`)}.zip`, true),
    },
  })
})
