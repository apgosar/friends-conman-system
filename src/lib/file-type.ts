/** What an uploaded file really is, judged by its first bytes and never by its name or the type the browser claims. */
export interface FileType { ext: 'png' | 'jpg' | 'webp' | 'pdf'; mime: string }

const SIGNATURES: (FileType & { test: (b: Buffer) => boolean })[] = [
  { ext: 'png', mime: 'image/png', test: (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { ext: 'jpg', mime: 'image/jpeg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'webp', mime: 'image/webp', test: (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
  { ext: 'pdf', mime: 'application/pdf', test: (b) => b.length > 5 && b.toString('ascii', 0, 5) === '%PDF-' },
]

/** Null for anything that is not a PNG, JPG, WebP or PDF. */
export function fileTypeOf(buffer: Buffer): FileType | null {
  const found = SIGNATURES.find((s) => s.test(buffer))
  return found ? { ext: found.ext, mime: found.mime } : null
}
