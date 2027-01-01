// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PortalLoginPage from '@/app/portal/login/page'
import { codeFromText } from '@/lib/one-time-code'

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))

// What jsdom has none of: ThemeSwitch asks for the device theme, and a danger Alert scrolls itself into view
window.matchMedia = (() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia
Element.prototype.scrollIntoView = () => {}

describe('codeFromText', () => {
  it.each([
    ['123456', '123456'],
    [' 123 456\n', '123456'],
    ['123-456', '123456'],
    ['482913 is your verification code for Neev CMS Customer Portal.', '482913'],
    ['Your code is 482913. It works for 5 minutes', '482913'],
    ['98765 43210', ''], // a mobile number
    ['12345', ''],
    ['', ''],
  ])('%j gives %j', (text, code) => expect(codeFromText(text)).toBe(code))
})

describe('Customer Portal sign-in', () => {
  const answers: Record<string, () => Response> = {}
  const calls: { url: string; body: Record<string, string> }[] = []
  const verifications = () => calls.filter((c) => c.url.endsWith('verify-otp')).map((c) => c.body.code)
  const box = () => screen.getByLabelText<HTMLInputElement>(/6-digit verification code/)
  const type = (value: string) => fireEvent.change(box(), { target: { value } })
  const paste = (text: string) => fireEvent.paste(box(), { clipboardData: { getData: () => text } })

  beforeEach(async () => {
    calls.length = 0
    vi.clearAllMocks()
    answers.request = () => Response.json({ data: { maskedPhone: '+91 ••••••3210', simulated: false } })
    answers.verify = () => Response.json({ success: true })
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) })
      return answers[url.endsWith('verify-otp') ? 'verify' : 'request']()
    }))
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: vi.fn(async () => '482913') } })
    render(<PortalLoginPage />)
    fireEvent.change(screen.getByLabelText(/Registered mobile number/), { target: { value: '9876543210' } })
    fireEvent.click(screen.getByRole('button', { name: /Send code on WhatsApp/ }))
    await screen.findByLabelText(/6-digit verification code/)
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('shows each digit in its own box, and signs in by itself at the sixth digit, once', async () => {
    type('48291')
    expect([...document.querySelectorAll('.code-box')].map((b) => b.textContent)).toEqual(['4', '8', '2', '9', '1', ''])
    expect(verifications()).toEqual([])
    type('482913')
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/portal'))
    type('4829137') // one key too many
    expect(verifications()).toEqual(['482913'])
  })

  it('finds the code in a pasted WhatsApp message, also over digits already typed', async () => {
    type('12')
    paste('482913 is your verification code for Neev CMS Customer Portal.')
    await waitFor(() => expect(router.push).toHaveBeenCalled())
    expect(verifications()).toEqual(['482913'])
  })

  it('does not try a pasted mobile number as a code', () => {
    paste('98765 43210')
    expect(box()).toHaveValue('')
    expect(verifications()).toEqual([])
  })

  it('pastes the copied code from the button', async () => {
    fireEvent.click(screen.getByRole('button', { name: /Paste copied code/ }))
    await waitFor(() => expect(verifications()).toEqual(['482913']))
  })

  it('says what to do when what was copied has no code, or may not be read', async () => {
    vi.mocked(navigator.clipboard.readText).mockResolvedValueOnce('hello')
    fireEvent.click(screen.getByRole('button', { name: /Paste copied code/ }))
    expect(await screen.findByText(/No 6-digit code was copied/)).toBeInTheDocument()
    vi.mocked(navigator.clipboard.readText).mockRejectedValueOnce(new Error('denied'))
    fireEvent.click(screen.getByRole('button', { name: /Paste copied code/ }))
    expect(await screen.findByText(/Could not read the copied code/)).toBeInTheDocument()
    expect(verifications()).toEqual([])
  })

  it('empties the boxes after a wrong code, ready for the next try', async () => {
    answers.verify = () => Response.json({ error: 'Incorrect verification code. Check WhatsApp and try again' }, { status: 400 })
    type('111111')
    expect(await screen.findByText(/Incorrect verification code/)).toBeInTheDocument()
    expect(box()).toHaveValue('')
    expect(box()).toHaveFocus()
    answers.verify = () => Response.json({ success: true })
    type('482913')
    await waitFor(() => expect(router.push).toHaveBeenCalled())
  })

  it('keeps the code when the server could not be reached, to try again with the button', async () => {
    answers.verify = () => { throw new TypeError('offline') }
    type('482913')
    expect(await screen.findByText(/Could not reach the server/)).toBeInTheDocument()
    expect(box()).toHaveValue('482913')
    answers.verify = () => Response.json({ success: true })
    fireEvent.click(screen.getByRole('button', { name: /Verify & Sign In/ }))
    await waitFor(() => expect(router.push).toHaveBeenCalled())
  })

  it('offers a new code after 30 seconds, counted from the clock', async () => {
    const resend = () => screen.getByRole('button', { name: /Resend code/ })
    expect(resend()).toBeDisabled()
    const later = Date.now() + 31_000
    vi.spyOn(Date, 'now').mockReturnValue(later)
    await waitFor(() => expect(resend()).toBeEnabled(), { timeout: 3000 })
    await act(async () => { fireEvent.click(resend()) })
    expect(await screen.findByText(/A new code is on its way/)).toBeInTheDocument()
    vi.mocked(Date.now).mockRestore()
  })
})
