import { spawn } from 'child_process'
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import os from 'os'
import path from 'path'
import { inflateSync } from 'zlib'
import { PDFDocument } from 'pdf-lib'
import { DocxPdfUnavailableError, docxToPdf } from '@/lib/docx-to-pdf'
import { FloorPlanError, validateFloorPlan } from '@/lib/floor-plan'
import { logger } from '@/lib/logger'
import { renderHtmlToPng } from '@/lib/pdf/renderer'
import { QUOTE_EDGE_MM } from '@/lib/quote-layout'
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
 *
 * Smart margin detection (`detectLetterheadMargins`): scans the rendered A4 letterhead for printed pixels in the top
 * header zone (0–45% of page height) and bottom footer zone (70–100% of page height), adding a clean breathing buffer
 * so generated text never overlaps pre-printed letterhead content.
 */

export const LETTERHEAD_MAX_BYTES = 5 * 1024 * 1024

const A4_HEIGHT_MM = 297
const HEADER_ZONE_FRACTION = 0.45
const FOOTER_ZONE_FRACTION = 0.70
const HEADER_BUFFER_MM = 8
const FOOTER_BUFFER_MM = 6
const MAX_TOP_MM = 130
const MAX_BOTTOM_MM = 90
const INK_THRESHOLD = 240 // RGB channel below this counts as printed ink (ignores paper/compression noise)
const ALPHA_THRESHOLD = 20
const ROW_INK_RATIO = 0.004 // >= 0.4% of row width must have ink (ignores stray scanner specks)

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

export class LetterheadError extends Error {}

export interface DetectedMargins {
  topMm: number
  bottomMm: number
}

const isPdfBytes = (b: Buffer) => b.length >= 5 && b.subarray(0, 5).toString('ascii') === '%PDF-'
const isPngBytes = (b: Buffer) => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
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
  | { kind: 'image'; dataUri: string; buffer: Buffer }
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
      buffer,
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

// ── Automatic letterhead margin detection ─────────────────────────────────────

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

/**
 * Pure-Node PNG pixel scanner for non-interlaced 8-bit PNGs (RGB, RGBA, grayscale, grayscale+alpha, indexed).
 * Scans the top header zone (0–45%) and bottom footer zone (70–100%) to find the exact millimeter bounds of
 * pre-printed ink, returning safe top and bottom margins (with breathing buffer) so generated text never overlaps.
 */
export function detectMarginsFromPng(png: Buffer): DetectedMargins | null {
  if (!isPngBytes(png)) return null

  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  let palette: Buffer | null = null
  const idatChunks: Buffer[] = []

  let offset = 8
  while (offset + 8 <= png.length) {
    const len = png.readUInt32BE(offset)
    const type = png.subarray(offset + 4, offset + 8).toString('ascii')
    const dataStart = offset + 8
    const dataEnd = dataStart + len
    if (dataEnd > png.length) break

    if (type === 'IHDR' && len >= 13) {
      width = png.readUInt32BE(dataStart)
      height = png.readUInt32BE(dataStart + 4)
      bitDepth = png[dataStart + 8]
      colorType = png[dataStart + 9]
      interlace = png[dataStart + 12]
    } else if (type === 'PLTE') {
      palette = png.subarray(dataStart, dataEnd)
    } else if (type === 'IDAT') {
      idatChunks.push(png.subarray(dataStart, dataEnd))
    } else if (type === 'IEND') {
      break
    }
    offset = dataEnd + 4
  }

  if (width <= 0 || height <= 0 || bitDepth !== 8 || interlace !== 0 || idatChunks.length === 0) return null

  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0
  if (channels === 0) return null
  if (colorType === 3 && !palette) return null

  let raw: Buffer
  try {
    raw = inflateSync(Buffer.concat(idatChunks))
  } catch {
    return null
  }

  const stride = width * channels
  if (raw.length < height * (stride + 1)) return null

  const prev = new Uint8Array(stride)
  const curr = new Uint8Array(stride)

  const headerEndRow = Math.floor(height * HEADER_ZONE_FRACTION)
  const footerStartRow = Math.floor(height * FOOTER_ZONE_FRACTION)
  const minInkPixels = Math.max(2, Math.floor(width * ROW_INK_RATIO))

  let lastHeaderInkRow = -1
  let firstFooterInkRow = -1

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1)
    const filter = raw[rowStart]

    for (let x = 0; x < stride; x++) {
      const byte = raw[rowStart + 1 + x]
      const a = x >= channels ? curr[x - channels] : 0
      const b = prev[x]
      const c = x >= channels ? prev[x - channels] : 0
      let val = byte
      if (filter === 1) val = (byte + a) & 0xff
      else if (filter === 2) val = (byte + b) & 0xff
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 0xff
      else if (filter === 4) val = (byte + paeth(a, b, c)) & 0xff
      curr[x] = val
    }

    if (y < headerEndRow || y >= footerStartRow) {
      let inkCount = 0
      for (let px = 0; px < width; px++) {
        const i = px * channels
        let r = 255
        let g = 255
        let bl = 255
        let al = 255
        if (colorType === 0) {
          r = g = bl = curr[i]
        } else if (colorType === 2) {
          r = curr[i]; g = curr[i + 1]; bl = curr[i + 2]
        } else if (colorType === 3 && palette) {
          const pi = curr[i] * 3
          r = palette[pi] ?? 255; g = palette[pi + 1] ?? 255; bl = palette[pi + 2] ?? 255
        } else if (colorType === 4) {
          r = g = bl = curr[i]; al = curr[i + 1]
        } else if (colorType === 6) {
          r = curr[i]; g = curr[i + 1]; bl = curr[i + 2]; al = curr[i + 3]
        }
        if (al >= ALPHA_THRESHOLD && (r < INK_THRESHOLD || g < INK_THRESHOLD || bl < INK_THRESHOLD)) {
          inkCount++
          if (inkCount >= minInkPixels) break
        }
      }
      if (inkCount >= minInkPixels) {
        if (y < headerEndRow) lastHeaderInkRow = y
        else if (firstFooterInkRow === -1) firstFooterInkRow = y
      }
    }

    prev.set(curr)
  }

  const topMm = lastHeaderInkRow >= 0
    ? Math.min(MAX_TOP_MM, Math.max(QUOTE_EDGE_MM, Math.ceil(((lastHeaderInkRow + 1) / height) * A4_HEIGHT_MM) + HEADER_BUFFER_MM))
    : QUOTE_EDGE_MM

  const bottomMm = firstFooterInkRow >= 0
    ? Math.min(MAX_BOTTOM_MM, Math.max(QUOTE_EDGE_MM, Math.ceil(((height - firstFooterInkRow) / height) * A4_HEIGHT_MM) + FOOTER_BUFFER_MM))
    : QUOTE_EDGE_MM

  return { topMm, bottomMm }
}

