// What a sale's generated document is called when it is downloaded, and which of them are the latest.
// No database or server imports: the Documents page (a client component) uses it too.
import { isMultiTemplateType, templateLabel } from '@/lib/template-constants'

type DocLike = { type: string; template?: { name: string } | null }
type BuyerLike = { fullName: string; isPrimary?: boolean | null }

/** The kind of document as people say it: "Sale Agreement", or for a possession document its template's name ("Gas NOC"). */
export function documentTitle(doc: DocLike): string {
  return isMultiTemplateType(doc.type) && doc.template?.name ? doc.template.name : templateLabel(doc.type, '')
}

/** A name Windows, macOS and phones accept as a file name. */
export function safeFileName(text: string, fallback = 'Document'): string {
  return text.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) || fallback
}

/** The primary buyer, else the first one. */
export function primaryBuyerName(buyers: BuyerLike[]): string | null {
  return (buyers.find((b) => b.isPrimary) ?? buyers[0])?.fullName ?? null
}

/** "Skyline Towers - A-101 - Ravi Sharma - Sale Agreement" (no extension). */
export function documentBaseName(doc: DocLike, sale: { projectName: string; unitNumber: string; buyers: BuyerLike[] }): string {
  const parts = [sale.projectName, sale.unitNumber, primaryBuyerName(sale.buyers), documentTitle(doc)].filter(Boolean)
  return safeFileName(parts.join(' - '))
}

/** The stored file's extension, from the URL saved on the document. */
export function documentExtension(storedUrl: string | null | undefined): string {
  return /\.(docx|pdf)(?:$|\?)/i.exec(storedUrl ?? '')?.[1]?.toLowerCase() ?? 'docx'
}

/**
 * The address the office opens or downloads a document from. The name at the end is what the browser saves it as; the
 * server reads only the id (see api/documents/[id]/file/[name]).
 */
export function documentFileUrl(doc: DocLike & { id: string; pdfUrl: string | null }, sale: Parameters<typeof documentBaseName>[1]): string | null {
  if (!doc.pdfUrl) return null
  return `/api/documents/${doc.id}/file/${encodeURIComponent(`${documentBaseName(doc, sale)}.${documentExtension(doc.pdfUrl)}`)}`
}

/** Content-Disposition for a file with this name: plain ASCII for old browsers, and the exact name (any language) for the rest. */
export function contentDisposition(fileName: string, download = false): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `${download ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}

/** Which documents replace one another: the type, or for possession documents the type and the template's name. */
export function documentSlot(doc: DocLike): string {
  return isMultiTemplateType(doc.type) ? `${doc.type}:${doc.template?.name ?? ''}` : doc.type
}

/** The newest document of each kind, given documents newest first. */
export function latestDocuments<T extends DocLike>(newestFirst: T[]): T[] {
  const seen = new Set<string>()
  return newestFirst.filter((doc) => {
    const slot = documentSlot(doc)
    if (seen.has(slot)) return false
    seen.add(slot)
    return true
  })
}
