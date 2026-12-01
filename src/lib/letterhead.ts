import path from 'path'
import { PDFDocument } from 'pdf-lib'
import { DocxPdfUnavailableError, docxToPdf } from '@/lib/docx-to-pdf'
import { FloorPlanError, validateFloorPlan } from '@/lib/floor-plan'
import { logger } from '@/lib/logger'
import { readStoredFile } from '@/lib/storage/files'

/**
 * Company letterhead handling (used by both Quotation PDFs and Sale Ledger PDFs).
 *
 * Accepts:
 *   - Word (.docx) — converted once on upload to a vector PDF via LibreOffice (`docxToPdf`)
 *   - PDF (.pdf)   — stored directly as a vector PDF
 *   - PNG / JPG / WebP — stored as an image (existing behaviour)
 *
 * When a letterhead is stored as a PDF, `applyPdfLetterhead()` composites Page 1 of the letterhead PDF underneath
 * every page of the generated document via `pdf-lib`, keeping logos, fonts and hairlines 100% vector-sharp.
 */

export const LETTERHEAD_MAX_BYTES = 5 * 1024 * 1024

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

export class LetterheadError extends Error {}

const isPdfBytes = (b: Buffer) => b.length >= 5 && b.subarray(0, 5).toString('ascii') === '%PDF-'
const isZipBytes = (b: Buffer) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04

async function assertValidPdf(buffer: Buffer): Promise<void> {
  try {
    const doc = await PDFDocument.load(buffer)
    if (doc.getPageCount() < 1) throw new LetterheadError('The letterhead PDF has no pages')
  } catch (err) {
    if (err instanceof LetterheadError) throw err
    throw new LetterheadError('The letterhead PDF could not be read. Upload a valid PDF, DOCX, PNG or JPG file')
  }
}

/** Validate an uploaded letterhead (DOCX, PDF, PNG, JPG, WebP) and convert DOCX to a crisp vector PDF. */
export async function prepareLetterheadUpload(buffer: Buffer): Promise<{ buffer: Buffer; ext: string; mime: string }> {
  if (buffer.length === 0) throw new LetterheadError('The letterhead file is empty')
  if (buffer.length > LETTERHEAD_MAX_BYTES) throw new LetterheadError('The letterhead file must be 5 MB or smaller')

  if (isPdfBytes(buffer)) {
    await assertValidPdf(buffer)
    return { buffer, ext: 'pdf', mime: 'application/pdf' }
  }

  if (isZipBytes(buffer)) {
    // DOCX files are ZIP archives containing word/document.xml
    if (!buffer.includes(Buffer.from('word/document.xml'))) {
      throw new LetterheadError('Upload a valid Word (.docx), PDF, PNG or JPG letterhead')
    }
    let pdfBuffer: Buffer
    try {
      pdfBuffer = await docxToPdf(buffer)
    } catch (err) {
      if (err instanceof DocxPdfUnavailableError) {
        throw new LetterheadError('Word (.docx) conversion is not available on this server. Export your letterhead as PDF or PNG and upload that instead')
      }
      logger.warn({ err }, 'Could not convert uploaded DOCX letterhead to PDF')
      throw new LetterheadError('Could not convert the Word letterhead to PDF. Check the file or upload a PDF instead')
    }
    await assertValidPdf(pdfBuffer)
    return { buffer: pdfBuffer, ext: 'pdf', mime: 'application/pdf' }
  }

  try {
    const image = validateFloorPlan(buffer, 'Letterhead')
    return { buffer, ext: image.ext, mime: image.mime }
  } catch (err) {
    if (err instanceof FloorPlanError) {
      throw new LetterheadError('Upload a DOCX, PDF, PNG or JPG letterhead (up to 5 MB)')
    }
    throw err
  }
}

export type LoadedLetterhead =
  | { kind: 'none' }
  | { kind: 'image'; dataUri: string }
  | { kind: 'pdf'; pdf: Buffer }

/** Load a company's stored letterhead (image data URI or vector PDF buffer), or `{ kind: 'none' }` on missing/unreadable file. */
export async function loadLetterhead(url: string | null): Promise<LoadedLetterhead> {
  if (!url) return { kind: 'none' }
  try {
    const buffer = await readStoredFile(url)
    const ext = path.extname(url).toLowerCase()
    if (ext === '.pdf' || isPdfBytes(buffer)) {
      return { kind: 'pdf', pdf: buffer }
    }
    return {
      kind: 'image',
      dataUri: `data:${IMAGE_MIME[ext] ?? 'image/png'};base64,${buffer.toString('base64')}`,
    }
  } catch (err) {
    logger.warn({ err }, 'Could not load the company letterhead, printing on a plain page')
    return { kind: 'none' }
  }
}

/**
 * Composite Page 1 of `letterheadPdf` underneath every page of `contentPdf` via `pdf-lib`.
 * Both layers remain 100% vector/native resolution (no rasterisation).
 */
export async function applyPdfLetterhead(contentPdf: Buffer, letterheadPdf: Buffer): Promise<Buffer> {
  const contentDoc = await PDFDocument.load(contentPdf)
  const letterheadDoc = await PDFDocument.load(letterheadPdf)
  const outDoc = await PDFDocument.create()

  const [bgPage] = await outDoc.embedPdf(letterheadDoc, [0])
  const contentIndices = contentDoc.getPageIndices()
  const fgPages = await outDoc.embedPdf(contentDoc, contentIndices)

  for (let i = 0; i < contentIndices.length; i++) {
    const { width, height } = contentDoc.getPage(contentIndices[i]).getSize()
    const page = outDoc.addPage([width, height])
    page.drawPage(bgPage, { x: 0, y: 0, width, height })
    page.drawPage(fgPages[i], { x: 0, y: 0, width, height })
  }

  return Buffer.from(await outDoc.save())
}