/** Render Page 1 of a PDF to a 72-DPI PNG using `pdftoppm` (installed in Docker via `poppler-utils`), or null if unavailable. */
async function pdfFirstPageToPng(pdf: Buffer): Promise<Buffer | null> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'lh-scan-'))
  try {
    const input = path.join(dir, 'letterhead.pdf')
    const outBase = path.join(dir, 'page')
    await writeFile(input, pdf)

    await new Promise<void>((resolve, reject) => {
      const child = spawn('pdftoppm', ['-png', '-r', '72', '-f', '1', '-l', '1', '-singlefile', input, outBase], {
        stdio: ['ignore', 'ignore', 'pipe'],
      })
      const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('pdftoppm timed out')) }, 15_000)
      child.on('error', (err) => { clearTimeout(timer); reject(err) })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (code === 0) resolve()
        else reject(new Error(`pdftoppm exited with code ${code}`))
      })
    })

    return await readFile(`${outBase}.png`)
  } catch (err) {
    logger.debug({ err }, 'Could not rasterise PDF letterhead for margin detection')
    return null
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

const marginCache = new Map<string, DetectedMargins | null>()

/**
 * Detect safe top and bottom margins (in mm) for any loaded letterhead (PDF, PNG, JPG, WebP) so generated text never
 * overlaps pre-printed letterhead content. Caches by `cacheKey` (e.g. `company.letterheadUrl`) when provided.
 */
export async function detectLetterheadMargins(
  letterhead: LoadedLetterhead,
  cacheKey?: string | null,
): Promise<DetectedMargins | null> {
  if (letterhead.kind === 'none') return null
  if (cacheKey && marginCache.has(cacheKey)) return marginCache.get(cacheKey) ?? null

  let detected: DetectedMargins | null = null
  try {
    if (letterhead.kind === 'pdf') {
      const png = await pdfFirstPageToPng(letterhead.pdf)
      if (png) detected = detectMarginsFromPng(png)
    } else if (letterhead.kind === 'image') {
      if (isPngBytes(letterhead.buffer)) {
        detected = detectMarginsFromPng(letterhead.buffer)
      }
      // Fallback for JPG / WebP (or interlaced PNG): rasterise to 210x297 PNG via Chromium
      if (!detected) {
        const html = `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#fff"><img src="${letterhead.dataUri}" style="display:block;width:210px;height:297px;object-fit:fill" /></body></html>`
        const png = await renderHtmlToPng(html, 210, 297)
        detected = detectMarginsFromPng(png)
      }
    }
  } catch (err) {
    logger.warn({ err }, 'Could not auto-detect letterhead margins, falling back to configured margins')
  }

  if (cacheKey) {
    if (marginCache.size > 100) marginCache.clear()
    marginCache.set(cacheKey, detected)
  }
  return detected
}
