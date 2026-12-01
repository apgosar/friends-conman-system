import { describe, expect, it } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { applyPdfLetterhead, LetterheadError, prepareLetterheadUpload } from '@/lib/letterhead'

async function makeBlankPdf(pages = 1): Promise<Buffer> {
  const doc = await PDFDocument.create()
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([595.28, 841.89]) // A4 in points
    p.drawText(`Page ${i + 1}`, { x: 50, y: 700, size: 12 })
  }
  return Buffer.from(await doc.save())
}

describe('prepareLetterheadUpload', () => {
  it('accepts a valid PDF letterhead as-is', async () => {
    const pdf = await makeBlankPdf(1)
    const result = await prepareLetterheadUpload(pdf)
    expect(result.ext).toBe('pdf')
    expect(result.mime).toBe('application/pdf')
    expect(result.buffer.equals(pdf)).toBe(true)
  })

  it('accepts a valid PNG letterhead', async () => {
    // Minimal 1x1 PNG header bytes
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
    const result = await prepareLetterheadUpload(png)
    expect(result.ext).toBe('png')
    expect(result.mime).toBe('image/png')
  })

  it('rejects empty, corrupt, and unsupported files with readable messages', async () => {
    await expect(prepareLetterheadUpload(Buffer.alloc(0))).rejects.toThrow(LetterheadError)
    await expect(prepareLetterheadUpload(Buffer.from('%PDF-corrupt'))).rejects.toThrow(LetterheadError)
    await expect(prepareLetterheadUpload(Buffer.from('plain text file'))).rejects.toThrow(LetterheadError)
  })
})

describe('applyPdfLetterhead', () => {
  it('composites page 1 of the letterhead PDF underneath every page of a multi-page PDF', async () => {
    const letterhead = await makeBlankPdf(1)
    const content = await makeBlankPdf(2)
    const merged = await applyPdfLetterhead(content, letterhead)
    const doc = await PDFDocument.load(merged)
    expect(doc.getPageCount()).toBe(2)
    expect(Math.round(doc.getPage(0).getWidth())).toBe(595)
    expect(Math.round(doc.getPage(1).getHeight())).toBe(842)
  })
})
