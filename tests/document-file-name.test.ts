import { describe, it, expect } from 'vitest'
import { contentDisposition, documentBaseName, documentExtension, documentFileUrl, latestDocuments } from '@/lib/documents/file-name'

const sale = { projectName: 'Skyline Towers', unitNumber: 'A-101', buyers: [{ fullName: 'Meera Shah', isPrimary: false }, { fullName: 'Ravi Sharma', isPrimary: true }] }

describe('document file names', () => {
  it('is project - unit - primary buyer - document', () => {
    expect(documentBaseName({ type: 'SALE_AGREEMENT' }, sale)).toBe('Skyline Towers - A-101 - Ravi Sharma - Sale Agreement')
    // no buyer marked primary: the first one
    expect(documentBaseName({ type: 'ALLOTMENT_LETTER' }, { ...sale, buyers: [{ fullName: 'Meera Shah' }] })).toBe('Skyline Towers - A-101 - Meera Shah - Allotment Letter')
  })

  it('names a possession document after its template, and leaves out characters a file name cannot hold', () => {
    expect(documentBaseName({ type: 'POSSESSION_LETTER', template: { name: 'Gas NOC' } }, sale)).toBe('Skyline Towers - A-101 - Ravi Sharma - Gas NOC')
    expect(documentBaseName({ type: 'SALE_AGREEMENT' }, { ...sale, unitNumber: 'Shop 2/A', buyers: [{ fullName: 'A "B" C' }] })).toBe('Skyline Towers - Shop 2 A - A B C - Sale Agreement')
  })

  it('keeps the stored file type and puts the name at the end of the address', () => {
    expect(documentExtension('/api/files/documents%2Fx_SALE_AGREEMENT.docx')).toBe('docx')
    expect(documentExtension('/api/files/documents%2Fx_RECEIPT.pdf')).toBe('pdf')
    expect(documentFileUrl({ id: 'd1', type: 'SALE_AGREEMENT', pdfUrl: '/api/files/x.docx' }, sale))
      .toBe('/api/documents/d1/file/Skyline%20Towers%20-%20A-101%20-%20Ravi%20Sharma%20-%20Sale%20Agreement.docx')
    expect(documentFileUrl({ id: 'd1', type: 'SALE_AGREEMENT', pdfUrl: null }, sale)).toBeNull()
  })

  it('gives the exact name to browsers and a plain one to old ones', () => {
    expect(contentDisposition('Sale Agreement.docx')).toBe(`inline; filename="Sale Agreement.docx"; filename*=UTF-8''Sale%20Agreement.docx`)
    expect(contentDisposition('रवि.pdf', true)).toMatch(/^attachment; filename="_+\.pdf"; filename\*=UTF-8''%E0/)
  })
})

describe('latest documents', () => {
  it('keeps the newest of each kind, and each possession document by name', () => {
    const docs = [ // newest first
      { id: '3', type: 'SALE_AGREEMENT' },
      { id: '2', type: 'SALE_AGREEMENT' },
      { id: 'g2', type: 'POSSESSION_LETTER', template: { name: 'Gas NOC' } },
      { id: 'h1', type: 'POSSESSION_LETTER', template: { name: 'Handover letter' } },
      { id: 'g1', type: 'POSSESSION_LETTER', template: { name: 'Gas NOC' } },
      { id: '1', type: 'SALE_AGREEMENT' },
      { id: 'r1', type: 'RECEIPT' },
    ]
    expect(latestDocuments(docs).map((d) => d.id)).toEqual(['3', 'g2', 'h1', 'r1'])
  })
})
