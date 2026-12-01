import { deflateSync } from 'zlib'
import { describe, expect, it } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { applyPdfLetterhead, detectMarginsFromPng, LetterheadError, prepareLetterheadUpload } from '@/lib/letterhead'

/** Build a valid 8-bit RGB PNG (1 px = 1 mm for 210x297) with optional dark bands in the header/footer rows. */
function makeRgbPng(width: number, height: number, inkRows: (y: number) => boolean): Buffer {
  const crcTable = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    crcTable[n] = c >>> 0
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, 'ascii')
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
    return Buffer.concat([len, t, data, crc])
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  const raw = Buffer.alloc(height * (width * 3 + 1), 255)
  for (let y = 0; y < height; y++) {
    const start = y * (width * 3 + 1)
    raw[start] = 0 // filter: None
    if (inkRows(y)) {
      for (let x = 20; x < width - 20; x++) {
        raw[start + 1 + x * 3] = 20
        raw[start + 1 + x * 3 + 1] = 20
        raw[start + 1 + x * 3 + 2] = 20
      }
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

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

describe('detectMarginsFromPng', () => {
  it('detects pre-printed header and footer ink bounds and adds a safe breathing buffer', () => {
    // 210x297 px -> 1 px = 1 mm. Header ink from row 10..45 (ends at 46 mm), footer ink from row 280..290 (17 mm from bottom)
    const png = makeRgbPng(210, 297, (y) => (y >= 10 && y <= 45) || (y >= 280 && y <= 290))
    const margins = detectMarginsFromPng(png)
    expect(margins).toEqual({ topMm: 54, bottomMm: 23 }) // 46 + 8 buffer, 17 + 6 buffer
  })

  it('uses standard 15 mm edge margins when no header or footer ink is present', () => {
    const blank = makeRgbPng(210, 297, () => false)
    expect(detectMarginsFromPng(blank)).toEqual({ topMm: 15, bottomMm: 15 })
  })
})
