import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The quote PDF is made after the quote is saved, and each document a batch of messages carries is made once per run:
// see lib/pdf-generator.ts (queueQuotePdf) and lib/comms-dispatcher.ts (fetchAllAttachments).

const renders = vi.hoisted(() => ({ count: 0, release: [] as (() => void)[] }))

vi.mock('@/lib/db', () => ({
  prisma: {
    // each render of a quote PDF reads the quote once; it is held until the test lets it finish, then "not found" ends it
    inquiry: {
      findUnique: vi.fn(async () => {
        renders.count++
        await new Promise<void>((resolve) => renders.release.push(resolve))
        return null
      }),
    },
  },
}))
vi.mock('@/lib/storage', () => ({
  uploadFile: vi.fn(),
  downloadFile: vi.fn(async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }) }),
}))

const finishRenders = async () => {
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 0))
    renders.release.splice(0).forEach((release) => release())
  }
}

describe('quote PDFs are made once, after the answer', () => {
  beforeEach(() => { renders.count = 0; renders.release = [] })

  it('two requests for the same quote PDF make it only once', async () => {
    const { generateAndSaveQuotePdf, quotePdfInProgress } = await import('@/lib/pdf-generator')
    const a = generateAndSaveQuotePdf('q1')
    const b = generateAndSaveQuotePdf('q1')
    expect(quotePdfInProgress('q1')).toBe(true)
    await finishRenders()
    await Promise.all([a, b])
    expect(renders.count).toBe(1)
    expect(quotePdfInProgress('q1')).toBe(false)
  })

  it('a quote changed while its PDF is being made gets a fresh PDF after the first one, and readers wait for it', async () => {
    const { generateAndSaveQuotePdf, queueQuotePdf, quotePdfInProgress } = await import('@/lib/pdf-generator')
    const first = generateAndSaveQuotePdf('q2')
    queueQuotePdf('q2') // the price was edited meanwhile
    const reader = generateAndSaveQuotePdf('q2') // joins the newest render, not the stale one
    await finishRenders()
    await Promise.all([first, reader])
    expect(renders.count).toBe(2)
    expect(quotePdfInProgress('q2')).toBe(false)
  })
})

describe('documents attached to messages', () => {
  const env = { ...process.env }
  beforeEach(() => {
    process.env.APP_URL = 'https://neev.example.com'
    process.env.CRON_SECRET = 'a-long-enough-internal-secret'
  })
  afterEach(() => {
    process.env = { ...env }
    vi.unstubAllGlobals()
  })

  const pdfResponse = () => new Response(Buffer.from('%PDF-1.4'), { headers: { 'content-type': 'application/pdf' } })
  const letter = { label: 'Demand Letter', path: '/api/documents/preview/demand-letter?saleId=s1&milestoneName=Plinth' }

  it('the same letter for several messages in one run is fetched (and made) once', async () => {
    const fetchMock = vi.fn(async () => pdfResponse())
    vi.stubGlobal('fetch', fetchMock)
    const { fetchAllAttachments } = await import('@/lib/comms-dispatcher')
    const cache = new Map()
    await Promise.all([fetchAllAttachments([letter], cache), fetchAllAttachments([letter], cache), fetchAllAttachments([letter], cache)])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await fetchAllAttachments([letter]) // a new run makes it again
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('is fetched from the app on this machine, with the shared secret, not through the public address', async () => {
    process.env.PORT = '8080'
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => pdfResponse())
    vi.stubGlobal('fetch', fetchMock)
    const { fetchAllAttachments } = await import('@/lib/comms-dispatcher')
    await fetchAllAttachments([letter])
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:8080/api/documents/preview/demand-letter?saleId=s1&milestoneName=Plinth&format=pdf')
    expect((init?.headers as Record<string, string>)['x-internal-token']).toBe('a-long-enough-internal-secret')
  })

  it('falls back to the public address when the local one cannot be reached', async () => {
    process.env.PORT = '8080'
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('http://127.0.0.1')) throw new TypeError('fetch failed')
      return pdfResponse()
    })
    vi.stubGlobal('fetch', fetchMock)
    const { fetchAllAttachments } = await import('@/lib/comms-dispatcher')
    const [doc] = await fetchAllAttachments([letter])
    expect(doc.filename).toBe('Demand Letter.pdf')
    expect(fetchMock.mock.calls.map((c) => String(c[0]).split('/api/')[0])).toEqual(['http://127.0.0.1:8080', 'https://neev.example.com'])
  })

  it('still refuses a document that is not on this app', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => pdfResponse()))
    const { fetchAllAttachments } = await import('@/lib/comms-dispatcher')
    await expect(fetchAllAttachments([{ label: 'X', path: 'https://evil.example.com/api/files/x.pdf' }])).rejects.toThrow(/not hosted by this application/)
  })
})
